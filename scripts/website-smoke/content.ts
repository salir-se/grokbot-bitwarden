import { appleChild } from "../../packages/browser-receiver/src/apple-account.ts";
import { installPanelChecks } from "../../packages/browser-receiver/src/apple-panel-content.ts";
/// <reference lib="dom" />
import {
  composedParent,
  hasDisallowedTransform,
} from "../../packages/browser-receiver/src/dom-controls.ts";
import { paintFieldPreview } from "../../packages/browser-receiver/src/field-preview.ts";
import { MAX_ROOTS, TrustedFields } from "../../packages/browser-receiver/src/trusted-fields.ts";
import { formSkeleton } from "./form-skeleton.ts";

// Only discovery is reachable. No vault, pairing, preparation or input listener.
declare const chrome: any;
installPanelChecks(chrome.runtime, document, "worker.js");
const fields = new TrustedFields(document, Date.now, true);
let confirmPreview: (() => boolean) | undefined;
let clearPreview: (() => void) | undefined;
chrome.runtime.onMessage.addListener(
  (message: any, sender: any, reply: (response: unknown) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      sender.tab ||
      sender.url !== chrome.runtime.getURL("worker.js")
    )
      return;
    if (message?.channel === "gbb-trusted-fields-v1" && message.kind === "discover") {
      try {
        reply({ ok: true, discovery: fields.discover() });
      } catch {
        reply({ ok: false });
      }
    } else if (message === "review" && (window === top || appleChild(document))) {
      clearPreview?.();
      confirmPreview = undefined;
      try {
        const preview = TrustedFields.preview(document, true);
        if (preview.length > 20 || document.hidden) return reply(null);
        clearPreview = paintFieldPreview(document, preview, () => {
          confirmPreview = undefined;
          clearPreview = undefined;
        });
        const url = location.href;
        confirmPreview = () => {
          if (document.hidden || location.href !== url) return false;
          const current = TrustedFields.preview(document, true);
          return (
            current.length === preview.length &&
            current.every(({ role, state, members }, i) => {
              const before = preview[i]!;
              return (
                role === before.role &&
                state === before.state &&
                members.length === before.members.length &&
                members.every((node, j) => node === before.members[j])
              );
            })
          );
        };
        reply(preview.map(({ role, state }) => ({ role, state })));
      } catch {
        reply(null);
      }
    } else if (message === "confirm" && (window === top || appleChild(document))) {
      try {
        reply(confirmPreview?.() === true);
      } catch {
        reply(false);
      }
    } else if (message === "skeleton" && window === top) {
      try {
        reply(formSkeleton(document));
      } catch {
        reply(null);
      }
    } else if (message === "markers") {
      // Independent, intentionally broad comparison. Never read a value, label or identifier.
      const markers = new Set<string>();
      const conditions = new Set<string>();
      let textControl = false;
      let embeddedPanel = false;
      const roots: (Document | ShadowRoot)[] = [document];
      for (const root of roots) {
        const elements = root.querySelectorAll("*");
        if (elements.length > 20000) return reply(null);
        for (const element of elements) {
          if (
            element instanceof HTMLIFrameElement &&
            element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          ) {
            const rect = element.getBoundingClientRect();
            if (rect.width >= 175 && rect.height >= 40) embeddedPanel = true;
          }
          if (element.shadowRoot && roots.length < MAX_ROOTS) roots.push(element.shadowRoot);
          if (
            !(element instanceof HTMLInputElement) ||
            !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          )
            continue;
          const tokens = element.autocomplete.split(/\s+/);
          const rect = element.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) continue;
          if (["text", "tel", "email", "password"].includes(element.type)) textControl = true;
          if (
            !["text", "email", "password", "tel"].includes(element.type) &&
            tokens.length &&
            tokens[0]
          )
            conditions.add("other_type");
          if (
            tokens.includes("webauthn") &&
            !tokens.includes("username") &&
            !tokens.includes("email")
          )
            conditions.add("other_webauthn");
          if (element.closest("[inert],[hidden]")) conditions.add("inactive");
          if (element.closest('[aria-hidden="true" i]')) conditions.add("aria_hidden");
          const style = getComputedStyle(element);
          if (
            element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) <
              2 ||
            element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) <
              2
          )
            conditions.add("empty_content");
          if (element.form) {
            if (
              !["", "_self", "_top", "_parent"].includes(
                (
                  element.form.getAttribute("target") ||
                  document.querySelector("base[target]")?.getAttribute("target") ||
                  ""
                ).toLowerCase(),
              )
            )
              conditions.add("other_target");
            if (element.form.querySelector("[formaction],[formmethod],[formenctype],[formtarget]"))
              conditions.add("override");
            if (element.form.method !== "post") conditions.add("non_post");
            if (new URL(element.form.action, location.href).origin !== location.origin)
              conditions.add("different_origin");
            if (element.form.enctype !== "application/x-www-form-urlencoded")
              conditions.add("encoding");
          }
          if (element.disabled || element.readOnly) conditions.add("disabled");
          if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight)
            conditions.add("offscreen");
          if (
            root.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) !==
            element
          )
            conditions.add("not_hit");
          for (let node: Element | null = element; node; node = composedParent(node))
            if (hasDisallowedTransform(getComputedStyle(node))) conditions.add("transformed");
          if (element.type === "email" || tokens.includes("username") || tokens.includes("email"))
            markers.add("username");
          if (element.type === "password" && !tokens.includes("new-password"))
            markers.add("password");
          if (tokens.includes("one-time-code")) markers.add("totp");
          if (tokens.includes("webauthn")) markers.add("webauthn");
        }
      }
      // Explain empty comparisons without reading frame content or promoting text boxes to roles.
      if (!markers.size) {
        if (textControl) conditions.add("text_control");
        if (embeddedPanel) conditions.add("embedded_panel");
      }
      reply({ markers: [...markers], conditions: [...conditions] });
    }
  },
);
