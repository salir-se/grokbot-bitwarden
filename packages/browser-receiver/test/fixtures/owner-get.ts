import { SecretBytes } from "@salir/gbb-common/browser";

import { TrustedFields } from "../../src/trusted-fields.ts";

// Executed only in the isolated world of an intercepted synthetic document.
function trial(mode: string) {
  const input = document.querySelector("input")!;
  const form = input.form!;
  const receiver = new TrustedFields(document, Date.now, mode !== "unhosted");
  const frameDiscovery = receiver.discover();
  const frame = frameDiscovery.frames[0]!;
  if (!frame.fields.length) return "blocked";
  if (frame.fields.length !== 1 || frame.fields[0]!.role_hints.join() !== "username")
    return "unexpected";
  const operation = crypto.randomUUID();
  try {
    receiver.prepare(
      {
        discovery_id: frameDiscovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: [{ field_handle: frame.fields[0]!.field_handle, role: "username" }],
      },
      operation,
      Date.now() + 5000,
    );
    if (mode === "focus") input.onfocus = () => (form.action = "/other");
    if (mode === "input")
      input.oninput = () => form.querySelector("button")!.setAttribute("formaction", "/other");
    if (mode === "swap")
      form.querySelector("button")!.replaceWith(form.querySelector("button")!.cloneNode(true));
    const username = "synthetic@example.test";
    receiver.fill(
      operation,
      SecretBytes.fromUtf8(
        JSON.stringify({ username, ...(mode === "extra" ? { password: "synthetic" } : {}) }),
      ),
      () => mode !== "denied",
    );
    return input.value === username && form.method === "get" ? "filled" : "unexpected";
  } catch (error) {
    return error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN"
      ? "uncertain"
      : input.value
        ? "unexpected"
        : "refused";
  }
}
Object.assign(globalThis, { trial });
