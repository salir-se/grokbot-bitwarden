/**
 * Owner approval modes for the access page.
 *
 * The Vault Owner chooses one of three modes: ask every time (the default),
 * allow all for a while (exactly ten minutes, one hour, or one day), or
 * allow all until disconnect (no timer; it ends only when the owner turns
 * it off or disconnects). An allowance only skips the per-request owner
 * prompt. It never creates or extends access: every release still needs an
 * open, unlocked access page, which `decideBitwardenRelease` decides, and
 * an access refusal always wins over any allowance.
 *
 * The policy is plain JSON so the page can store and reload it. A reloaded
 * time-boxed allowance keeps its original absolute expiry; a reload never
 * extends it. Any wrong-shaped input — a corrupt stored policy, a
 * non-finite or fractional time, an unknown duration — fails closed to ask
 * every time. Times are safe-integer epoch milliseconds.
 *
 * This module is pure: no imports, no I/O, no DOM, no host-runtime APIs.
 * It runs in the browser page, the Cloudflare Worker, and tests.
 */

export const APPROVAL_MODES = [
  "ask_every_time",
  "allow_all_timed",
  "allow_all_until_disconnect",
] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

/** The exactly three owner-selected time-boxed durations, in milliseconds. */
export const ALLOWANCE_DURATIONS_MS = {
  "10_minutes": 600_000,
  "1_hour": 3_600_000,
  "1_day": 86_400_000,
} as const;
export type AllowanceDuration = keyof typeof ALLOWANCE_DURATIONS_MS;

export const ALLOWANCE_DURATION_NAMES: readonly AllowanceDuration[] = [
  "10_minutes",
  "1_hour",
  "1_day",
];

export type AllowanceKind = "timed" | "until_disconnect";

export interface ApprovalAllowance {
  readonly kind: AllowanceKind;
  readonly grantedAtMs: number;
  /** Absolute expiry in epoch ms; null only for the until-disconnect kind. */
  readonly expiresAtMs: number | null;
}

/** Plain JSON policy state: one revision and at most one allowance. */
export interface ApprovalPolicy {
  readonly revision: number;
  readonly allowance: ApprovalAllowance | null;
}

/** Ask every time; every owner change moves to a higher revision. */
export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = { revision: 0, allowance: null };

/**
 * Descriptive fields of a login request. They are accepted for call-site
 * convenience and are never read by the decision.
 */
export interface LoginRequestDescription {
  readonly website?: string;
  readonly reason?: string;
}

export interface ApprovalDecisionInput {
  readonly nowMs: number;
  /** Ignored by the decision; a request can never change the mode. */
  readonly request?: LoginRequestDescription;
}

export type ApprovalDecision =
  | {
      readonly promptOwner: true;
      readonly reason:
        "default_ask_every_time" | "allowance_expired" | "invalid_policy" | "invalid_time";
      readonly allowance: null;
    }
  | {
      readonly promptOwner: false;
      readonly reason: "allowance_active";
      readonly allowance: ApprovalAllowance;
    };

const ALLOWANCE_KINDS: ReadonlySet<string> = new Set(["timed", "until_disconnect"]);
const DURATION_VALUES: ReadonlySet<number> = new Set(Object.values(ALLOWANCE_DURATIONS_MS));
const POLICY_KEYS: readonly string[] = ["revision", "allowance"];
const ALLOWANCE_KEYS: readonly string[] = ["kind", "grantedAtMs", "expiresAtMs"];
const MAX_REVISION = Number.MAX_SAFE_INTEGER - 1;

function askEveryTime(): ApprovalPolicy {
  return { revision: 0, allowance: null };
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => key in value);
}

/** Returns null when the value is not an exactly-shaped allowance. */
function parseAllowance(value: unknown): ApprovalAllowance | null {
  if (value === null) return null;
  if (typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!hasExactKeys(raw, ALLOWANCE_KEYS)) return null;
  if (typeof raw.kind !== "string" || !ALLOWANCE_KINDS.has(raw.kind)) return null;
  if (!isSafeInteger(raw.grantedAtMs)) return null;
  if (raw.kind === "timed") {
    if (!isSafeInteger(raw.expiresAtMs)) return null;
    if (!DURATION_VALUES.has(raw.expiresAtMs - raw.grantedAtMs)) return null;
    return { kind: "timed", grantedAtMs: raw.grantedAtMs, expiresAtMs: raw.expiresAtMs };
  }
  if (raw.expiresAtMs !== null) return null;
  return { kind: "until_disconnect", grantedAtMs: raw.grantedAtMs, expiresAtMs: null };
}

/** Returns null when the value is not an exactly-shaped policy. */
function parsePolicy(value: unknown): ApprovalPolicy | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (!hasExactKeys(raw, POLICY_KEYS)) return null;
  if (!isSafeInteger(raw.revision) || raw.revision < 0 || raw.revision > MAX_REVISION) return null;
  const allowance = parseAllowance(raw.allowance);
  if (raw.allowance !== null && allowance === null) return null;
  return { revision: raw.revision, allowance };
}

function isExpired(allowance: ApprovalAllowance, nowMs: number): boolean {
  return (
    allowance.grantedAtMs > nowMs ||
    (allowance.expiresAtMs !== null && nowMs >= allowance.expiresAtMs)
  );
}

function dropExpired(policy: ApprovalPolicy, nowMs: number): ApprovalPolicy {
  if (policy.allowance !== null && isExpired(policy.allowance, nowMs)) {
    return { revision: policy.revision, allowance: null };
  }
  return policy;
}

