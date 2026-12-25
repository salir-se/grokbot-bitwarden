import { type ExtensionFillBinding, SecretBytes } from "@salir/gbb-common/browser";

import { HostedBrowser } from "../../src/hosted-browser.ts";

declare const chrome: any;
const browser = new HostedBrowser(chrome);
let binding: ExtensionFillBinding;
Object.assign(globalThis, {
  __gbbReceiverProof: {
    async dispatch(command: string) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const origin = new URL(tab.url).origin;
      if (!new URL(origin).hostname.endsWith(".test")) throw Error("LOCAL_ONLY");
      if (command === "fill") {
        const secret = SecretBytes.fromUtf8(JSON.stringify({ username: crypto.randomUUID() }));
        try {
          const result = await browser.fill(binding, secret, () => true, binding.expires_at_ms);
          return result === "refused" ? result : result.join();
        } catch {
          return "refused";
        } finally {
          secret.zeroize();
        }
      }
      const { candidates } = await browser.discover(origin, Date.now() + 10000);
      const offers = candidates.filter((c) => c.discovery.frames[0]!.fields.length);
      if (!offers.length) return "none";
      if (offers.length !== 1) return "unexpected";
      const { target, discovery } = offers[0]!;
      const frame = discovery.frames[0]!;
      const field = frame.fields[0]!;
      if (frame.fields.length !== 1 || field.role_hints.join() !== "username") return "unexpected";
      if (command === "prepare") {
        const issued = Date.now();
        binding = {
          version: 1,
          purpose: "extension_fill",
          connection: "c." + "a".repeat(22),
          source_generation: crypto.randomUUID(),
          receiver_epoch: crypto.randomUUID(),
          operation_id: crypto.randomUUID(),
          request_id: "r." + "a".repeat(22),
          target,
          fields: 1,
          issued_at_ms: issued,
          expires_at_ms: issued + 5000,
        };
        await browser.prepare(binding, {
          discovery_id: discovery.discovery_id,
          frame_handle: frame.frame_handle,
          fields: [{ field_handle: field.field_handle, role: "username" }],
        });
      }
      return { target: target.origin, chain: frame.origin_chain };
    },
  },
});
