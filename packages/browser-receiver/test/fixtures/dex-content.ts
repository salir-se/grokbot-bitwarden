import { SecretBytes } from "@salir/gbb-common/browser";

import { TrustedFields } from "../../src/trusted-fields.ts";

// Test-only MV3 content script. Values and field handles stay inside the isolated world.
function exercise(): boolean {
  // Given: the provider's original login controls, empty and owned by the same form.
  const login = document.querySelector<HTMLInputElement>("input#login");
  const password = document.querySelector<HTMLInputElement>("input#password");
  if (
    !login ||
    !password ||
    !login.form ||
    login.form !== password.form ||
    login.form.method !== "post" ||
    login.value ||
    password.value
  )
    return false;

  // When: the receiver discovers the form, select exactly one handle for each login role.
  const receiver = new TrustedFields(document);
  const discovery = receiver.discover();
  const frame = discovery.frames[0]!;
  const fields = frame.fields.flatMap((field) =>
    field.role_hints.map((role) => ({ field_handle: field.field_handle, role })),
  );
  if (fields.length !== 2 || fields[0]?.role !== "username" || fields[1]?.role !== "password")
    return false;
  const operation = crypto.randomUUID();
  receiver.prepare(
    {
      discovery_id: discovery.discovery_id,
      frame_handle: frame.frame_handle,
      fields,
    },
    operation,
    Date.now() + 5000,
  );
  const inputs: (EventTarget | null)[] = [];
  document.addEventListener("input", (event) => inputs.push(event.target), true);
  const sample = { username: crypto.randomUUID() + "@example.test", password: crypto.randomUUID() };
  receiver.fill(operation, SecretBytes.fromUtf8(JSON.stringify(sample)), () => true);

  // Then: each destination has the intended value and exactly one input event.
  return (
    login.value === sample.username &&
    password.value === sample.password &&
    inputs.length === 2 &&
    inputs[0] === login &&
    inputs[1] === password
  );
}

try {
  if (exercise()) document.documentElement.dataset.dexInput = "matched";
} catch {
  // Refusals leave no success marker and no diagnostic material.
}
