import {
  type HostedTeachingPoint,
  isCanonicalUuid,
  parseHostedTeachingPoint,
} from "@salir/gbb-common/browser";

import { deepHit } from "./dom-controls.ts";
import { usernamePattern } from "./login-role.ts";
import type { TrustedFieldRuntime } from "./trusted-field-content.ts";
import { type TrustedFields, visible } from "./trusted-fields.ts";

const lifetime = 30_000;

function refuse(): never {
  throw new Error("HIGHLIGHT_REFUSED");
}

function describe(input: HTMLInputElement) {
  const form = input.form;
  const purpose = input.autocomplete
    .split(/\s+/)
    .filter((token) => token !== "webauthn")
    .at(-1);
  return {
    kind: input.type,
    form: !form
      ? "none"
      : form.getAttribute("method")?.toLowerCase() === "post"
        ? "post"
        : "non_post",
    autocomplete:
      purpose && ["username", "current-password", "one-time-code", "email"].includes(purpose)
        ? purpose
        : input.getAttribute("autocomplete")
          ? "other"
          : "none",
  };
}

/** Teaching describes one rendered control. It never requests a handle or inspects its contents. */
function targetAt(page: Document, point: HostedTeachingPoint) {
  const view = page.defaultView;
  if (
    !view ||
    view.top !== view ||
    view.document !== page ||
    page.visibilityState !== "visible" ||
    page.location.protocol !== "https:" ||
    page.location.origin === "null"
  )
    refuse();
  const input = deepHit(page, point.x, point.y, refuse);
  if (
    !(input instanceof view.HTMLInputElement) ||
    !["email", "password", "text", "tel"].includes(input.type) ||
    (point.role === "password") !== (input.type === "password") ||
    (point.role === "totp" && input.type === "email") ||
    input.matches(":disabled") ||
    input.readOnly
  )
    refuse();
  const rect = visible(input, new WeakMap());
  if (deepHit(page, rect.left + rect.width / 2, rect.top + rect.height / 2, refuse) !== input)
    refuse();
  return {
    input,
    rect,
    form: input.form,
    root: input.getRootNode(),
    url: page.location.href,
    summary: describe(input),
  };
}

function indicator(page: Document, rect: DOMRect) {
  const marker = page.createElement("div");
  marker.setAttribute("data-gbb-teach", "");
  marker.setAttribute("aria-hidden", "true");
  marker.inert = true;
  marker.style.cssText = `all:initial!important;position:fixed!important;pointer-events:none!important;
    z-index:2147483647!important;box-sizing:border-box!important;border:3px solid #1665ef!important;
    border-radius:4px!important;outline:2px solid white!important;
    left:${rect.left}px!important;top:${rect.top}px!important;
    width:${rect.width}px!important;height:${rect.height}px!important`;
  page.documentElement.append(marker);
  return marker;
}

// Removing then reinserting a node can defeat an identity check. Watch only
// the ancestor chain and the temporary indicator, including open shadow roots.
function watchTarget(
  input: HTMLInputElement,
  marker: HTMLElement,
  clear: () => void,
  signal: AbortSignal,
) {
  const chain = new Set<Node>([marker]);
  function invalid(records: MutationRecord[]) {
    return records.some(
      (record) =>
        record.type === "attributes" ||
        Array.from(record.removedNodes).some((node) => chain.has(node)),
    );
  }
  const observer = new MutationObserver((records) => {
    if (invalid(records)) clear();
  });
  signal.addEventListener("abort", () => observer.disconnect());
  observer.observe(marker, { attributes: true });
  observer.observe(input, {
    attributeFilter: ["form", "type", "autocomplete", "readonly", "disabled", "hidden", "inert"],
  });
  for (
    let node: Node | null = input;
    node;
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
  ) {
    chain.add(node);
    if (node.parentNode) observer.observe(node.parentNode, { childList: true });
  }
  return () => invalid(observer.takeRecords());
}

export function installHostedTeachingContent(
  runtime: TrustedFieldRuntime,
  page: Document = document,
  workerPath = "background.js",
  now = Date.now,
  fields?: TrustedFields,
) {
  const view = page.defaultView!;
  let pending:
    | {
        id: string;
        point: HostedTeachingPoint;
        target: ReturnType<typeof targetAt>;
        marker: HTMLElement;
        expires: number;
        timer: number;
        events: AbortController;
        changed: () => boolean;
      }
    | undefined;

  function clear() {
    if (!pending) return;
    const { events, timer, marker } = pending;
    pending = undefined;
    events.abort();
    view.clearTimeout(timer);
    marker.remove();
  }

  function command(value: Record<string, unknown>) {
    const keys = Object.keys(value).sort().join();
    const share =
      value.kind === "approve" && keys === "channel,id,kind,share" && value.share === true;
    if (
      share ||
      ((value.kind === "confirm" || value.kind === "approve") && keys === "channel,id,kind")
    ) {
      const active = pending;
      try {
        const time = now();
        if (
          !active ||
          active.id !== value.id ||
          !!active.point.review !== (value.kind === "approve") ||
          !Number.isSafeInteger(time) ||
          time >= active.expires ||
          active.expires - time > lifetime ||
          active.changed() ||
          !active.marker.isConnected ||
          !active.marker.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          return null;
        const prior = active.target;
        const next = targetAt(page, active.point);
        if (
          next.input !== prior.input ||
          next.form !== prior.form ||
          next.root !== prior.root ||
          next.url !== prior.url ||
          next.rect.x !== prior.rect.x ||
          next.rect.y !== prior.rect.y ||
          next.rect.width !== prior.rect.width ||
          next.rect.height !== prior.rect.height ||
          next.summary.kind !== prior.summary.kind ||
          next.summary.form !== prior.summary.form ||
          next.summary.autocomplete !== prior.summary.autocomplete
        )
          return null;
        if (active.point.review) fields!.approveRetry(active.id, next.input);
        if (share) return { summary: next.summary, pattern: usernamePattern(next.input) };
        return next.summary;
      } finally {
        clear();
      }
    }

    // A clear, a replacement suggestion or any malformed command cancels the last highlight.
    clear();
    if (
      value.kind !== "highlight" ||
      keys !== "channel,id,kind,point" ||
      !isCanonicalUuid(value.id)
    )
      return null;
    const point = parseHostedTeachingPoint(value.point);
    const target = targetAt(page, point);
    if (point.review) {
      if (!fields) refuse();
      fields.reviewUsername(value.id, target.input);
    }
    const events = new AbortController();
    const marker = indicator(page, target.rect);
    pending = {
      id: value.id,
      point,
      target,
      marker,
      expires: now() + lifetime,
      timer: view.setTimeout(clear, lifetime),
      events,
      changed: watchTarget(target.input, marker, clear, events.signal),
    };
    const options = { signal: events.signal, capture: true };
    for (const name of ["pagehide", "resize", "scroll", "popstate", "hashchange"])
      view.addEventListener(name, clear, options);
    page.addEventListener("visibilitychange", clear, options);
    view.navigation?.addEventListener("currententrychange", clear, options);
    return target.summary;
  }

  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL(workerPath) ||
      !message ||
      typeof message !== "object" ||
      Array.isArray(message) ||
      !("channel" in message) ||
      message.channel !== "gbb-teach-v1"
    )
      return;
    try {
      reply(command(message as Record<string, unknown>));
    } catch {
      clear();
      reply(null);
    }
  });
}
