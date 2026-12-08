// Demonstration adapter: actual owner UI/controller and notification copy; synthetic transport and vault metadata.
import { createRecipientKey, extensionReceiverFingerprint } from "gbb:common-browser";
import { wireHostedOwner } from "gbb:hosted-owner";
import { wireNotificationWorker } from "gbb:notification-worker";
const element = (id: string) => document.getElementById(id)!;
for (const id of ["unlock-form", "challenge", "handoff-panel", "requests"])
  element(id).hidden = true;
for (const id of ["approvals", "disconnect", "notification-panel"]) element(id).hidden = false;
element("unlock").classList.add("vault-connected");
document.querySelector("#unlock .unlock-heading h2")!.textContent = "Bitwarden connected";
element("unlock-status").textContent = "Bitwarden unlocked as de***er@example.com";
element("binding").textContent = "Access active while this page is connected";
element("notification-button").hidden = true;
element("notification-status").textContent = "Notifications enabled on this demo device";
element("connection").textContent = "Connected";
const disclaimer = document.createElement("p");
disclaimer.textContent = "UI sample · simulated requests and notification delivery";
disclaimer.style.cssText =
  "position:fixed;bottom:0;left:0;right:0;margin:0;padding:8px 12px;background:#10263b;color:white;z-index:10001;text-align:center;font:13px system-ui";
document.body.append(disclaimer);
const callbacks: any[] = [],
  connections: any[] = [],
  states: any[] = [],
  focus: any[] = [];
const offer = {
  version: 1,
  receiver_epoch: crypto.randomUUID(),
  recipient_public_key: (await createRecipientKey()).publicKey,
};
const now = Date.now();
const receiver = {
  offer,
  fingerprint: extensionReceiverFingerprint(offer),
  owner_confirmed: true,
  receiver_confirmed: true,
  enrollment: {
    id: crypto.randomUUID(),
    confirmation_id: "a".repeat(22),
    connection: "c.abcdefghijklmnopqrstuv",
    account_revision: 0,
    issued_at_ms: now,
    expires_at_ms: now + 120000,
    receiver_fingerprint: extensionReceiverFingerprint(offer),
    accepted_at_ms: now + 1,
  },
};
const context: any = {
  channel: "gbb-hosted-v1",
  kind: "context",
  connection: "c.abcdefghijklmnopqrstuv",
  accountRevision: 0,
  receiver,
  source: null,
  requests: [],
  fill_allowance: null,
};
const frame = () => callbacks.forEach((fn) => fn(structuredClone(context)));
const commands: any[] = [];
const page: any = {
  accountRevision: () => 0,
  onAccountReset() {},
  onState(fn: any) {
    states.push(fn);
  },
  hosted: {
    onMessage(fn: any) {
      callbacks.push(fn);
    },
    onConnection(fn: any) {
      connections.push(fn);
    },
    onRequestFocus(fn: any) {
      focus.push(fn);
    },
    hideLegacyRequests() {},
    send(cmd: any) {
      commands.push(cmd);
      if (cmd.kind === "context") queueMicrotask(frame);
      if (cmd.kind === "source.open") {
        context.source = cmd.source;
        queueMicrotask(frame);
      }
      if (cmd.kind === "fill.ready" || cmd.kind === "fill.deny") {
        const request = context.requests.find((r: any) => r.operation_id === cmd.operation_id);
        if (request) {
          request.state = cmd.kind === "fill.ready" ? "ready" : "denied";
          queueMicrotask(frame);
        }
      }
      return true;
    },
  },
};
const vault: any = {
  status: { phase: "unlocked" },
  subscribe() {
    return () => {};
  },
  async findLogins() {
    return [
      {
        id: "demo-local-only",
        name: "Demo account",
        hasUsername: true,
        hasPassword: true,
        hasTotp: true,
      },
    ];
  },
  async sealLoginForReceiver() {
    throw Error("Demo never releases credentials");
  },
};
wireHostedOwner(page, vault);
states.forEach((fn) => fn("active"));
connections.forEach((fn) => fn(true));
frame();
let revision = 0,
  requestId = "";
