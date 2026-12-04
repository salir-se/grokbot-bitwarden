/**
 * Pure view of the access page's approvals: the owner's chosen mode, the allowance that is
 * active right now with its countdown, the requests waiting for the owner's decision, and
 * the recent activity. A request is a decision record only — the view never shows or
 * implies that anyone signed in anywhere. No DOM, no sockets: the same module runs in
 * tests and in the bundled page script. The mode comes only from the policy the server
 * reported, never from a request.
 */

import { type ApprovalMode, approvalModeOf } from "@salir/gbb-common";

import { formatCountdown } from "./view-model.ts";

/** One request as the server's state message carries it, with exactly these fields. */
export interface PageRequest {
  readonly id: string;
  readonly website: string;
  readonly reason: string;
  readonly state: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** One entry of the "Needs your decision" list. */
export interface PendingRequestView {
  readonly id: string;
  readonly website: string;
  readonly reason: string;
  readonly countdown: string;
}

/** One entry of the activity list: website, outcome, time. */
export interface ActivityItemView {
  readonly website: string;
  readonly outcome: string;
  readonly time: string;
}

/** What the approvals panel shows for one server state. */
export interface ApprovalsView {
  readonly mode: ApprovalMode;
  readonly allowanceLine: string | null;
  readonly allowanceCountdown: string | null;
  readonly showStop: boolean;
  readonly pending: readonly PendingRequestView[];
  readonly activity: readonly ActivityItemView[];
}

const REQUEST_STATES: ReadonlySet<string> = new Set([
  "pending",
  "auto_approved",
  "approved",
  "denied",
  "expired",
]);

const OUTCOME_TEXT: Readonly<Record<string, string>> = {
  approved: "Approved by you",
  auto_approved: "Approved by an allowance",
  denied: "Denied",
  expired: "Expired",
};

const MAX_ACTIVITY = 20;

/** Only an exactly-shaped request with a known state is ever listed. */
function readRequest(value: unknown): PageRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 6) return null;
  if (typeof record.id !== "string" || !record.id.startsWith("r.")) return null;
  if (typeof record.website !== "string" || !record.website.startsWith("https://")) return null;
  if (typeof record.reason !== "string") return null;
  if (typeof record.state !== "string" || !REQUEST_STATES.has(record.state)) return null;
  if (typeof record.createdAt !== "number" || !Number.isFinite(record.createdAt)) return null;
  if (typeof record.expiresAt !== "number" || !Number.isFinite(record.expiresAt)) return null;
  return record as unknown as PageRequest;
}

/** The allowance the reported policy carries, read only as far as the countdown needs. */
function readAllowance(policy: unknown): { kind: string; expiresAtMs: number | null } | null {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) return null;
  const allowance = (policy as Record<string, unknown>).allowance;
  if (!allowance || typeof allowance !== "object" || Array.isArray(allowance)) return null;
  const record = allowance as Record<string, unknown>;
  if (record.kind === "until_disconnect" && record.expiresAtMs === null) {
    return { kind: "until_disconnect", expiresAtMs: null };
  }
  if (record.kind === "timed" && typeof record.expiresAtMs === "number") {
    return { kind: "timed", expiresAtMs: record.expiresAtMs };
  }
  return null;
}

/** The clock time of one request, for the activity list. */
export function formatRequestTime(createdAtMs: number): string {
  return new Date(createdAtMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function approvalsView(
  policy: unknown,
  requests: readonly unknown[],
  nowMs: number,
): ApprovalsView {
  // The mode is a property of the policy alone; a request can never change it.
  const mode = approvalModeOf(policy, nowMs);
  const allowance = readAllowance(policy);
  const active = mode !== "ask_every_time" && allowance !== null;

  // The server sends the newest request first. The activity list keeps that order; the
  // decision list shows arrival order, because that is the order the owner decides in.
  const waiting: PendingRequestView[] = [];
  const activity: ActivityItemView[] = [];
  for (const request of requests.map(readRequest).filter((r): r is PageRequest => r !== null)) {
    if (request.state === "pending" && nowMs < request.expiresAt) {
      waiting.push({
        id: request.id,
        website: request.website,
        reason: request.reason,
        countdown: formatCountdown(request.expiresAt - nowMs),
      });
      continue;
    }
    const outcome = OUTCOME_TEXT[request.state];
    if (outcome) {
      activity.push({
        website: request.website,
        outcome,
        time: formatRequestTime(request.createdAt),
      });
    }
  }
  waiting.reverse();

  return {
    mode,
    allowanceLine: !active
      ? null
      : mode === "allow_all_until_disconnect"
        ? "Allowing every login without asking until you disconnect"
        : `Allowing every login without asking — ${formatCountdown((allowance!.expiresAtMs ?? nowMs) - nowMs)} left`,
    allowanceCountdown:
      active && mode === "allow_all_timed"
        ? formatCountdown((allowance!.expiresAtMs ?? nowMs) - nowMs)
        : null,
    showStop: active,
    pending: waiting,
    activity: activity.slice(0, MAX_ACTIVITY),
  };
}
