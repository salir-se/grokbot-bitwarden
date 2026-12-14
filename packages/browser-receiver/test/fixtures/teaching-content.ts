import { installHostedTeachingContent } from "../../src/hosted-teaching-content.ts";
import type { TrustedFieldRuntime } from "../../src/trusted-field-content.ts";

declare const chrome: { runtime: TrustedFieldRuntime };
const { runtime } = chrome;
type Listener = Parameters<TrustedFieldRuntime["onMessage"]["addListener"]>[0];
let receive: Listener;
const worker = runtime.getURL("worker.js");
let now = Date.now();
installHostedTeachingContent(
  {
    id: runtime.id,
    getURL: (file) => runtime.getURL(file),
    onMessage: {
      addListener: (listener) => {
        receive = listener;
      },
    },
  },
  document,
  "worker.js",
  () => now,
);

runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== runtime.id || sender.tab !== undefined || sender.url !== worker) return;
  const task = message as { channel: string; kind: string; scenario: string };
  if (task.channel !== "fixture-trusted-fields") return;
  if (task.kind === "ready") {
    reply({ ready: true });
    return;
  }
  const scenario = task.scenario;
  document.body.innerHTML = "<main></main>";
  const main = document.querySelector("main")!;
  const root = scenario === "shadow" ? main.attachShadow({ mode: "open" }) : main;
  const form = document.createElement("form");
  form.method = scenario === "non-post" ? "get" : "post";
  root.append(form);
  const input = document.createElement("input");
  input.type =
    scenario === "password"
      ? "password"
      : scenario === "code"
        ? "tel"
        : scenario === "shadow"
          ? "text"
          : "email";
  input.setAttribute(
    "autocomplete",
    scenario === "password"
      ? "current-password"
      : scenario === "code"
        ? "one-time-code"
        : scenario === "shadow"
          ? "unknown-token"
          : "username webauthn",
  );
  (scenario === "shadow" ? root : form).append(input);
  let touched = false;
  for (const event of ["focus", "input", "change", "click"])
    input.addEventListener(event, () => {
      touched = true;
    });
  Object.defineProperty(input, "value", {
    get() {
      touched = true;
      throw new Error("forbidden");
    },
    set() {
      touched = true;
      throw new Error("forbidden");
    },
  });
  const { left, top, width, height } = input.getBoundingClientRect();
  const point = {
    x: Math.floor(left + width / 2),
    y: Math.floor(top + height / 2),
    role:
      scenario === "password" || scenario === "mismatch"
        ? "password"
        : scenario === "code" || scenario === "email-code"
          ? "totp"
          : "username",
  };
  const send = (payload: object, source = sender) => {
    let response: unknown = "ignored";
    receive({ channel: "gbb-teach-v1", ...payload }, source, (value) => {
      response = value;
    });
    return response;
  };
  const cover = () =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div style="position:fixed;inset:0;background:white;z-index:10"></div>',
    );
  const id = crypto.randomUUID();
  const request = { kind: "highlight", point, id };
  if (scenario === "messages") {
    reply({
      ignored: [
        send(request, { ...sender, id: "foreign" }),
        send(request, { ...sender, tab: {} }),
        send(request, { ...sender, url: runtime.getURL("popup.html") }),
        send({ ...request, channel: "unknown" }),
      ],
      invalid: [
        send({ ...request, id: "wrong" }),
        send({ ...request, extra: true }),
        send({ ...request, point: { ...point, x: 1.5 } }),
        send({ ...request, point: { ...point, role: "other" } }),
        send({ ...request, point: { ...point, x: 65535 } }),
      ],
    });
    return;
  }
  if (scenario === "disabled") input.disabled = true;
  if (scenario === "readonly") input.readOnly = true;
  if (scenario === "inert") main.inert = true;
  if (scenario === "covered") cover();
  if (scenario === "hidden") input.style.opacity = "0";
  if (scenario === "aria-hidden") main.ariaHidden = "true";
  const highlight = send(request);
  const indicator = () => document.querySelector<HTMLElement>("[data-gbb-teach]");
  const marker = indicator();
  const visible =
    !!marker &&
    marker.checkVisibility() &&
    getComputedStyle(marker).pointerEvents === "none" &&
    marker.getBoundingClientRect().width >= width;
  if (scenario === "replace") input.replaceWith(input.cloneNode());
  if (scenario === "reinsert") {
    input.remove();
    form.append(input);
  }
  if (scenario === "marker-moved") marker?.style.setProperty("left", "0", "important");
  if (scenario === "clock-rollback") now--;
  if (scenario === "move") main.style.marginLeft = "3px";
  if (scenario === "redirect") history.pushState({}, "", "/other");
  if (scenario === "changed") form.method = "get";
  if (scenario === "obscure") cover();
  if (scenario === "detached") marker?.remove();
  if (scenario === "pagehide") window.dispatchEvent(new PageTransitionEvent("pagehide"));
  if (scenario === "clear") send({ kind: "clear" });
  if (scenario === "expired") now += 30_000;
  const confirm = send({ kind: "confirm", id: scenario === "wrong-id" ? crypto.randomUUID() : id });
  const removed = !indicator();
  const replay = send({ kind: "confirm", id });
  reply({ highlight, visible, confirm, removed, replay, touched });
});
