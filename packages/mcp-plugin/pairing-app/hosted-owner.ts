import {
  APPLE_ACCOUNT,
  APPLE_SIGN_IN,
  appleUsernameTarget,
  codeAuthorizedReceiver,
  extensionReceiverFingerprint,
  type FieldRole,
  HOSTED_ACCOUNT_MS,
  HOSTED_MAX_ACCOUNTS,
  type HostedAccountsResult,
  type HostedFillAllowance,
  type HostedFillIntent,
  type HostedFillOutcome,
  type HostedOwnerCommand,
  type HostedOwnerContext,
  type HostedOwnerFrame,
  manualFillScope,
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
type UsernameReview = Extract<HostedOwnerFrame, { kind: "teach.review" }>;
export interface HostedOwnerViewState {
  readonly review?: UsernameReview;
  readonly receipts: readonly HostedFillOutcome[];
  readonly fillAllowance: boolean;
  readonly siteGrants: readonly {
    key: number;
    website: string;
    account: string;
    fields: FieldRole[];
  }[];
  readonly fingerprint: string | null;
  readonly locallyApproved: boolean;
  readonly paired: boolean;
  readonly status: string;
  readonly accounts: readonly { handle: string; website: string; name: string; label: string }[];
  readonly requests: readonly {
    readonly readOnly: boolean;
    readonly account: string | null;
    readonly selectedIndex: number | null;
    readonly intent: HostedFillIntent;
    readonly names: readonly string[];
    readonly siteFields: FieldRole[][];
    readonly canAllow: boolean;
    readonly message: string;
  }[];
}
interface OwnerOptions {
  readonly mobile?: boolean;
  readonly siteApprovals?: boolean;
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
const allowanceStatus =
  "Your fill allowance is active. Some requests still need your approval. Stop allowing ends automatic access.";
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
  needs_account: "Ask Grok Bot to choose an account and send a new request.",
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
  type SiteGrant = {
    key: number;
    website: string;
    itemId: string;
    account: string;
    fields: FieldRole[];
  };
  const siteGrants = new Set<SiteGrant>();
  let nextSiteKey = 0;
  type Consent = {
    site?: SiteGrant;
    intent: HostedFillIntent;
    source: OwnerDeliverySession;
    grant?: HostedFillAllowance;
    expiresAt: number;
  };
  type AccountGroup = {
    source: OwnerDeliverySession;
    revision: number;
    expiresAt: number;
    items: Array<{ handle: string; item: MatchedLogin; label: string }>;
  };
  const approved = new Map<string, Consent>();
  const accounts = new Map<string, AccountGroup>();
  const accountQueries = new Map<string, Promise<AccountGroup | null>>();
  const automatic = new Set<string>();
  const autoDecided = new Set<string>();
  const chosen = new Map<string, string>();
  let allowanceTimer: number | null = null;
  function allowance(): HostedFillAllowance | null {
    const grant = context?.fill_allowance;
    return grant && (grant.expires_at_ms === null || now() < grant.expires_at_ms) ? grant : null;
  }
  function grantCurrent(grant: HostedFillAllowance, authority = context?.fill_allowance): boolean {
    const active =
      authority && (authority.expires_at_ms === null || now() < authority.expires_at_ms)
        ? authority
        : null;
    return (
      !!active && active.revision === grant.revision && active.expires_at_ms === grant.expires_at_ms
    );
  }
  function cancelAllowanceConsents(authority = context?.fill_allowance): void {
    for (const [operation, consent] of approved)
      if (consent.grant && !grantCurrent(consent.grant, authority)) {
        consent.source.cancel(consent.intent.request_id);
        approved.delete(operation);
        autoDecided.add(operation);
        details.set(
          operation,
          "Automatic access stopped or expired. Ask Grok Bot for a new request.",
        );
      }
  }
  function scheduleAllowance(): void {
    if (allowanceTimer !== null) cancel(allowanceTimer);
    allowanceTimer = null;
    const deadline = context?.fill_allowance?.expires_at_ms;
    if (typeof deadline === "number" && deadline > now())
      allowanceTimer = later(() => {
        allowanceTimer = null;
        cancelAllowanceConsents();
        reconcile();
      }, deadline - now());
  }
  const localName = (item: MatchedLogin, index: number) =>
    `${item.name ?? `Login ${index + 1}`}${item.username ? ` (${item.username})` : ""}`;
  function groupCurrent(group: AccountGroup): boolean {
    return (
      current() &&
      group.source === session &&
      group.revision === page.accountRevision() &&
      now() < group.expiresAt
    );
  }
  function available(item: MatchedLogin): FieldRole[] {
    return (["username", "password", "totp"] as const).filter((role) =>
      role === "username"
        ? item.hasUsername === true
        : role === "password"
          ? item.hasPassword
          : item.hasTotp,
    );
  }
  async function discover(
    frame: Extract<HostedOwnerFrame, { kind: "accounts.query" }>,
  ): Promise<void> {
    const source = session,
      token = serial;
    const live = () =>
      current() &&
      session === source &&
      serial === token &&
      frame.source_generation === source?.generation &&
      now() < frame.expires_at_ms;
    if (!live()) {
      page.hosted.send({ kind: "accounts.result", id: frame.id, result: { state: "unavailable" } });
      return;
    }
    try {
      let group = accounts.get(frame.website);
      if (!group || !groupCurrent(group)) {
        let pending = accountQueries.get(frame.website);
        if (!pending) {
          pending = (async () => {
            const matches = await vault.findLogins(frame.website);
            if (!live() || !source) return null;
            const value: AccountGroup = {
              source,
              revision: page.accountRevision(),
              expiresAt: now() + HOSTED_ACCOUNT_MS,
              items: matches.slice(0, HOSTED_MAX_ACCOUNTS).map((item, index) => ({
                handle: crypto.randomUUID(),
                item,
                label: `Account ${index + 1}`,
              })),
            };
            if (accounts.size >= HOSTED_MAX_ACCOUNTS)
              accounts.delete(accounts.keys().next().value!);
            accounts.set(frame.website, value);
            return value;
          })();
          accountQueries.set(frame.website, pending);
          void pending
            .finally(() => {
              if (accountQueries.get(frame.website) === pending)
                accountQueries.delete(frame.website);
            })
            .catch(() => {});
        }
        group = (await pending) ?? undefined;
      }
      if (!live()) return;
      const result: HostedAccountsResult =
        group && groupCurrent(group)
          ? {
              state: "ready",
              count: group.items.length,
              accounts: group.items.map((entry) => ({
                account_handle: entry.handle,
                label: entry.label,
                fields_available: available(entry.item),
              })),
              expires_at_ms: group.expiresAt,
            }
          : { state: "unavailable" };
      page.hosted.send({ kind: "accounts.result", id: frame.id, result });
      render();
    } catch {
      if (live())
        page.hosted.send({
          kind: "accounts.result",
          id: frame.id,
          result: { state: "unavailable" },
        });
    }
  }
  function accountChoice(intent: HostedFillIntent): { index: number; expiresAt: number } | null {
    if (!intent.account_handle) return null;
    const group = accounts.get(intent.website);
    if (!group || !groupCurrent(group)) return null;
    const entry = group.items.find((item) => item.handle === intent.account_handle);
    if (!entry) return null;
    const index =
      selected.get(intent.operation_id)?.findIndex((item) => item.id === entry.item.id) ?? -1;
    return index >= 0 ? { index, expiresAt: group.expiresAt } : null;
  }
  function siteEligible(intent: HostedFillIntent) {
    return (
      options.siteApprovals &&
      !allowance() &&
      intent.allowance_revision === undefined &&
      !manualFillScope(intent.website, intent.fields) &&
      !(intent.website === APPLE_ACCOUNT && intent.fields === 1)
    );
  }
  function siteFor(website: string, itemId: string) {
    return [...siteGrants].find((site) => site.website === website && site.itemId === itemId);
  }
  function cancelSiteGrants(key?: number) {
    for (const site of siteGrants)
      if (key === undefined || site.key === key) siteGrants.delete(site);
    for (const [operation, consent] of approved) {
      if (!consent.site || siteGrants.has(consent.site)) continue;
      consent.source.cancel(consent.intent.request_id);
      approved.delete(operation);
      page.hosted.send({ kind: "fill.deny", operation_id: operation });
    }
  }

  function approve(
    intent: HostedFillIntent,
    index: number,
    grant?: HostedFillAllowance,
    site?: SiteGrant,
  ): void {
    const ownerScope = manualFillScope(intent.website, intent.fields);
    if (ownerScope && (grant || intent.allowance_revision !== undefined)) return;
    const item = selected.get(intent.operation_id)?.[index];
    const fixed = accountChoice(intent);
    if (
      site &&
      (!siteEligible(intent) ||
        grant ||
        intent.website !== site.website ||
        !item?.id ||
        item.id !== site.itemId ||
        !roles(intent.fields).every((role) => site.fields.includes(role)))
    )
      return;
    if (
      !current() ||
      !session ||
      !item ||
      (intent.account_handle !== undefined && (!fixed || fixed.index !== index)) ||
      approved.has(intent.operation_id) ||
      intent.state !== "pending" ||
      now() >= intent.expires_at_ms ||
      (grant &&
        (!grantCurrent(grant) ||
          (intent.allowance_revision !== undefined &&
            intent.allowance_revision !== grant.revision)))
    )
      return;
    try {
      const expiresAt = Math.min(
        intent.expires_at_ms,
        grant?.expires_at_ms ?? intent.expires_at_ms,
        fixed?.expiresAt ?? intent.expires_at_ms,
      );
      session.approve(intent.request_id, {
        website: intent.website,
        itemId: item.id,
        ...(ownerScope ? { ownerScope } : {}),
        fields: intent.fields,
        expiresAt,
        operationId: intent.operation_id,
      });
      if (site) {
        siteGrants.add(site);
        automatic.add(intent.operation_id);
        autoDecided.add(intent.operation_id);
      }
      approved.set(intent.operation_id, {
        ...(site ? { site } : {}),
        intent: { ...intent },
        source: session,
        expiresAt,
        ...(grant ? { grant: { ...grant } } : {}),
      });
      chosen.set(intent.operation_id, localName(item, index));
      if (grant) autoDecided.add(intent.operation_id);
      if (
        !page.hosted.send({
          kind: "fill.ready",
          operation_id: intent.operation_id,
          ...(grant ? { allowance_revision: grant.revision } : {}),
        })
      )
        throw new Error("REFUSED");
      details.set(
        intent.operation_id,
        site
          ? "Allowed for this account until disconnect."
          : grant
            ? "Allowed by your fill allowance. Grok Bot can continue with this account."
            : outcome.ready!,
      );
    } catch {
      revoke();
      message = "This fill could not be approved. Unlock Bitwarden again to retry.";
    }
  }
  function autoApprove(intent: HostedFillIntent): void {
    const grant = allowance(),
      matches = selected.get(intent.operation_id);
    if (
      (!grant && !siteGrants.size) ||
      manualFillScope(intent.website, intent.fields) ||
      !matches ||
      !current() ||
      intent.state !== "pending" ||
      approved.has(intent.operation_id) ||
      autoDecided.has(intent.operation_id) ||
      intent.expires_at_ms <= now()
    )
      return;
    const index = intent.account_handle
      ? accountChoice(intent)?.index
      : matches.length === 1
        ? 0
        : undefined;
    if (!grant) {
      if (index === undefined) return;
      const site = siteFor(intent.website, matches[index]!.id);
      if (site) approve(intent, index, undefined, site);
      return;
    }
    if (intent.allowance_revision === undefined) return;
    automatic.add(intent.operation_id);
    if (index === undefined || intent.allowance_revision !== grant.revision) {
      autoDecided.add(intent.operation_id);
      details.set(intent.operation_id, outcome.needs_account!);
      page.hosted.send({ kind: "fill.account_required", operation_id: intent.operation_id });
      return;
    }
    approve(intent, index, grant);
  }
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
  let review: UsernameReview | undefined;
  let reviewTimer: number | null = null;
  function clearReview() {
    if (reviewTimer !== null) cancel(reviewTimer);
    reviewTimer = null;
    review = undefined;
  }
  function reviewCurrent(frame: UsernameReview) {
    const time = now();
    return (
      current() &&
      !allowance() &&
      frame.source_generation === session?.generation &&
      frame.accountRevision === page.accountRevision() &&
      time < frame.expires_at_ms &&
      frame.expires_at_ms - time <= 30_000
    );
  }
  function revoke(notify = true): void {
    clearReview();
    serial++;
    if (ackTimer !== null) cancel(ackTimer);
    ackTimer = null;
    if (allowanceTimer !== null) cancel(allowanceTimer);
    allowanceTimer = null;
    siteGrants.clear();
    accounts.clear();
    accountQueries.clear();
    automatic.clear();
    autoDecided.clear();
    chosen.clear();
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
    if (review && !reviewCurrent(review)) clearReview();
    options.view.render({
      ...(review ? { review } : {}),
      receipts: context?.receipts ?? [],
      fillAllowance: allowance() !== null,
      siteGrants: [...siteGrants].map(({ key, website, account, fields }) => ({
        key,
        website,
        account,
        fields,
      })),
      accounts: [...accounts].flatMap(([website, group]) =>
        groupCurrent(group)
          ? group.items.map((entry, index) => ({
              handle: entry.handle,
              website,
              name: localName(entry.item, index),
              label: entry.label,
            }))
          : [],
      ),
      fingerprint: context?.receiver?.fingerprint ?? null,
      locallyApproved: pinned(),
      paired: paired(),
      status: message,
      requests: (context?.requests ?? []).map((intent) => {
        const fixed = accountChoice(intent);
        const items = selected.get(intent.operation_id) ?? [];
        return {
          intent,
          readOnly: automatic.has(intent.operation_id) || intent.allowance_revision !== undefined,
          account:
            chosen.get(intent.operation_id) ??
            (fixed ? localName(items[fixed.index]!, fixed.index) : null),
          selectedIndex: fixed?.index ?? null,
          siteFields: siteEligible(intent) ? items.map(available) : [],
          names: (intent.account_handle && !fixed ? [] : items).map((item, index, matches) => {
            const name = item.name ?? `Login ${index + 1}`;
            return matches.length > 1 && item.username ? `${name} (${item.username})` : name;
          }),
          canAllow:
            ready &&
            !automatic.has(intent.operation_id) &&
            intent.allowance_revision === undefined &&
            (!intent.account_handle || fixed !== null) &&
            intent.state === "pending" &&
            now() < intent.expires_at_ms &&
            (selected.get(intent.operation_id)?.length ?? 0) > 0 &&
            !approved.has(intent.operation_id),
          message:
            details.get(intent.operation_id) ??
            outcome[intent.state] ??
            (intent.account_handle && selected.has(intent.operation_id) && !fixed
              ? "This account is no longer available here. Ask Grok Bot to refresh the account list and send a new request."
              : null) ??
            (!ready
              ? roomState === "active" && vault.status.phase !== "unlocked"
                ? "Review this fill on the access page where Bitwarden is unlocked."
                : "Unlock Bitwarden and finish connecting Grok Bot to review this fill."
              : matching.has(intent.operation_id)
                ? "Finding matching logins on this device…"
                : automatic.has(intent.operation_id) || intent.allowance_revision !== undefined
                  ? "Automatic fill progress. No decision is needed here."
                  : "Choose a login, then allow this fill."),
        };
      }),
    });
  }
  function reconcile(): void {
    if (stopped) return;
    if (!online || roomState !== "active" || vault.status.phase !== "unlocked" || !paired()) {
      if (session) revoke();
      if (options.mobile && online && context && !context.receiver)
        message = "Waiting for the browser extension.";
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
      cancelAllowanceConsents();
      message = allowance()
        ? options.mobile
          ? "Some fills still need approval."
          : allowanceStatus
        : siteGrants.size
          ? "Other sites and accounts still need approval."
          : "Browser verified. Every fill needs your approval on this device.";
      for (const intent of context!.requests) {
        if (intent.allowance_revision !== undefined) automatic.add(intent.operation_id);
        if (selected.has(intent.operation_id)) autoApprove(intent);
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
            const fresh = context?.requests.find(
              (request) => request.operation_id === intent.operation_id,
            );
            if (!fresh || fresh.state !== "pending") {
              render();
              return;
            }
            // Matching is only about website and requested roles. A server-authorized
            // policy promotion may change its revision/deadline while this read runs.
            if (
              fresh.request_id !== intent.request_id ||
              fresh.website !== intent.website ||
              fresh.fields !== intent.fields ||
              fresh.mode !== intent.mode
            ) {
              reconcile();
              return;
            }
            selected.set(intent.operation_id, matches);
            if (matches.length === 0)
              details.set(
                intent.operation_id,
                "No matching login contains these fields. In Bitwarden, add this site under Website URLs and fill the requested fields; the item name alone does not count. Reconnect Bitwarden here after saving, then ask Grok Bot for a new request.",
              );
            autoApprove(fresh);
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
        (consent.site &&
          (!siteGrants.has(consent.site) || binding.target.origin !== consent.site.website)) ||
        (binding.target.origin !== intent.website &&
          !appleUsernameTarget(intent.website, binding.target, binding.fields)) ||
        now() >= consent.expiresAt ||
        (consent.grant && !grantCurrent(consent.grant))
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
        (consent.site && !siteGrants.has(consent.site)) ||
        now() >= binding.expires_at_ms ||
        now() >= consent.expiresAt ||
        (consent.grant && !grantCurrent(consent.grant))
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
    if (frame.kind === "teach.review") {
      if (review || !reviewCurrent(frame)) return;
      review = frame;
      reviewTimer = later(() => {
        if (review === frame) {
          clearReview();
          render();
        }
      }, frame.expires_at_ms - now());
      render();
      return;
    }
    if (frame.kind === "accounts.query") {
      void discover(frame);
      return;
    }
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
      if (frame.fill_allowance && siteGrants.size) cancelSiteGrants();
      cancelAllowanceConsents(frame.fill_allowance);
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
          fresh.expires_at_ms !== consent.intent.expires_at_ms ||
          fresh.account_handle !== consent.intent.account_handle ||
          fresh.allowance_revision !== consent.intent.allowance_revision
        ) {
          revoke();
          message = "The fill request changed. Ask Grok Bot for a new request.";
          break;
        }
      }
      context = frame;
      const liveOperations = new Set(
        [...frame.requests, ...(frame.receipts ?? [])].map((item) => item.operation_id),
      );
      for (const map of [selected, details, chosen])
        for (const id of map.keys())
          if (!liveOperations.has(id) && !approved.has(id)) map.delete(id);
      for (const set of [automatic, autoDecided, matching])
        for (const id of set) if (!liveOperations.has(id) && !approved.has(id)) set.delete(id);
      cancelAllowanceConsents();
      scheduleAllowance();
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
    decideUsername(id: string, approved: boolean, share = false) {
      if (!review || review.id !== id) return;
      const valid = reviewCurrent(review);
      clearReview();
      if (valid)
        page.hosted.send({
          kind: "teach.decision",
          id,
          approved,
          ...(approved && share ? { share: true as const } : {}),
        });
      render();
    },
    setAccountAlias(handle: string, raw: string): boolean {
      const label = raw.trim();
      if (!label || label.length > 64 || /[\u0000-\u001f\u007f]/.test(label)) return false;
      for (const group of accounts.values())
        if (groupCurrent(group)) {
          const entry = group.items.find((item) => item.handle === handle);
          if (entry) {
            if (
              [...accounts.values()].some((other) =>
                other.items.some(
                  (item) =>
                    item.item.username &&
                    item.item.username.trim().toLowerCase() === label.toLowerCase(),
                ),
              )
            )
              return false;
            entry.label = label;
            render();
            return true;
          }
        }
      return false;
    },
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
    revokeSite(key?: number) {
      cancelSiteGrants(key);
      reconcile();
    },
    async allow(operationId: string, index: number | null, remember = false): Promise<void> {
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
      if (automatic.has(operationId) || intent.allowance_revision !== undefined) return;
      const item = matches[choice]!;
      const site = remember
        ? (siteFor(intent.website, item.id) ?? {
            key: ++nextSiteKey,
            website: intent.website,
            itemId: item.id,
            account: localName(item, choice),
            fields: available(item),
          })
        : undefined;
      approve(intent, choice, undefined, site);
      if (site) reconcile();
      else render();
    },
    deny(operationId: string): void {
      if (
        !online ||
        automatic.has(operationId) ||
        !context?.requests.some(
          (request) =>
            request.operation_id === operationId &&
            request.allowance_revision === undefined &&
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
  const mobile = !!document.getElementById("mobile-mode");
  const sites = document.getElementById("site-grants");
  const siteList = document.getElementById("site-grant-list");
  const siteSummary = document.getElementById("site-summary");
  const fieldNames = (fields: FieldRole[]) =>
    fields.map((field) => (field === "totp" ? "verification code" : field)).join(", ");
  const status = document.getElementById("hosted-owner-status");
  const list = document.getElementById("hosted-fill-list");
  const pairing = document.getElementById("receiver-pairing") as HTMLDetailsElement | null;
  const heading = document.getElementById("hosted-owner-heading");
  const badge = panel?.querySelector(".request-badge strong");
  const step = panel?.querySelector(".request-heading .section-step");
  const consentNote = document.getElementById("hosted-fill-consent");
  const labels = document.getElementById("hosted-account-labels");
  const accountList = document.getElementById("hosted-account-list");
  const aliasStatus = document.getElementById("hosted-account-status");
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
    mobile,
    siteApprovals: !!sites,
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
        if (sites && siteList) {
          sites.hidden = !state.siteGrants.length;
          if (siteSummary) {
            siteSummary.hidden = sites.hidden;
            siteSummary.textContent =
              state.siteGrants.length === 1
                ? "1 account allowed"
                : state.siteGrants.length + " accounts allowed";
          }
          siteList.replaceChildren(
            ...state.siteGrants.map((site) => {
              const entry = document.createElement("div");
              entry.textContent =
                site.website + " · " + site.account + " · " + fieldNames(site.fields);
              const revoke = document.createElement("button");
              revoke.type = "button";
              revoke.textContent = "Revoke";
              revoke.addEventListener("click", () => flow.revokeSite(site.key));
              entry.appendChild(revoke);
              return entry;
            }),
          );
        }
        if (panel) panel.hidden = !state.fingerprint && state.requests.length === 0;
        if (pairing && state.paired && !wasPaired) pairing.open = false;
        wasPaired = state.paired;
        if (fingerprint)
          fingerprint.textContent = state.fingerprint?.match(/.{1,8}/g)?.join(" ") ?? "";
        if (copy) copy.hidden = state.fingerprint === null;
        if (status) status.textContent = state.status;
        const readonly =
          state.requests.length > 0
            ? state.requests.every((request) => request.readOnly)
            : state.fillAllowance;
        if (panel) panel.classList.toggle("readonly-fills", readonly);
        if (heading)
          heading.textContent = state.review
            ? "Is this the username field?"
            : readonly
              ? "Automatic fill activity"
              : "Allow this fill?";
        if (badge)
          badge.textContent =
            readonly && (mobile || state.siteGrants.length > 0)
              ? "Automatic fill"
              : readonly
                ? "Grok Bot is using your allowance"
                : "Grok Bot is asking";
        if (step)
          step.textContent = readonly
            ? "Read-only progress"
            : sites
              ? "Fill permission"
              : "One-time permission";
        if (consentNote)
          consentNote.textContent =
            sites && !state.fillAllowance
              ? "Site access ends when this page disconnects or locks. You can revoke it at any time. Some requests always need approval."
              : readonly
                ? "Your allowance permits automatic fills. Stop allowing in Access settings to end automatic access."
                : "With Ask every time, each credential fill needs your Allow fill on this device. A fill allowance can approve matching requests while this source stays unlocked.";
        if (labels) labels.hidden = state.accounts.length === 0;
        accountList?.replaceChildren(
          ...state.accounts.map((account) => {
            const box = document.createElement("div");
            const identity = document.createElement("p");
            identity.textContent = `${account.name} — ${account.website}`;
            const label = document.createElement("label");
            label.textContent = "Shared label (non-secret)";
            const input = document.createElement("input");
            input.type = "text";
            input.maxLength = 64;
            input.autocomplete = "off";
            input.value = account.label;
            label.appendChild(input);
            const save = document.createElement("button");
            save.type = "button";
            save.textContent = "Save label";
            save.addEventListener("click", () => {
              const saved = flow.setAccountAlias(account.handle, input.value);
              if (aliasStatus)
                aliasStatus.textContent = saved
                  ? "Label saved. Ask Grok Bot to refresh the account list."
                  : "Use a non-secret label up to 64 characters, not an account username.";
            });
            box.append(identity, label, save);
            return box;
          }),
        );
        const rows = state.requests.map((request) => {
          const { intent } = request;
          const row = document.createElement("li");
          row.id = `hosted-request-${intent.request_id}`;
          row.tabIndex = -1;
          if (request.readOnly) row.className = "automatic-fill";
          const heading = document.createElement("h3");
          heading.textContent = intent.website;
          row.appendChild(heading);
          if (intent.website === APPLE_ACCOUNT && intent.fields === 1) {
            const destination = document.createElement("p");
            destination.textContent =
              "Apple may receive the username in its sign-in panel at " +
              APPLE_SIGN_IN +
              ". Both sites must match your Bitwarden login.";
            row.appendChild(destination);
          }
          const requested = roles(intent.fields);
          if (mobile && request.readOnly) {
            for (const role of requested) {
              const field = document.createElement("div");
              field.className = "field-progress";
              field.textContent =
                role === "totp"
                  ? "Verification code"
                  : role === "username"
                    ? "Username"
                    : "Password";
              const result = document.createElement("strong");
              result.textContent = intent.fields_filled.includes(role)
                ? "Filled"
                : intent.state === "delivering"
                  ? "Waiting for browser"
                  : "Requested";
              field.append(result);
              row.append(field);
            }
          } else {
            const fields = document.createElement("p");
            const names = requested.map((role) =>
              role === "totp" ? (mobile ? "verification code" : "TOTP code") : role,
            );
            fields.textContent = mobile
              ? "Fill " + names.join(" and ") + "?"
              : "Requested fields: " + names.join(", ");
            row.appendChild(fields);
          }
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
          if (request.readOnly) {
            if (request.account) {
              const name = document.createElement("p");
              name.textContent = `Account: ${request.account}`;
              row.appendChild(name);
            }
          } else if (intent.account_handle && request.selectedIndex !== null && request.account) {
            const name = document.createElement("p");
            name.textContent = `Account: ${request.account}`;
            row.appendChild(name);
          } else if (request.names.length > 1) {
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
          if (!request.readOnly && pendingStates.has(intent.state)) {
            const allow = document.createElement("button");
            allow.type = "button";
            const ownerScope = manualFillScope(intent.website, intent.fields);
            if (ownerScope) {
              const warning = document.createElement("p");
              warning.textContent =
                ownerScope === "owner_clickup"
                  ? "ClickUp loads assets from a different host. Only allow this fill if you trust app.clickup.com. Site scripts can read the selected fields. Grok Bot will not submit. You must approve each time."
                  : "This site can use GET. Continuing can put your username or email in the URL, browser history and server logs. Site scripts can read it immediately. Grok Bot will only fill the username and will not submit. You must approve each time.";
              row.appendChild(warning);
            }
            allow.textContent =
              mobile && !ownerScope && requested.length === 1
                ? requested[0] === "totp"
                  ? "Fill code"
                  : "Fill " + requested[0]
                : ownerScope === "owner_clickup"
                  ? "Allow ClickUp once"
                  : ownerScope
                    ? "Allow username once"
                    : "Allow fill";
            allow.disabled =
              !request.canAllow ||
              (request.selectedIndex === null && request.names.length > 1 && chooser.value === "");
            chooser.addEventListener("change", () => {
              allow.disabled = !request.canAllow || chooser.value === "";
            });
            const choice = () =>
              request.selectedIndex ??
              (request.names.length === 1
                ? 0
                : chooser.value === ""
                  ? null
                  : Number(chooser.value));
            allow.addEventListener("click", () => void flow.allow(intent.operation_id, choice()));
            if (request.siteFields.length && request.canAllow) {
              const scope = document.createElement("p");
              const remember = document.createElement("button");
              remember.type = "button";
              remember.className = "allow-site";
              remember.textContent = "Allow until disconnect";
              const updateScope = () => {
                const index = choice();
                remember.disabled = index === null;
                scope.textContent =
                  index === null
                    ? "Choose an account first."
                    : "Allow this account on this site for " +
                      fieldNames(request.siteFields[index]!) +
                      ".";
              };
              updateScope();
              chooser.addEventListener("change", updateScope);
              remember.addEventListener("click", () => {
                if (remember.isConnected) void flow.allow(intent.operation_id, choice(), true);
              });
              allow.className = "secondary";
              allow.textContent = "Only this fill";
              row.append(scope, remember);
            }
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
        if (state.review) {
          const { id, website } = state.review;
          const row = document.createElement("li"),
            heading = document.createElement("h3"),
            note = document.createElement("p");
          heading.textContent = website;
          note.textContent =
            "Grok Bot suggests using the highlighted account ID as the username for one sign-in attempt on this page. Check the highlight in the browser. You’ll approve the fill separately.";
          row.append(heading, note);
          const sharing = document.createElement("label");
          const optIn = document.createElement("input");
          optIn.id = "share-username-pattern";
          optIn.type = "checkbox";
          optIn.autocomplete = "off";
          optIn.checked = false;
          sharing.append(
            optIn,
            document.createTextNode("Share this field pattern to improve recognition"),
          );
          const privacy = document.createElement("p");
          privacy.id = "share-pattern-note";
          privacy.textContent =
            "Optional. We keep field categories for up to 30 days. The example excludes the site, page text and values.";
          optIn.setAttribute("aria-describedby", privacy.id);
          row.append(sharing, privacy);
          for (const approved of [true, false]) {
            const button = document.createElement("button");
            button.type = "button";
            button.id = approved ? "review-username" : "decline-username";
            button.textContent = approved ? "Use as username once" : "Decline";
            if (!approved) button.className = "secondary";
            button.addEventListener("click", () =>
              flow.decideUsername(id, approved, optIn.checked),
            );
            row.append(button);
          }
          rows.unshift(row);
        }
        const receipts = state.receipts
          .filter(
            (receipt) =>
              !mobile || receipt.state !== "filled" || requestedFocus === receipt.request_id,
          )
          .map((receipt) => {
            const row = document.createElement("li");
            row.id = `hosted-request-${receipt.request_id}`;
            row.tabIndex = -1;
            row.className = "automatic-fill";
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
  document.getElementById("stop-sites")?.addEventListener("click", () => flow.revokeSite());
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
    const receipt = frame.receipts?.find((item) => item.request_id === id);
    if (receipt) {
      if (status) status.textContent = "Fill activity shown. No decision is needed.";
    } else if (!request || !pendingStates.has(request.state)) {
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
