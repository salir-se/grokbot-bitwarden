import {
  codeAuthorizedReceiver,
  extensionReceiverFingerprint,
  type FieldRole,
  type HostedFillIntent,
  type HostedFillOutcome,
  type HostedOwnerCommand,
  type HostedOwnerContext,
  type HostedOwnerFrame,
  parseExtensionFillBinding,
} from "@salir/gbb-common/browser";

import { OwnerDeliverySession } from "./delivery.ts";
import type { MatchedLogin, UnlockController } from "./unlock/controller.ts";
import type { SessionState } from "./view-model.ts";

type WithoutEnvelope<T> = T extends unknown ? Omit<T, "channel" | "accountRevision"> : never;
export type HostedOwnerInput = WithoutEnvelope<HostedOwnerCommand>;
export interface HostedOwnerPort {
  copyFingerprint?(text: string): Promise<void>;
  send(command: HostedOwnerInput): boolean;
  onMessage(listener: (frame: HostedOwnerFrame) => void): void;
  onConnection(listener: (online: boolean) => void): void;
  onRequestFocus(listener: (id: string) => void): void;
  hideLegacyRequests(ids: string[]): void;
}
interface OwnerPage {
  hosted: HostedOwnerPort;
  accountRevision(): number;
  onAccountReset(listener: () => void): void;
  onState(listener: (state: SessionState) => void): void;
}
export interface HostedOwnerViewState {
  readonly receipts: readonly HostedFillOutcome[];
  readonly fingerprint: string | null;
  readonly locallyApproved: boolean;
  readonly paired: boolean;
  readonly status: string;
  readonly requests: readonly {
    readonly intent: HostedFillIntent;
    readonly names: readonly string[];
    readonly canAllow: boolean;
    readonly message: string;
  }[];
}
interface OwnerOptions {
  readonly page: OwnerPage;
  readonly vault: UnlockController;
  readonly view: { render(state: HostedOwnerViewState): void };
  readonly storage?: Storage;
  readonly copy?: (text: string) => Promise<void>;
  readonly now?: () => number;
  readonly setTimeout?: (handler: () => void, ms: number) => number;
  readonly clearTimeout?: (handle: number) => void;
}
const roles = (mask: number): FieldRole[] =>
  (["username", "password", "totp"] as const).filter((_, bit) => (mask & (1 << bit)) !== 0);
const pendingStates = new Set([
  "pending",
  "ready",
  "preparing",
  "releasing",
  "delivering",
  "needs_fields",
]);
const outcome: Record<string, string> = {
  ready: "Approved locally. Ask Grok Bot to refresh the fields and continue.",
  preparing: "Checking the browser fields…",
  releasing: "Encrypting for the browser…",
  delivering: "Encrypted input sent. Waiting for the browser…",
  filled: "Requested fields filled. This does not confirm sign-in.",
  input_unknown: "Input status is unknown. Check the browser before trying again.",
  denied: "You denied this fill.",
  expired: "This fill expired. Ask Grok Bot for a new request.",
  refused: "This fill was refused. Ask Grok Bot for a new request.",
  unavailable: "Browser input is unavailable.",
  needs_fields: "Ask Grok Bot to refresh the fields and continue.",
  conflict: "The request changed. Ask Grok Bot for a new request.",
};

