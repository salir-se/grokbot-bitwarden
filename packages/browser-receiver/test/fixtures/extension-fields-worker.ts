export {};

declare const chrome: any;
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    dispatch: async (command: { origin: string; url: string; scenario: string }) => {
      const deadline = Date.now() + 3_000;
      let tab: any;
      while (!tab) {
        tab = (await chrome.tabs.query({})).find((entry: any) => entry.url === command.url);
        if (Date.now() >= deadline) throw new Error("FIXTURE_TAB_MISSING");
        if (!tab) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      while (true) {
        try {
          const ready = await chrome.tabs.sendMessage(tab.id, {
            channel: "fixture-extension-fields",
            kind: "ready",
          });
          if (ready?.ready) break;
        } catch {
          /* Wait for document_idle listener. */
        }
        if (Date.now() >= deadline) throw new Error("FIXTURE_LISTENER_MISSING");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return chrome.tabs.sendMessage(tab.id, {
        channel: "fixture-extension-fields",
        kind: "fill",
        ...command,
      });
    },
  },
});
