import { SecretBytes } from "@salir/gbb-common/browser";

import { TrustedFields } from "../../src/trusted-fields.ts";

declare const chrome: any;

function exercise(scenario: string) {
  document.body.innerHTML = `<main style="width: 360px; margin: 30px">
    <form method="post"><input autocomplete="username webauthn"><input type="password" autocomplete="current-password"></form>
  </main>`;
  const panel = document.querySelector("main")!;
  const form = document.querySelector("form")!;
  const username = form.querySelector("input")!;
  const password = form.querySelector<HTMLInputElement>("input[type=password]")!;
  panel.style.transform = "translate3d(12px, 8px, 0)";
  const move = () => {
    panel.style.transform = "translateX(25px)";
  };
  switch (scenario) {
    case "identity":
      panel.style.transform = "scale(1)";
      break;
    case "centered":
      panel.style.cssText = "position:fixed;top:50%;left:50%;transform:translate(-50%, -50%)";
      break;
    case "individual":
      panel.style.transform = "none";
      panel.style.translate = "4% 5px";
      break;
    case "unavailable":
      form.removeAttribute("method");
      break;
    case "alternate-action":
    case "foreign-alternate":
    case "hidden-alternate":
      form.insertAdjacentHTML("beforeend", '<input type="submit" formaction="/alternative">');
      if (scenario === "foreign-alternate") form.action = "https://other.example.test/";
      if (scenario === "hidden-alternate") panel.hidden = true;
      break;
    case "foreign":
      form.action = "https://other.example.test/";
      break;
    case "rotate":
      panel.style.transform = "rotate(2deg)";
      break;
    case "scale":
      panel.style.scale = "0.95";
      break;
    case "mirror":
      panel.style.transform = "scaleX(-1)";
      break;
    case "depth":
      panel.style.transform = "translateZ(1px)";
      break;
    case "perspective":
      panel.style.perspective = "900px";
      break;
    case "animated":
      panel.animate([{ transform: "translateX(5px)" }, { transform: "translateX(15px)" }], {
        duration: 5000,
        iterations: Infinity,
      });
      break;
    case "outside":
      panel.style.transform = "translateX(-500px)";
      break;
    case "hidden":
      panel.style.opacity = "0";
      break;
    case "aria-input":
      for (const input of [username, password]) input.setAttribute("aria-hidden", "true");
      break;
    case "aria-ancestor":
      panel.setAttribute("aria-hidden", "true");
      break;
    case "empty-content":
      for (const input of [username, password])
        input.style.cssText = "width:0;height:0;padding:12px";
      break;
    case "account":
    case "account-on-focus":
      username.autocomplete = "off";
      username.name = "account";
      username.setAttribute("aria-label", "Username");
      if (scenario === "account-on-focus")
        username.addEventListener("focus", () =>
          username.setAttribute("aria-label", "Account number"),
        );
      break;
    case "purpose-on-focus":
      username.addEventListener("focus", () => form.setAttribute("role", "search"));
      break;
    case "aria-on-focus":
      username.addEventListener("focus", () => panel.setAttribute("aria-hidden", "true"));
      break;
    case "covered":
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div style="position:fixed;inset:0;background:white;z-index:10"></div>',
      );
      break;
    case "frame":
      panel.style.transform = "none";
      (window.frameElement as HTMLElement).style.transform = "translateX(1px)";
      break;
    case "move-on-focus":
      username.addEventListener("focus", move);
      break;
    case "move-on-input":
      username.addEventListener("input", move);
      break;
  }
  const receiver = new TrustedFields(document);
  let handles = 0;
  let state = "unknown";
  try {
    const discovery = receiver.discover();
    const frame = discovery.frames[0]!;
    handles = frame.fields.length;
    if (!handles)
      return {
        handles,
        unavailable: frame.unavailable_roles ?? [],
        webauthn: frame.webauthn_autocomplete === true,
      };
    if (scenario === "move-before-prepare") move();
    const operation = crypto.randomUUID();
    const roles = ["username", "password"] as const;
    receiver.prepare(
      {
        discovery_id: discovery.discovery_id,
        frame_handle: frame.frame_handle,
        fields: roles.map((role) => ({
          role,
          field_handle: frame.fields.find((field) => field.role_hints.includes(role))!.field_handle,
        })),
      },
      operation,
      Date.now() + 5000,
    );
    const sample = { username: crypto.randomUUID(), password: crypto.randomUUID() };
    receiver.fill(operation, SecretBytes.fromUtf8(JSON.stringify(sample)), () => true);
    return {
      handles,
      webauthn: frame.webauthn_autocomplete === true,
      matched: username.value === sample.username && password.value === sample.password,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      ["FIELD_REQUEST_REFUSED", "FIELD_INPUT_UNKNOWN"].includes(error.message)
    )
      state = error.message;
    return { handles, state, usernameInput: !!username.value, passwordInput: !!password.value };
  }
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