/** Local consent and item choices never leave this closure; only the delivery is encrypted and signed. */
export function createHostedOwner(options: OwnerOptions) {
  const { page, vault } = options;
  const now = options.now ?? Date.now;
  const later =
    options.setTimeout ??
    ((handler, ms) => globalThis.setTimeout(handler, ms) as unknown as number);
  const cancel = options.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle));
  let context: HostedOwnerContext | null = null;
  let session: OwnerDeliverySession | null = null;
  let opening = false,
    online = false,
    stopped = false,
    sourceBlocked = false;
  let roomState: SessionState = "opened";
  let serial = 0,
    ackTimer: number | null = null;
  let message = "Connect the browser extension from Grok Bot to enable encrypted fills.";
  const selected = new Map<string, MatchedLogin[]>();
  const matching = new Set<string>();
  const approved = new Map<string, { intent: HostedFillIntent; source: OwnerDeliverySession }>();
  const details = new Map<string, string>();
  const pinKey = () =>
    context ? `gbb-receiver:${context.connection}:${context.accountRevision}` : "";
  let volatilePin = "";
  function pinned(): boolean {
    if (!context?.receiver) return false;
    try {
      return (options.storage?.getItem(pinKey()) ?? volatilePin) === context.receiver.fingerprint;
    } catch {
      return volatilePin === context.receiver.fingerprint;
    }
  }
  function paired(): boolean {
    return (
      !!context?.receiver &&
      pinned() &&
      context.receiver.owner_confirmed &&
      context.receiver.receiver_confirmed
    );
  }
  function current(): boolean {
    return (
      online &&
      !stopped &&
      roomState === "active" &&
      vault.status.phase === "unlocked" &&
      paired() &&
      session !== null &&
      context?.source?.generation === session.generation &&
      context.source.signing_key === session.publicSigningKey
    );
  }
  function revoke(notify = true): void {
    serial++;
    if (ackTimer !== null) cancel(ackTimer);
    ackTimer = null;
    const previous = session;
    session = null;
    opening = false;
    selected.clear();
    matching.clear();
    approved.clear();
    details.clear();
    previous?.revoke();
    if (previous && notify && online)
      page.hosted.send({ kind: "source.close", generation: previous.generation });
  }
  function render(): void {
    const ready = current();
    options.view.render({
      receipts: context?.receipts ?? [],
      fingerprint: context?.receiver?.fingerprint ?? null,
      locallyApproved: pinned(),
      paired: paired(),
      status: message,
      requests: (context?.requests ?? []).map((intent) => ({
        intent,
        names: (selected.get(intent.operation_id) ?? []).map((item, index, matches) => {
          const name = item.name ?? `Login ${index + 1}`;
          return matches.length > 1 && item.username ? `${name} (${item.username})` : name;
        }),
        canAllow:
          ready &&
          intent.state === "pending" &&
          now() < intent.expires_at_ms &&
          (selected.get(intent.operation_id)?.length ?? 0) > 0 &&
          !approved.has(intent.operation_id),
        message:
          details.get(intent.operation_id) ??
          outcome[intent.state] ??
          (!ready
            ? roomState === "active" && vault.status.phase !== "unlocked"
              ? "Review this fill on the access page where Bitwarden is unlocked."
              : "Unlock Bitwarden and finish connecting Grok Bot to review this fill."
            : matching.has(intent.operation_id)
              ? "Finding matching logins on this device…"
              : "Choose a login, then allow this fill."),
      })),
    });
  }
  function reconcile(): void {
    if (stopped) return;
    if (!online || roomState !== "active" || vault.status.phase !== "unlocked" || !paired()) {
      if (session) revoke();
      if (context?.receiver)
        message = !pinned()
          ? "Reconnect Bitwarden for a new six-digit code to bind this browser."
          : !paired()
            ? "Connecting the browser extension automatically…"
            : vault.status.phase !== "unlocked"
              ? roomState === "active"
                ? "Bitwarden is connected on another access page. Review fills there, or disconnect to use this page."
                : "Browser paired. Unlock Bitwarden to review requested fills."
              : "Finish connecting Grok Bot before allowing fills.";
      render();
      return;
    }
    if (context?.source && context.source.generation !== session?.generation) {
      if (session) revoke();
      message =
        "Another access page is providing credentials. Disconnect it before using this page.";
      render();
      return;
    }
    if (session && !context?.source && !opening) revoke();
    if (!session && !sourceBlocked && context && !context.source) {
      try {
        session = new OwnerDeliverySession(context.connection, vault, now);
        session.enroll(context.receiver!.offer, context.receiver!.fingerprint);
        opening = true;
        if (
          !page.hosted.send({
            kind: "source.open",
            source: { generation: session.generation, signing_key: session.publicSigningKey },
          })
        )
          throw new Error("REFUSED");
        ackTimer = later(() => {
          if (opening) {
            sourceBlocked = true;
            revoke();
            message =
              "The browser did not confirm the connection. Unlock Bitwarden again to retry.";
            render();
          }
        }, 10_000);
      } catch {
        sourceBlocked = true;
        revoke();
        message = "The encrypted browser connection could not be established.";
      }
    }
    if (current()) {
      opening = false;
      if (ackTimer !== null) cancel(ackTimer);
      ackTimer = null;
      message = "Browser verified. Every fill needs your approval on this device.";
      for (const intent of context!.requests) {
        if (
          intent.state !== "pending" ||
          intent.expires_at_ms <= now() ||
          selected.has(intent.operation_id) ||
          matching.has(intent.operation_id)
        )
          continue;
        const token = serial;
        const source = session;
        matching.add(intent.operation_id);
        void vault
          .findLogins(intent.website, { fields: roles(intent.fields) })
          .then((matches) => {
            if (stopped || serial !== token || session !== source || !current()) return;
            matching.delete(intent.operation_id);
            selected.set(intent.operation_id, matches);
            if (matches.length === 0)
              details.set(
                intent.operation_id,
                "No matching login contains these fields. In Bitwarden, add this site under Website URLs and fill the requested fields; the item name alone does not count. Reconnect Bitwarden here after saving, then ask Grok Bot for a new request.",
              );
            render();
          })
          .catch(() => {
            if (serial === token && session === source) {
              matching.delete(intent.operation_id);
              selected.set(intent.operation_id, []);
              details.set(
                intent.operation_id,
                "Matching logins could not be read. Unlock Bitwarden again to retry.",
              );
              render();
            }
          });
      }
    } else if (opening) message = "Waiting for the browser to confirm the encrypted connection…";
    render();
  }
  async function release(frame: Extract<HostedOwnerFrame, { kind: "release" }>): Promise<void> {
    const source = session;
    const token = serial;
    const consent = approved.get(frame.binding.operation_id);
    if (!source || !consent || consent.source !== source || !current()) return;
    try {
      const binding = parseExtensionFillBinding(frame.binding);
      const intent = consent.intent;
      if (
        frame.accountRevision !== page.accountRevision() ||
        !context ||
        binding.connection !== context.connection ||
        binding.source_generation !== source.generation ||
        binding.receiver_epoch !== context.receiver?.offer.receiver_epoch ||
        binding.request_id !== intent.request_id ||
        binding.operation_id !== intent.operation_id ||
        binding.fields !== intent.fields ||
        binding.target.origin !== intent.website ||
        now() >= intent.expires_at_ms
      )
        throw new Error("REFUSED");
      approved.delete(intent.operation_id);
      details.set(intent.operation_id, "Encrypting for the browser…");
      render();
      const delivery = await source.release(binding);
      if (
        stopped ||
        serial !== token ||
        source !== session ||
        !current() ||
        now() >= binding.expires_at_ms
      )
        return;
      if (
        !page.hosted.send({ kind: "source.delivery", operation_id: intent.operation_id, delivery })
      )
        throw new Error("REFUSED");
      details.set(intent.operation_id, "Encrypted input sent. Waiting for the browser…");
      render();
    } catch {
      if (serial === token) {
        details.set(
          frame.binding.operation_id,
          "This fill could not be encrypted. Ask Grok Bot for a new request.",
        );
        render();
      }
    }
  }
  page.hosted.onMessage((frame) => {
    if (stopped || !online || frame.accountRevision !== page.accountRevision()) return;
    if (frame.kind === "release") {
      void release(frame);
      return;
    }
    try {
      if (
        frame.receiver &&
        extensionReceiverFingerprint(frame.receiver.offer) !== frame.receiver.fingerprint
      )
        throw new Error("REFUSED");
      if (
        frame.receiver?.enrollment &&
        !codeAuthorizedReceiver(frame.receiver, frame.connection, frame.accountRevision)
      )
        throw new Error("REFUSED");
      if (
        context?.receiver?.enrollment &&
        context.connection === frame.connection &&
        context.accountRevision === frame.accountRevision &&
        frame.receiver?.enrollment?.id !== context.receiver.enrollment.id
      )
        throw new Error("REFUSED");
      if (
        context &&
        (context.connection !== frame.connection ||
          context.accountRevision !== frame.accountRevision ||
          context.receiver?.fingerprint !== frame.receiver?.fingerprint)
      ) {
        revoke();
        volatilePin = "";
      }
      if (
        session &&
        frame.source?.generation === session.generation &&
        frame.source.signing_key !== session.publicSigningKey
      )
        throw new Error("REFUSED");
      for (const [operationId, consent] of approved) {
        const fresh = frame.requests.find((request) => request.operation_id === operationId);
        if (!fresh && frame.receipts?.some((receipt) => receipt.operation_id === operationId)) {
          consent.source.cancel(consent.intent.request_id);
          approved.delete(operationId);
          selected.delete(operationId);
          details.delete(operationId);
          continue;
        }
        if (
          !fresh ||
          fresh.request_id !== consent.intent.request_id ||
          fresh.website !== consent.intent.website ||
          fresh.fields !== consent.intent.fields ||
          fresh.mode !== consent.intent.mode ||
          fresh.expires_at_ms !== consent.intent.expires_at_ms
        ) {
          revoke();
          message = "The fill request changed. Ask Grok Bot for a new request.";
          break;
        }
      }
      context = frame;
      if (codeAuthorizedReceiver(frame.receiver, frame.connection, frame.accountRevision)) {
        let remembered = volatilePin;
        try {
          remembered = options.storage?.getItem(pinKey()) ?? remembered;
        } catch {
          /* The in-memory public pin remains authoritative. */
        }
        if (remembered && remembered !== frame.receiver!.fingerprint) throw new Error("REFUSED");
        volatilePin = frame.receiver!.fingerprint;
        try {
          options.storage?.setItem(pinKey(), volatilePin);
        } catch {
          /* Public identity remains available for this page lifetime. */
        }
      }
      page.hosted.hideLegacyRequests(frame.requests.map((request) => request.request_id));
      for (const request of frame.requests)
        if (!pendingStates.has(request.state)) {
          approved.delete(request.operation_id);
          details.delete(request.operation_id);
          selected.delete(request.operation_id);
        }
      reconcile();
    } catch {
      revoke();
      context = null;
      message = "Browser binding failed. Reconnect Bitwarden for a fresh six-digit code.";
      render();
    }
  });
  page.hosted.onConnection((value) => {
    online = value;
    sourceBlocked = false;
    if (!value) {
      revoke(false);
      context = null;
      message = "Reconnecting to your access page.";
    } else page.hosted.send({ kind: "context" });
    render();
  });
  page.onAccountReset(() => {
    revoke();
    context = null;
    volatilePin = "";
    sourceBlocked = false;
    if (online) page.hosted.send({ kind: "context" });
    render();
  });
  page.onState((state) => {
    roomState = state;
    if (state !== "active" && session) revoke();
    if (state === "revoked") {
      context = null;
      volatilePin = "";
    }
    reconcile();
  });
  const unsubscribe = vault.subscribe((status) => {
    if (status.phase !== "unlocked") {
      sourceBlocked = false;
      revoke();
      message = "Unlock Bitwarden to review requested fills.";
    }
    reconcile();
  });
  render();
  return {
    async copyFingerprint(): Promise<void> {
      if (!context?.receiver) return;
      try {
        await options.copy?.(context.receiver.fingerprint);
        message = options.copy
          ? "Browser fingerprint copied."
          : "Copy unavailable. Public connection details remain visible here.";
      } catch {
        message = "Copy unavailable. Public connection details remain visible here.";
      }
      render();
    },
    async allow(operationId: string, index: number | null): Promise<void> {
      if (!current() || !context || !session) return;
      const intent = context.requests.find((request) => request.operation_id === operationId);
      if (intent && now() >= intent.expires_at_ms) {
        details.set(operationId, outcome.expired!);
        render();
        return;
      }
      const matches = selected.get(operationId);
      const choice = index ?? (matches?.length === 1 ? 0 : null);
      if (
        !intent ||
        intent.state !== "pending" ||
        intent.expires_at_ms <= now() ||
        !matches ||
        choice === null ||
        !Number.isInteger(choice) ||
        !matches[choice] ||
        approved.has(operationId)
      )
        return;
      try {
        session.approve(intent.request_id, {
          website: intent.website,
          itemId: matches[choice]!.id,
          fields: intent.fields,
          expiresAt: intent.expires_at_ms,
          operationId: intent.operation_id,
        });
        approved.set(operationId, { intent: { ...intent }, source: session });
        if (!page.hosted.send({ kind: "fill.ready", operation_id: operationId }))
          throw new Error("REFUSED");
        details.set(
          operationId,
          "Approved locally. Ask Grok Bot to refresh the fields and continue.",
        );
        render();
      } catch {
        revoke();
        message = "This fill could not be approved. Unlock Bitwarden again to retry.";
        render();
      }
    },
    deny(operationId: string): void {
      if (
        !online ||
        !context?.requests.some(
          (request) =>
            request.operation_id === operationId &&
            pendingStates.has(request.state) &&
            now() < request.expires_at_ms,
        ) ||
        stopped
      )
        return;
      const consent = approved.get(operationId);
      consent?.source.cancel(consent.intent.request_id);
      approved.delete(operationId);
      if (!page.hosted.send({ kind: "fill.deny", operation_id: operationId }))
        message = "The denial could not be sent. Try again.";
      render();
    },
    stop(): void {
      if (stopped) return;
      revoke();
      stopped = true;
      unsubscribe();
      page.hosted.hideLegacyRequests([]);
    },
  };
}

