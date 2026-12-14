import { SecretBytes } from "@salir/gbb-common/browser";

import { TrustedFields } from "../../src/trusted-fields.ts";

declare const chrome: any;

function exercise(scenario: string) {
  const eight = scenario === "eight" || scenario === "short-code";
  const length = scenario === "seven" ? 7 : eight ? 8 : 6;
  const digits = scenario === "long-code" || scenario === "eight" ? "00123456" : "001234";
  const label = scenario === "generic" ? "Verification code" : "Authenticator app code";
  const group = document.createElement(eight ? "div" : "fieldset");
  if (eight) {
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
  } else {
    const legend = document.createElement("legend");
    legend.textContent = label;
    group.append(legend);
  }
  document.body.innerHTML = '<form id="other" method="post"></form><input type="search">';
  const decoy = document.querySelector("input")!;
  if (eight) document.body.append(group);
  else {
    const form = document.createElement("form");
    if (scenario !== "get") form.method = "post";
    if (scenario === "search") form.setAttribute("role", "search");
    if (scenario === "cross-origin") form.action = "https://other.example.test/";
    document.body.append(form);
    form.append(group);
  }
  if (scenario.startsWith("reference")) {
    group.querySelector("legend")!.remove();
    const heading = document.createElement("span");
    heading.id = "purpose";
    heading.textContent = "Authenticator app code";
    document.body.prepend(heading);
    group.setAttribute("aria-labelledby", "purpose");
    if (scenario === "reference-duplicate") document.body.append(heading.cloneNode(true));
    if (scenario === "reference-missing") heading.remove();
    if (scenario === "reference-conflict") group.setAttribute("aria-label", "SMS code");
  }
  const boxes = Array.from({ length }, (_, index) => {
    const box = document.createElement("input");
    box.style.width = "2em";
    box.type = eight ? "tel" : "text";
    box.inputMode = "numeric";
    box.maxLength = 1;
    if (!index && scenario !== "numeric-only") box.autocomplete = "one-time-code";
    if (index && eight) box.autocomplete = "off";
    group.append(box);
    return box;
  });
  const first = boxes[0]!;
  const last = boxes.at(-1)!;
  if (scenario === "hidden") last.hidden = true;
  if (scenario === "disabled") last.disabled = true;
  if (scenario === "foreign") last.setAttribute("form", "other");
  if (scenario === "sms") last.name = "smsCode";
  if (scenario === "recovery") last.setAttribute("aria-label", "Recovery code");
  if (scenario === "alternate") group.setAttribute("aria-label", "Email code");
  if (scenario === "wrong-purpose") last.autocomplete = "username";
  if (scenario === "wrong-type") last.type = "number";
  if (scenario === "missing-numeric") last.removeAttribute("inputmode");
  if (scenario === "wrong-length") last.maxLength = 2;
  if (scenario === "card") last.name = "billing[cvv]";
  if (scenario === "payment") last.setAttribute("aria-label", "Payment verification code");
  if (scenario === "pin") last.name = "pin";
  if (scenario === "password") last.id = "Input.Password";
  if (scenario === "postal") last.name = "address[postal_code]";
  if (scenario === "username-alias") last.name = "account[username]";
  if (scenario === "prefilled") last.value = "9";
  const original = boxes.map((box) => box.value);

  let now = Date.now();
  const deadline = now + 1000;
  let authorized = true;
  let inputEvents = 0;
  const targets: EventTarget[] = [];
  let submissions = 0;
  document.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      submissions++;
    },
    true,
  );
  document.addEventListener(
    "input",
    (event) => {
      inputEvents++;
      if (event.target) targets.push(event.target);
    },
    true,
  );
  if (scenario === "eight")
    boxes.forEach((box, index) => box.addEventListener("input", () => boxes[index + 1]?.focus()));

  const receiver = new TrustedFields(document, () => now);
  const discovery = receiver.discover();
  const frame = discovery.frames[0]!;
  const choices = frame.fields.filter((field) => field.role_hints.includes("totp"));
  const prepare = (handle: string, operation: string) =>
    receiver.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: [{ role: "totp", field_handle: handle }],
      },
      operation,
      now + 5000,
    );
  const selectable = frame.fields.filter((field) => {
    const operation = crypto.randomUUID();
    try {
      prepare(field.field_handle, operation);
      receiver.cancel(operation);
      return true;
    } catch {
      return false;
    }
  });
  const observation = () => ({
    hints: choices.length,
    selectable: selectable.length,
    inputEvents,
    submissions,
    unrelatedUntouched: decoy.value === "",
    untouched: boxes.every((box, index) => box.value === original[index]),
  });
  if (!choices.length || scenario === "prefilled") return observation();

  const operation = crypto.randomUUID();
  prepare(choices[0]!.field_handle, operation);
  if (scenario === "replaced") last.replaceWith(last.cloneNode());
  if (scenario === "expired")
    first.addEventListener("focus", () => {
      now = deadline;
    });
  if (scenario === "reference-switched")
    first.addEventListener("focus", () => {
      document.getElementById("purpose")!.textContent = "Verification code";
    });
  if (scenario === "switched")
    first.addEventListener("focus", () => {
      group.querySelector("legend")!.textContent = "SMS code";
    });
  if (scenario === "ownership")
    first.addEventListener("focus", () => last.setAttribute("form", "other"));
  if (scenario === "reorder")
    first.addEventListener("focus", () => group.insertBefore(last, boxes[1]!));
  if (scenario === "revoked" || scenario === "revoked-after")
    first.addEventListener(scenario === "revoked" ? "focus" : "input", () => {
      authorized = false;
    });
  if (scenario === "expired-after")
    first.addEventListener("input", () => {
      now = deadline;
    });
  if (scenario === "changed-after")
    first.addEventListener("input", () => last.replaceWith(last.cloneNode()));
  if (scenario === "focus-escape") first.addEventListener("input", () => decoy.focus());

  const fill = () => {
    try {
      return receiver.fill(
        operation,
        SecretBytes.fromUtf8(JSON.stringify({ totp: digits })),
        () => authorized,
        deadline,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        ["FIELD_REQUEST_REFUSED", "FIELD_INPUT_UNKNOWN"].includes(error.message)
      )
        return error.message;
      return "unexpected";
    }
  };
  const outcome = fill();
  const replay = fill();
  return {
    ...observation(),
    handles: frame.fields.length,
    outcome,
    replay,
    matched: boxes.every((box, index) => targets[index] === box && box.value === digits[index]),
    remainingEmpty: boxes.slice(1).every((box) => box.value === ""),
  };
}

chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (value: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      message?.channel !== "fixture-trusted-fields"
    )
      return;
    if (message.kind === "ready") return reply({ ready: true });
    if (message.kind === "run") reply(exercise(message.scenario));
  },
);
