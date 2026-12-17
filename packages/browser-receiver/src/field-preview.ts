/// <reference lib="dom" />
import { appleChild } from "./apple-account.ts";
import type { TrustedFieldRuntime } from "./trusted-field-content.ts";
import { type FieldPreview, TrustedFields } from "./trusted-fields.ts";

export const previewRoles = { username: "Username", password: "Password", totp: "One-time code" };
export const previewStates = {
  selectable: "Selectable",
  owner_clickup: "Owner approval · No automatic submission",
  owner_get: "Owner approval · GET may expose username in URL",
  non_post: "Form lacks POST",
  explicit_get: "Explicit GET submission",
  named_control: "Missing method with named controls",
  destination: "Unverified submission destination",
  override: "Submission override",
  covered: "Covered by another element",
  inaccessible: "Hidden from accessibility tools",
};

function label({ role, state }: FieldPreview) {
  return previewRoles[role] + " · " + previewStates[state];
}

// The page can see the temporary host. Keep its attributes constant and put
// only fixed role and status labels inside the closed shadow root.
export function paintFieldPreview(page: Document, fields: FieldPreview[], onClear: () => void) {
  const view = page.defaultView!;
  const host = page.createElement("div");
  host.setAttribute("data-gbb-field-preview", "");
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;overflow:hidden!important";
  const layer = host.attachShadow({ mode: "closed" });
  const targets = new Map<HTMLInputElement, DOMRect>();
  for (const field of fields) {
    // Don't draw a login box on top of a dialog. Report the reason in the popup.
    if (field.state === "covered" || field.state === "inaccessible") continue;
    const rects = field.members.map((input) => {
      const rect = input.getBoundingClientRect();
      targets.set(input, rect);
      return rect;
    });
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const color = field.state === "selectable" ? "#1458b8" : "#934207";
    const outline = page.createElement("div");
    outline.style.cssText = `position:absolute;left:${left - 2}px;top:${top - 2}px;width:${right - left + 4}px;height:${bottom - top + 4}px;box-sizing:border-box;border:2px solid ${color};border-radius:6px;box-shadow:0 0 0 2px white`;
    const tag = page.createElement("div");
    tag.textContent =
      field.state === "owner_get" || field.state === "owner_clickup"
        ? label(field)
        : previewRoles[field.role] +
          (field.state === "selectable" ? " · Selectable" : " · Blocked");
    // Keep the site's own left-aligned field label readable. Stay within the viewport.
    const edge = Math.min(view.innerWidth, Math.max(right, 188));
    tag.style.cssText = `position:absolute;right:${view.innerWidth - edge}px;top:${top >= 26 ? top - 24 : bottom + 2}px;
      white-space:nowrap;font:600 12px/16px system-ui;color:white;background:${color};
      border-radius:4px;padding:3px 7px;box-shadow:0 1px 5px #142b4833`;
    layer.append(outline, tag);
  }
  if (!targets.size) return;
  page.documentElement.append(host);

  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  function clear() {
    onClear();
    events.abort();
    observer.disconnect();
    view.clearInterval(movement);
    view.clearTimeout(expiry);
    host.remove();
  }
  const expiry = view.setTimeout(clear, 15000);
  const url = page.location.href;
  const movement = view.setInterval(() => {
    if (!host.isConnected || page.location.href !== url) return clear();
    for (const [input, prior] of targets) {
      const rect = input.getBoundingClientRect();
      if (
        !input.isConnected ||
        rect.x !== prior.x ||
        rect.y !== prior.y ||
        rect.width !== prior.width ||
        rect.height !== prior.height
      )
        return clear();
    }
  }, 200);
  const observer = new MutationObserver(clear);
  for (const input of targets.keys()) {
    observer.observe(input, { attributes: true });
    if (input.form)
      observer.observe(input.form, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      });
  }
  // Removing the host changes the document tree. Wait for the synchronous fill
  // and its per-field mutation checks to finish, still before the next paint.
  view.addEventListener("input", () => queueMicrotask(clear), { ...options, once: true });
  for (const event of [
    "pagehide",
    "resize",
    "scroll",
    "pointerdown",
    "keydown",
    "visibilitychange",
    "popstate",
    "hashchange",
  ])
    view.addEventListener(event, clear, options);
  return clear;
}

export function installFieldPreview(runtime: TrustedFieldRuntime, page: Document) {
  if (page.defaultView?.top !== page.defaultView && !appleChild(page)) return;
  let clear: (() => void) | undefined;
  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL("popup.html") ||
      (message !== "gbb-preview-show" && message !== "gbb-preview-hide")
    )
      return;
    clear?.();
    clear = undefined;
    if (message === "gbb-preview-hide") {
      reply([]);
      return;
    }
    try {
      const fields = TrustedFields.preview(page, true);
      if (fields.length > 20) throw Error("PREVIEW_LIMIT");
      clear = paintFieldPreview(page, fields, () => {
        clear = undefined;
      });
      reply(fields.map(label));
    } catch {
      reply(null);
    }
  });
}