/** Owner-only DOM. Local item IDs are never used as option values, attributes or wire data. */
export function wireHostedOwner(
  page: OwnerPage,
  vault: UnlockController,
  browser: Window = window,
) {
  const document = browser.document;
  const panel = document.getElementById("hosted-owner");
  const fingerprint = document.getElementById("receiver-fingerprint");
  const copy = document.getElementById("receiver-copy") as HTMLButtonElement | null;
  const status = document.getElementById("hosted-owner-status");
  const list = document.getElementById("hosted-fill-list");
  const pairing = document.getElementById("receiver-pairing") as HTMLDetailsElement | null;
  let wasPaired = false;
  const choices = new Map<string, string>();
  let requestedFocus: string | null = null;
  let previousRender = "";
  let storage: Storage | undefined;
  try {
    storage = browser.localStorage;
  } catch {
    /* Pairing remains available in live memory. */
  }
  const flow = createHostedOwner({
    page,
    vault,
    ...(storage ? { storage } : {}),
    copy: (text) =>
      page.hosted.copyFingerprint?.(text) ?? Promise.reject(new Error("CLIPBOARD_UNAVAILABLE")),
    setTimeout: (handler, ms) => browser.setTimeout(handler, ms),
    clearTimeout: (handle) => browser.clearTimeout(handle),
    view: {
      render(state) {
        const identity = JSON.stringify(state);
        if (identity === previousRender) return;
        previousRender = identity;
        if (panel) panel.hidden = !state.fingerprint && state.requests.length === 0;
        if (pairing && state.paired && !wasPaired) pairing.open = false;
        wasPaired = state.paired;
        if (fingerprint)
          fingerprint.textContent = state.fingerprint?.match(/.{1,8}/g)?.join(" ") ?? "";
        if (copy) copy.hidden = state.fingerprint === null;
        if (status) status.textContent = state.status;
        const rows = state.requests.map((request) => {
          const { intent } = request;
          const row = document.createElement("li");
          row.id = `hosted-request-${intent.request_id}`;
          row.tabIndex = -1;
          const heading = document.createElement("h3");
          heading.textContent = intent.website;
          row.appendChild(heading);
          const fields = document.createElement("p");
          fields.textContent = `Requested fields: ${roles(intent.fields)
            .map((role) => (role === "totp" ? "TOTP code" : role))
            .join(", ")}`;
          row.appendChild(fields);
          if (intent.reason) {
            const reason = document.createElement("p");
            reason.textContent = intent.reason;
            row.appendChild(reason);
          }
          const feedback = document.createElement("p");
          feedback.textContent = request.message;
          row.appendChild(feedback);
          if (request.names.length === 0) choices.delete(intent.operation_id);
          const chooser = document.createElement("select");
          if (request.names.length > 1) {
            const label = document.createElement("label");
            label.textContent = "Choose the login on this device";
            const blank = document.createElement("option");
            blank.value = "";
            blank.textContent = "Choose a login…";
            chooser.appendChild(blank);
            request.names.forEach((name, index) => {
              const option = document.createElement("option");
              option.value = String(index);
              option.textContent = name;
              chooser.appendChild(option);
            });
            chooser.value = choices.get(intent.operation_id) ?? "";
            chooser.addEventListener("change", () =>
              choices.set(intent.operation_id, chooser.value),
            );
            label.appendChild(chooser);
            row.appendChild(label);
          } else if (request.names[0]) {
            const name = document.createElement("p");
            name.textContent = `Login: ${request.names[0]}`;
            row.appendChild(name);
          }
          if (pendingStates.has(intent.state)) {
            const allow = document.createElement("button");
            allow.type = "button";
            allow.textContent = "Allow fill";
            allow.disabled =
              !request.canAllow || (request.names.length > 1 && chooser.value === "");
            chooser.addEventListener("change", () => {
              allow.disabled = !request.canAllow || chooser.value === "";
            });
            allow.addEventListener(
              "click",
              () =>
                void flow.allow(
                  intent.operation_id,
                  request.names.length === 1
                    ? 0
                    : chooser.value === ""
                      ? null
                      : Number(chooser.value),
                ),
            );
            const deny = document.createElement("button");
            deny.type = "button";
            deny.className = "secondary";
            deny.textContent = "Deny";
            deny.addEventListener("click", () => flow.deny(intent.operation_id));
            row.appendChild(allow);
            row.appendChild(deny);
          }
          return row;
        });
        const receipts = state.receipts.map((receipt) => {
          const row = document.createElement("li");
          const feedback = document.createElement("p");
          feedback.textContent = outcome[receipt.state] ?? "Fill finished.";
          feedback.setAttribute("role", receipt.state === "input_unknown" ? "alert" : "status");
          row.appendChild(feedback);
          return row;
        });
        list?.replaceChildren(...rows, ...receipts);
      },
    },
  });
  copy?.addEventListener("click", () => void flow.copyFingerprint());
  page.hosted.onRequestFocus((id) => {
    requestedFocus = id;
    page.hosted.send({ kind: "context" });
  });
  page.hosted.onMessage((frame) => {
    if (frame.kind !== "context" || requestedFocus === null) return;
    const id = requestedFocus;
    requestedFocus = null;
    const request = frame.requests.find((item) => item.request_id === id);
    const target =
      document.getElementById(`hosted-request-${id}`) ??
      document.getElementById("hosted-owner-heading");
    if (!request || !pendingStates.has(request.state)) {
      if (status) status.textContent = "This request was already handled or has expired.";
    }
    try {
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", behavior: "auto" });
    } catch {
      /* Metadata and decisions remain visible without optional scrolling. */
    }
  });
  return flow;
}