function normalize(value: unknown, nowMs: number): ApprovalPolicy {
  return dropExpired(parsePolicy(value) ?? askEveryTime(), nowMs);
}

/**
 * Decides whether a request is auto-advanced by an active allowance or must
 * be shown to the owner. Corrupt policies, unusable clocks, and expired
 * allowances all fail closed to showing the owner.
 */
export function decideApproval(policy: unknown, input: ApprovalDecisionInput): ApprovalDecision {
  if (input === null || typeof input !== "object" || !isSafeInteger(input.nowMs)) {
    return { promptOwner: true, reason: "invalid_time", allowance: null };
  }
  const parsed = parsePolicy(policy);
  if (parsed === null) {
    return { promptOwner: true, reason: "invalid_policy", allowance: null };
  }
  const allowance = parsed.allowance;
  if (allowance === null) {
    return { promptOwner: true, reason: "default_ask_every_time", allowance: null };
  }
  if (isExpired(allowance, input.nowMs)) {
    return { promptOwner: true, reason: "allowance_expired", allowance: null };
  }
  return { promptOwner: false, reason: "allowance_active", allowance };
}

/** The owner-facing mode name for the page to render; failures read as ask every time. */
export function approvalModeOf(policy: unknown, nowMs: number): ApprovalMode {
  const decision = decideApproval(policy, { nowMs });
  if (decision.promptOwner) return "ask_every_time";
  return decision.allowance.kind === "timed" ? "allow_all_timed" : "allow_all_until_disconnect";
}

/**
 * Grants exactly one of the three owner-selected durations from now.
 * Wrong-shaped inputs fail closed to the ask-every-time default.
 */
export function grantTimedAllowance(
  policy: unknown,
  input: { nowMs: number; duration: AllowanceDuration },
): ApprovalPolicy {
  if (input === null || typeof input !== "object" || !isSafeInteger(input.nowMs)) {
    return askEveryTime();
  }
  const duration =
    typeof input.duration === "string"
      ? ALLOWANCE_DURATIONS_MS[input.duration as AllowanceDuration]
      : undefined;
  if (duration === undefined) return askEveryTime();
  const base = normalize(policy, input.nowMs);
  return {
    revision: base.revision + 1,
    allowance: { kind: "timed", grantedAtMs: input.nowMs, expiresAtMs: input.nowMs + duration },
  };
}

/** Grants until disconnect: no timer, ended only by the owner or a disconnect. */
export function grantUntilDisconnect(policy: unknown, nowMs: number): ApprovalPolicy {
  if (!isSafeInteger(nowMs)) return askEveryTime();
  const base = normalize(policy, nowMs);
  return {
    revision: base.revision + 1,
    allowance: { kind: "until_disconnect", grantedAtMs: nowMs, expiresAtMs: null },
  };
}

/** Stops the current allowance and returns to ask every time. */
export function stopAllowance(policy: unknown): ApprovalPolicy {
  const parsed = parsePolicy(policy);
  if (parsed === null) return askEveryTime();
  return { revision: parsed.revision + 1, allowance: null };
}

/** Ends every allowance on disconnect under a revision no stale copy can beat. */
export function endAllOnDisconnect(policy: unknown): ApprovalPolicy {
  const parsed = parsePolicy(policy);
  if (parsed === null) return askEveryTime();
  return { revision: parsed.revision + 1, allowance: null };
}

/**
 * Re-applies a previously stored policy after a reload. A valid time-boxed
 * allowance keeps its original absolute expiry; a reload never extends it.
 * An allowance already past its expiry is dropped.
 */
export function restoreApprovalPolicy(stored: unknown, nowMs: number): ApprovalPolicy {
  if (!isSafeInteger(nowMs)) return askEveryTime();
  return normalize(stored, nowMs);
}

function allowanceOrder(allowance: ApprovalAllowance | null): [number, number, number] {
  if (allowance === null) return [0, 0, 0];
  if (allowance.kind === "timed") {
    return [1, allowance.expiresAtMs ?? Number.MAX_SAFE_INTEGER, allowance.grantedAtMs];
  }
  return [2, 0, allowance.grantedAtMs];
}

/**
 * Merges two policy versions so open copies of the page converge. The
 * highest revision wins. Equal revisions converge deterministically: an
 * exact match returns as-is, and a conflict resolves to the more
 * restrictive state (no allowance, then the earlier expiry, then a timed
 * allowance over until disconnect, then the earlier grant time), so a
 * merge can never widen approval.
 */
export function mergeApprovalPolicies(a: unknown, b: unknown, nowMs: number): ApprovalPolicy {
  if (!isSafeInteger(nowMs)) return askEveryTime();
  const left = normalize(a, nowMs);
  const right = normalize(b, nowMs);
  if (left.revision !== right.revision) {
    return left.revision > right.revision ? left : right;
  }
  const leftOrder = allowanceOrder(left.allowance);
  const rightOrder = allowanceOrder(right.allowance);
  const winner =
    leftOrder[0] !== rightOrder[0]
      ? leftOrder[0] < rightOrder[0]
        ? left.allowance
        : right.allowance
      : leftOrder[1] !== rightOrder[1]
        ? leftOrder[1] < rightOrder[1]
          ? left.allowance
          : right.allowance
        : leftOrder[2] <= rightOrder[2]
          ? left.allowance
          : right.allowance;
  return { revision: left.revision, allowance: winner };
}
