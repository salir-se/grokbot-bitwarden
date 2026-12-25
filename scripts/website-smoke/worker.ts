import { inspectApplePanel } from "../../packages/browser-receiver/src/apple-panel.ts";
import { HostedBrowser } from "../../packages/browser-receiver/src/hosted-browser.ts";
import { APPLE_ACCOUNT, APPLE_SIGN_IN } from "../../packages/common/src/apple-sign-in.ts";
import { guardRules } from "./guard.ts";

declare const chrome: any;
const browser = new HostedBrowser(chrome);
let expectedTab: number | undefined;
let httpError: number | undefined;
let review: { documentId: string; code: number | undefined } | undefined;
chrome.webRequest.onCompleted.addListener(
  (event: { tabId: number; statusCode: number }) => {
    if (event.tabId === expectedTab)
      httpError = event.statusCode >= 400 ? event.statusCode : undefined;
  },
  { urls: ["https://*/*"], types: ["main_frame"] },
);

Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: {
    async dispatch(command: unknown) {
      if (command === "guard" || command === "guard-headed") {
        const [blank] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (blank?.url !== "about:blank" || !Number.isInteger(blank.id)) return false;
        expectedTab = blank.id;
        httpError = undefined;
        const resourceTypes = Object.values(chrome.declarativeNetRequest.ResourceType);
        const addRules = guardRules(
          command === "guard-headed" ? "headed" : "default",
          resourceTypes as string[],
        );
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [1, 2],
          addRules,
        });
        return (await chrome.declarativeNetRequest.getSessionRules()).length === addRules.length;
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== expectedTab || !tab?.url?.startsWith("https://"))
        return { status: "navigation_error" };
      if (command === "review" || command === "confirm") {
        const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
        if (!frame?.documentId || frame.url !== tab.url) return false;
        const panel =
          !httpError && new URL(tab.url).origin === APPLE_ACCOUNT
            ? await inspectApplePanel(
                chrome,
                tab.id,
                await chrome.webNavigation.getAllFrames({ tabId: tab.id }),
              )
            : null;
        const documentId = panel?.documentId ?? frame.documentId;
        if (command === "review") review = { documentId, code: httpError };
        if (review?.documentId !== documentId || review?.code !== httpError) return false;
        // An HTTP error is evidence of the response only. Never scan its contents.
        if (httpError) return command === "confirm" || { status: "http_error", code: httpError };
        return chrome.tabs
          .sendMessage(tab.id, command, { frameId: panel?.frameId ?? 0, documentId })
          .catch(() => false);
      }
      // A person reached the form first. Only its structure leaves the page.
      if (command === "skeleton")
        return chrome.tabs.sendMessage(tab.id, command, { frameId: 0 }).catch(() => null);
      if (httpError)
        return httpError <= 599
          ? { status: "http_error", code: httpError }
          : { status: "http_error" };
      const origin = new URL(tab.url).origin;
      const top = await chrome.webNavigation.getFrame({ tabId: expectedTab, frameId: 0 });
      if (!top?.documentId) return { status: "navigation_error" };
      let comparison;
      try {
        comparison = await chrome.tabs.sendMessage(tab.id, "markers", {
          frameId: 0,
          documentId: top.documentId,
        });
      } catch {
        return { status: "no_listener" };
      }
      if (!comparison) return { status: "unmeasured" };
      const { markers, conditions } = comparison;
      try {
        const discovered = await browser.discover(origin, Date.now() + 10000);
        const candidates = discovered.candidates.filter(
          ({ target }) =>
            target.tab_id === expectedTab &&
            ((target.frame_id === 0 && target.document_id === top.documentId) ||
              (origin === APPLE_ACCOUNT && target.origin === APPLE_SIGN_IN)),
        );
        if (!candidates.length) return { status: "refused", markers, conditions, hints: [] };
        const hints = new Set<string>();
        const unavailable = new Set<string>();
        for (const { discovery } of candidates)
          for (const frame of discovery.frames) {
            if (frame.webauthn_autocomplete) hints.add("webauthn");
            if (frame.human_check) conditions.push("human_check");
            for (const role of frame.unavailable_roles ?? []) unavailable.add(role);
            for (const field of frame.fields) {
              for (const hint of field.role_hints) hints.add(hint);
            }
          }
        return {
          status: "observed",
          conditions,
          unavailable: [...unavailable],
          hints: [...hints],
          markers,
        };
      } catch {
        return { status: "refused", markers, conditions, hints: [] };
      }
    },
  },
});
