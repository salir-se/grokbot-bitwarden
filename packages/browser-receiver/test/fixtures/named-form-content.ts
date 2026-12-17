import { SecretBytes } from "@salir/gbb-common/browser";
import "../../../../scripts/website-smoke/content.ts";
import { TrustedFields } from "../../src/trusted-fields.ts";

// Test build only. A disposable extension worker supplies random local markers.
declare const chrome: any;
chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (result: unknown) => void) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.kind !== "local-lab") return;
    if (location.hostname !== "login.example.test" || window !== top) return;
    const form = document.forms[0]!;
    const method = form.getAttribute("method");
    const receiver = new TrustedFields(document);
    const discovery = receiver.discover();
    const frame = discovery.frames[0]!;
    const operation = crypto.randomUUID();
    try {
      receiver.prepare(
        {
          discovery_id: discovery.discovery_id,
          frame_handle: frame.frame_handle,
          fields: frame.fields.map((field) => ({
            role: field.role_hints[0]!,
            field_handle: field.field_handle,
          })),
        },
        operation,
        Date.now() + 5000,
      );
      if (form.getAttribute("method") !== method) return reply("changed-before-approval");
      receiver.fill(
        operation,
        SecretBytes.fromUtf8(JSON.stringify(message.sample)),
        () => message.approved === true,
      );
      reply("filled");
    } catch (error) {
      reply(
        error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN" ? "uncertain" : "refused",
      );
    }
  },
);
