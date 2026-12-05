export {};
declare const chrome: any;
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    dispatch: async (command: { url: string; scenario: string }) => {
      const deadline = Date.now() + 5_000;
      let tab: any;
      while (!tab) {
        tab = (await chrome.tabs.query({})).find((candidate: any) => candidate.url === command.url);
        if (Date.now() >= deadline) throw new Error("FIXTURE_TAB_MISSING");
        if (!tab) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const send = async (frame: any, message: unknown) =>
        chrome.tabs.sendMessage(tab.id, message, {
          frameId: frame.frameId,
          documentId: frame.documentId,
        });
      let frames: any[] = [];
      let leaf: any;
      let nested = false;
      while (Date.now() < deadline) {
        frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
        leaf =
          frames.find((frame: any) =>
            command.scenario === "nested"
              ? frame.url.includes("/open-shadow")
              : frame.frameId !== 0,
          ) ?? frames.find((frame: any) => frame.frameId === 0);
        try {
          const ready = await send(leaf, { channel: "fixture-trusted-fields", kind: "ready" });
          if (ready?.ready) {
            if (command.scenario === "nested" && !nested) {
              await send(
                frames.find((frame: any) => frame.frameId === 0),
                { channel: "fixture-trusted-fields", kind: "nested" },
              );
              nested = true;
            } else if (command.scenario !== "nested" || frames.length >= 3) break;
          }
        } catch {
          /* Wait for actual document_idle content registration. */
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (!leaf?.documentId) throw new Error("FIXTURE_DOCUMENT_MISSING");
      if (
        command.scenario === "bridge" ||
        command.scenario === "bridge-navigation" ||
        command.scenario === "bridge-expired"
      ) {
        await send(leaf, { channel: "fixture-trusted-fields", kind: "setup" });
        const discovered = await send(leaf, { channel: "gbb-trusted-fields-v1", kind: "discover" });
        if (!discovered?.ok) return discovered;
        const discovery = discovered.discovery;
        const frame = discovery.frames[0];
        const fields = ["username", "password"].map((role) => ({
          role,
          field_handle: frame.fields.find((field: any) => field.role_hints.includes(role))
            .field_handle,
        }));
        const operation = crypto.randomUUID();
        const prepared = await send(leaf, {
          channel: "gbb-trusted-fields-v1",
          kind: "prepare",
          selection: {
            discovery_id: discovery.discovery_id,
            frame_handle: frame.frame_handle,
            fields,
          },
          operation_id: operation,
          expires_at_ms: Date.now() + 5_000,
        });
        if (!prepared?.ok) return prepared;
        const values = Array.from(
          new TextEncoder().encode('{"username":"synthetic-user","password":"synthetic-password"}'),
        );
        if (command.scenario === "bridge-navigation") {
          await chrome.tabs.update(tab.id, { url: command.url + "&navigation=next" });
          let current: any;
          while (Date.now() < deadline) {
            current = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: leaf.frameId });
            try {
              if (
                current?.documentId !== leaf.documentId &&
                (
                  await send(
                    { ...current, frameId: leaf.frameId },
                    { channel: "fixture-trusted-fields", kind: "ready" },
                  )
                )?.ready
              )
                break;
            } catch {
              /* Wait for the new content document, keeping normal Chrome isolation. */
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          let oldRefused = false;
          try {
            await send(leaf, {
              channel: "gbb-trusted-fields-v1",
              kind: "fill",
              operation_id: operation,
              expires_at_ms: Date.now() + 5000,
              values,
            });
          } catch {
            oldRefused = true;
          }
          const target = { ...current, frameId: leaf.frameId };
          const replay = await send(target, {
            channel: "gbb-trusted-fields-v1",
            kind: "fill",
            operation_id: operation,
            expires_at_ms: Date.now() + 5000,
            values,
          });
          const inspected = await send(target, {
            channel: "fixture-trusted-fields",
            kind: "verify",
          });
          return {
            old_document_refused: oldRefused,
            new_document_refused: replay?.ok === false,
            input_count: inspected.input_count,
          };
        }
        const filled = await send(leaf, {
          channel: "gbb-trusted-fields-v1",
          kind: "fill",
          operation_id: operation,
          expires_at_ms: command.scenario === "bridge-expired" ? Date.now() - 1 : Date.now() + 5000,
          values,
        });
        return {
          ...filled,
          matched: (await send(leaf, { channel: "fixture-trusted-fields", kind: "verify" }))
            .matched,
          actual_document: typeof leaf.documentId === "string",
        };
      }
      return send(leaf, {
        channel: "fixture-trusted-fields",
        kind: "run",
        scenario: command.scenario,
      });
    },
  },
});
