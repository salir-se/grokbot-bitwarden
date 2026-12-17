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

function clickUpTrial(mode: string) {
  const [email, password, toggle, submit] = Array.from(document.forms[0]!.elements) as [
    HTMLInputElement,
    HTMLInputElement,
    HTMLButtonElement,
    HTMLButtonElement,
  ];
  const form = email.form!;
  const receiver = new TrustedFields(document, Date.now, mode !== "unhosted");
  const discovery = receiver.discover();
  const frame = discovery.frames[0]!;
  if (!frame.fields.length) return "blocked";
  if (frame.fields.map((f) => f.role_hints.join()).join() !== "username,password")
    return "unexpected";
  const operation = crypto.randomUUID();
  try {
    receiver.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: frame.fields.map((field, i) => ({
          field_handle: field.field_handle,
          role: i === 0 ? ("username" as const) : ("password" as const),
        })),
      },
      operation,
      Date.now() + 5000,
    );
    if (form.hasAttribute("method")) return "early mutation";
    if (mode === "focus") email.onfocus = () => (form.action = "/other");
    if (mode === "swap") toggle.replaceWith(toggle.cloneNode(true));
    if (mode === "base")
      email.onfocus = () => {
        const base = document.querySelector("base")!;
        const original = base.href;
        base.href = "https://other.example.test/";
        base.href = original;
      };
    let guarded = true;
    email.oninput = () => {
      guarded = form.method === "dialog";
      if (mode === "input") password.name = "password";
      if (mode === "reset") form.removeAttribute("method");
      if (mode === "override") submit.formMethod = "get";
      if (mode === "changedBase")
        document.querySelector("base")!.href = "https://other.example.test/";
    };
    password.oninput = () => {
      guarded &&= form.method === "dialog";
      submit.disabled = false;
      submit.removeAttribute("aria-disabled");
    };
    const sample = { username: "example@example.test", password: "synthetic-marker" };
    receiver.fill(operation, SecretBytes.fromUtf8(JSON.stringify(sample)), () => mode !== "denied");
    return guarded &&
      form.method === "dialog" &&
      email.value === sample.username &&
      password.value === sample.password
      ? "filled"
      : "unexpected";
  } catch (error) {
    if (password.value) return "unexpected";
    if (error instanceof Error && error.message === "FIELD_INPUT_UNKNOWN") return "uncertain";
    return email.value || form.hasAttribute("method") ? "unexpected" : "refused";
  }
}
Object.assign(globalThis, { clickUpTrial });