function renderAllowanceTime() {
  const deadline = context.fill_allowance?.expires_at_ms;
  if (typeof deadline !== "number") return;
  const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  element("allowance").textContent =
    `Allowing matching fills without asking — ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")} left`;
}
setInterval(renderAllowanceTime, 1000);
function policy(timed: boolean) {
  context.fill_allowance = timed
    ? { revision: ++revision, expires_at_ms: Date.now() + 3600000 }
    : null;
  for (const id of ["allowance", "stop-allowance"]) element(id).hidden = !timed;
  renderAllowanceTime();
  frame();
}
element("mode-timed").addEventListener("change", () => (element("durations").hidden = false));
element("duration-1-hour").addEventListener("change", () => policy(true));
element("mode-ask").addEventListener("change", () => {
  element("durations").hidden = true;
  policy(false);
});
element("stop-allowance").addEventListener("click", () => {
  (element("mode-ask") as HTMLInputElement).checked = true;
  element("durations").hidden = true;
  policy(false);
});
const events = new Map<string, (event: any) => void>();
let banner: HTMLElement | undefined;
wireNotificationWorker({
  location: { origin: location.origin },
  registration: {
    async showNotification(title, options) {
      banner?.remove();
      const b = document.createElement("button");
      b.type = "button";
      b.id = "demo-notification";
      b.style.cssText =
        "display:grid;grid-template-columns:32px minmax(0,1fr);align-items:start;gap:12px;position:fixed;top:12px;left:12px;right:12px;width:calc(100% - 24px);max-width:460px;margin:0 auto;z-index:10000;background:#fff;color:#14243a;border:1px solid #d6deea;box-shadow:0 6px 24px #10263b26;border-radius:16px;padding:16px;text-align:left;white-space:normal;font:14px/1.45 system-ui,-apple-system,sans-serif";
      const icon = document.createElement("img");
      icon.src = "/pair/brand.png";
      icon.alt = "";
      icon.width = 32;
      icon.height = 32;
      icon.style.cssText = "display:block;width:32px;height:32px;border-radius:8px;margin-top:1px";
      const content = document.createElement("div");
      content.style.minWidth = "0";
      const header = document.createElement("div");
      header.style.cssText = "display:flex;align-items:center;gap:8px;margin:0 0 6px";
      const brand = document.createElement("strong");
      brand.textContent = "Grok Bot · Bitwarden";
      brand.style.cssText = "font-size:13px;font-weight:650;line-height:1.3;color:#263b54";
      const demo = document.createElement("small");
      demo.textContent = "DEMO";
      demo.style.cssText =
        "margin-left:auto;font-size:9px;font-weight:600;letter-spacing:.07em;color:#526174;line-height:1.3";
      header.append(brand, demo);
      const copy = document.createElement("span");
      copy.textContent = String(options.body);
      copy.style.cssText =
        "display:block;font-size:14px;font-weight:400;line-height:1.45;letter-spacing:0;color:#23364d";
      const action = document.createElement("span");
      action.textContent = String(options.body).startsWith("A browser request was allowed")
        ? "View activity →"
        : "Review request →";
      action.style.cssText =
        "display:block;margin-top:9px;color:#1554bd;font-size:12px;font-weight:650;line-height:1.35";
      content.append(header, copy, action);
      b.append(icon, content);
      b.onclick = () => {
        events.get("notificationclick")?.({
          notification: {
            data: options.data,
            close() {
              b.remove();
            },
          },
          waitUntil(p: Promise<unknown>) {
            void p;
          },
        });
      };
      document.body.append(b);
      banner = b;
    },
  },
  clients: {
    async claim() {},
    async matchAll() {
      return [
        {
          url: location.href,
          async focus() {},
          postMessage(value: any) {
            focus.forEach((fn) => fn(value.requestId));
          },
        },
      ];
    },
    async openWindow() {
      return null;
    },
  },
  async skipWaiting() {},
  async fetch() {
    return Response.json({ path: "/pair/s.abcdefghijklmnopqrstuv", requestId });
  },
  addEventListener(type, fn) {
    events.set(type, fn);
  },
});
// A localhost-only sample path lets the production notification click handler focus the matching demo.
(window as any).demo = {
  commands,
  async request(mode = "login") {
    requestId = "r." + crypto.randomUUID().replaceAll("-", "").slice(0, 22);
    const req = {
      operation_id: crypto.randomUUID(),
      request_id: requestId,
      website: "https://login.docker.com",
      reason: "Sign in to Docker Hub",
      mode,
      fields: mode === "totp" ? 4 : 3,
      expires_at_ms: Date.now() + 90000,
      state: "pending",
      fields_filled: [],
      ...(context.fill_allowance ? { allowance_revision: context.fill_allowance.revision } : {}),
    };
    context.requests = [...context.requests, req];
    frame();
    let work = Promise.resolve();
    events.get("push")?.({
      data: {
        json: () => ({
          v: 1,
          intent: "a".repeat(22),
          ...(context.fill_allowance ? { informational: true } : {}),
        }),
      },
      waitUntil(p: Promise<void>) {
        work = p;
      },
    });
    await work;
  },
  focus() {
    element("hosted-owner").scrollIntoView({ block: "start", behavior: "smooth" });
  },
  ready: true,
};
