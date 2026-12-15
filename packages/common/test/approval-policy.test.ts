import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { decideBitwardenRelease, type SourcePresence } from "../src/access-unlock.ts";
import {
  ALLOWANCE_DURATION_NAMES,
  ALLOWANCE_DURATIONS_MS,
  type ApprovalAllowance,
  type ApprovalDecision,
  type ApprovalMode,
  approvalModeOf,
  type ApprovalPolicy,
  decideApproval,
  DEFAULT_APPROVAL_POLICY,
  endAllOnDisconnect,
  grantTimedAllowance,
  grantUntilDisconnect,
  mergeApprovalPolicies,
  restoreApprovalPolicy,
  stopAllowance,
} from "../src/approval-policy.ts";
import { decideApproval as decideFromBrowser } from "../src/browser.ts";
import { decideApproval as decideFromIndex } from "../src/index.ts";

const NOW = 1_700_000_000_000;
const MINUTES_10 = 10 * 60 * 1000;
const HOUR_1 = 60 * 60 * 1000;
const DAY_1 = 24 * HOUR_1;

function timedAllowance(
  expiresAtMs: number,
  grantedAtMs: number = expiresAtMs - HOUR_1,
): ApprovalAllowance {
  return { kind: "timed", grantedAtMs, expiresAtMs };
}

function standingAllowance(grantedAtMs: number = NOW): ApprovalAllowance {
  return { kind: "until_disconnect", grantedAtMs, expiresAtMs: null };
}

function policyOf(allowance: ApprovalAllowance | null, revision: number = 1): ApprovalPolicy {
  return { revision, allowance };
}

function webpage(overrides: Partial<SourcePresence> = {}): SourcePresence {
  return {
    mode: "webpage",
    generation: 1,
    authoritative: true,
    explicitlySelected: false,
    closed: false,
    locked: false,
    unlockWithdrawn: false,
    lastProofAtMs: NOW,
    fenced: false,
    ...overrides,
  };
}

function accessInput(overrides: Partial<Parameters<typeof decideBitwardenRelease>[0]> = {}) {
  return {
    nowMs: NOW,
    retained: {
      connectionId: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      sourceMode: "webpage",
      sourceGeneration: 1,
      submitted: false,
    },
    mcpTokenPresent: false,
    reconnected: false,
    sources: [webpage()],
    unlockProof: { kind: "live_source", current: true },
    ...overrides,
  } as Parameters<typeof decideBitwardenRelease>[0];
}

describe("approval modes and allowances", () => {
  test("the owner starts with prompts enabled and can choose only three time limits", () => {
    // Given: the owner has never changed the approval mode.
    // When: the access page shows the current mode and available durations.
    const mode = approvalModeOf(DEFAULT_APPROVAL_POLICY, NOW);

    // Then: requests need individual approval by default.
    expect(mode).toBe("ask_every_time");
    expect(DEFAULT_APPROVAL_POLICY).toEqual({ revision: 0, allowance: null });

    // And: no extra option grants a longer allowance than the owner can see.
    expect(ALLOWANCE_DURATION_NAMES).toEqual(["10_minutes", "1_hour", "1_day"]);
    expect(Object.keys(ALLOWANCE_DURATIONS_MS).sort()).toEqual(
      [...ALLOWANCE_DURATION_NAMES].sort(),
    );
  });

  test("asks the owner every time while no allowance is active", () => {
    // Given: the default policy and a policy where the owner stopped an allowance
    const stopped = stopAllowance(policyOf(timedAllowance(NOW + HOUR_1, NOW)));

    // When: a login request is decided under each policy
    const decision = decideApproval(DEFAULT_APPROVAL_POLICY, { nowMs: NOW });
    const afterStop = decideApproval(stopped, { nowMs: NOW });

    // Then: every request is shown to the owner
    expect(decision).toEqual({
      promptOwner: true,
      reason: "default_ask_every_time",
      allowance: null,
    });
    expect(afterStop).toEqual({
      promptOwner: true,
      reason: "default_ask_every_time",
      allowance: null,
    });
  });

  test("auto-approves while a time-boxed or until-disconnect allowance is active", () => {
    // Given: one policy with a live timed allowance and one with until disconnect
    const timed = policyOf(timedAllowance(NOW + HOUR_1, NOW));
    const standing = policyOf(standingAllowance());

    // When: requests are decided before any expiry
    const timedDecision = decideApproval(timed, { nowMs: NOW + 1 });
    const standingDecision = decideApproval(standing, { nowMs: NOW + DAY_1 });

    // Then: the owner prompt is skipped and the applied allowance is returned
    expect(timedDecision).toEqual({
      promptOwner: false,
      reason: "allowance_active",
      allowance: timedAllowance(NOW + HOUR_1, NOW),
    });
    expect(standingDecision).toEqual({
      promptOwner: false,
      reason: "allowance_active",
      allowance: standingAllowance(),
    });
  });

  test("expires a time-boxed allowance exactly at its absolute expiry", () => {
    // Given: a one-hour allowance granted at NOW
    const stored = policyOf(timedAllowance(NOW + HOUR_1, NOW));

    // When: requests arrive one millisecond before, exactly at, and after the expiry
    const before = decideApproval(stored, { nowMs: NOW + HOUR_1 - 1 });
    const exactly = decideApproval(stored, { nowMs: NOW + HOUR_1 });
    const after = decideApproval(stored, { nowMs: NOW + HOUR_1 + 1 });

    // Then: the allowance still applies before expiry and never at or after it
    expect(before.promptOwner).toBe(false);
    expect(exactly).toEqual({ promptOwner: true, reason: "allowance_expired", allowance: null });
    expect(after).toEqual({ promptOwner: true, reason: "allowance_expired", allowance: null });
  });

  test("fails closed to ask every time on a corrupt stored policy", () => {
    // Given: stored values of the wrong shape, including a tampered non-constant duration
    const corruptPolicies = [
      null,
      undefined,
      "ask every time",
      42,
      [],
      {},
      { revision: 1 },
      { allowance: null },
      { revision: -1, allowance: null },
      { revision: 1.5, allowance: null },
      { revision: Number.MAX_SAFE_INTEGER, allowance: null },
      { revision: 1, allowance: null, extra: true },
      { revision: 1, allowance: {} },
      { revision: 1, allowance: { kind: "timed" } },
      { revision: 1, allowance: { kind: "weekly", grantedAtMs: NOW, expiresAtMs: NOW + 1 } },
      { revision: 1, allowance: { kind: "timed", grantedAtMs: NOW } },
      { revision: 1, allowance: { kind: "timed", grantedAtMs: NOW, expiresAtMs: NOW + 60_000 } },
      {
        revision: 1,
        allowance: { kind: "timed", grantedAtMs: NOW, expiresAtMs: NOW + HOUR_1 + 1 },
      },
      {
        revision: 1,
        allowance: {
          kind: "timed",
          grantedAtMs: Number.MAX_SAFE_INTEGER,
          expiresAtMs: Number.MAX_SAFE_INTEGER + MINUTES_10,
        },
      },
      { revision: 1, allowance: { kind: "timed", grantedAtMs: Number.NaN, expiresAtMs: NOW } },
      { revision: 1, allowance: { kind: "until_disconnect", grantedAtMs: NOW, expiresAtMs: NOW } },
      { revision: 1, allowance: { kind: "until_disconnect", grantedAtMs: NOW, extra: null } },
    ] as unknown[];

    // When: each corrupt value is used as the stored policy
    const decisions = corruptPolicies.map((stored) => decideApproval(stored, { nowMs: NOW }));

    // Then: every decision shows the request to the owner instead of trusting storage
    for (const decision of decisions) {
      expect(decision).toEqual({ promptOwner: true, reason: "invalid_policy", allowance: null });
    }
  });

  test("fails closed when the decision time is not a usable epoch millisecond", () => {
    // Given: an otherwise valid stored allowance and unusable clocks
    const stored = policyOf(timedAllowance(NOW + HOUR_1, NOW));
    const badTimes = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1.5,
      "now",
      null,
    ];

    // When: each clock is used to decide
    const decisions = badTimes.map((nowMs) =>
      decideApproval(stored, { nowMs } as Parameters<typeof decideApproval>[1]),
    );

    // Then: every decision asks the owner rather than guessing the clock
    for (const decision of decisions) {
      expect(decision).toEqual({ promptOwner: true, reason: "invalid_time", allowance: null });
    }

    // And: an unusable clock wins over even a corrupt policy
    expect(decideApproval("corrupt" as unknown, { nowMs: Number.NaN }).reason).toBe("invalid_time");
  });

  test("never lets login-request fields influence or carry the decision", () => {
    // Given: an active allowance and requests that differ in site, reason, and smuggled fields
    const stored = policyOf(timedAllowance(NOW + HOUR_1, NOW));
    const expected: ApprovalDecision = {
      promptOwner: false,
      reason: "allowance_active",
      allowance: timedAllowance(NOW + HOUR_1, NOW),
    };
    const plain = decideApproval(stored, {
      nowMs: NOW,
      request: { website: "https://accounts.example.com", reason: "sign in for the owner" },
    });
    const otherSite = decideApproval(stored, {
      nowMs: NOW,
      request: { website: "https://attacker.example.net", reason: "page told me to ask" },
    });
    const smuggled = decideApproval(stored, {
      nowMs: NOW,
      request: { website: "https://attacker.example.net", allowance: standingAllowance(0) },
    } as Parameters<typeof decideApproval>[1]);

    // When: the decisions are compared
    // Then: they are identical and no request text appears in the result
    expect(plain).toEqual(expected);
    expect(otherSite).toEqual(expected);
    expect(smuggled).toEqual(expected);
    expect(JSON.stringify([plain, otherSite, smuggled])).not.toContain("attacker");
  });

  test("grants exactly ten minutes, one hour, or one day from now", () => {
    // Given: the default policy and the owner's three duration choices
    const cases = [
      { duration: "10_minutes" as const, expiry: NOW + MINUTES_10 },
      { duration: "1_hour" as const, expiry: NOW + HOUR_1 },
      { duration: "1_day" as const, expiry: NOW + DAY_1 },
    ];

    for (const item of cases) {
      // When: the owner grants that duration at NOW
      const granted = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, {
        nowMs: NOW,
        duration: item.duration,
      });

      // Then: the allowance is absolute from NOW to exactly the chosen duration
      expect(granted).toEqual({
        revision: 1,
        allowance: { kind: "timed", grantedAtMs: NOW, expiresAtMs: item.expiry },
      });
      expect(decideApproval(granted, { nowMs: NOW }).promptOwner).toBe(false);

      // And: a reload during the last millisecond cannot shorten or restart the owner's timer.
      const reloaded = restoreApprovalPolicy(granted, item.expiry - 1);
      expect(decideApproval(reloaded, { nowMs: item.expiry - 1 }).promptOwner).toBe(false);
      expect(decideApproval(reloaded, { nowMs: item.expiry })).toEqual({
        promptOwner: true,
        reason: "allowance_expired",
        allowance: null,
      });
    }
  });

  test("keeps at most one allowance and counts every owner change in the revision", () => {
    // Given: an active one-hour allowance at revision 1
    const first = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, { nowMs: NOW, duration: "1_hour" });

    // When: the owner grants ten minutes while the first is still active
    const second = grantTimedAllowance(first, { nowMs: NOW + 1000, duration: "10_minutes" });

    // Then: the new grant replaces the old one under a higher revision
    expect(second).toEqual({
      revision: 2,
      allowance: { kind: "timed", grantedAtMs: NOW + 1000, expiresAtMs: NOW + 1000 + MINUTES_10 },
    });
    expect(decideApproval(second, { nowMs: NOW + 1000 + MINUTES_10 }).allowance).toBeNull();
  });

  test("starts a fresh grant from the default policy when stored state is corrupt", () => {
    // Given: a corrupt stored policy
    // When: the owner grants a fresh allowance
    const granted = grantTimedAllowance("corrupt" as unknown, { nowMs: NOW, duration: "1_hour" });

    // Then: the grant succeeds from the default revision instead of trusting the corrupt state
    expect(granted).toEqual({ revision: 1, allowance: timedAllowance(NOW + HOUR_1, NOW) });
  });

  test("fails closed when a grant input has an unknown duration or unusable time", () => {
    // Given: an active allowance and wrong-shaped grant inputs
    const active = policyOf(timedAllowance(NOW + HOUR_1, NOW));
    const badInputs = [
      { nowMs: NOW, duration: "1_week" },
      { nowMs: NOW, duration: 60_000 },
      { nowMs: Number.NaN, duration: "1_hour" },
      { nowMs: 1.5, duration: "1_hour" },
      { duration: "1_hour" },
    ] as unknown as Array<Parameters<typeof grantTimedAllowance>[1]>;

    // When: each grant is attempted
    const results = badInputs.map((input) => grantTimedAllowance(active, input));

    // Then: every wrong input yields the ask-every-time default and drops the allowance
    for (const result of results) {
      expect(result).toEqual({ revision: 0, allowance: null });
    }

    // And: the highest safe revision grants once, then the edge fails closed and restarts
    const edge = grantTimedAllowance(policyOf(null, Number.MAX_SAFE_INTEGER - 1), {
      nowMs: NOW,
      duration: "1_hour",
    });
    expect(edge.revision).toBe(Number.MAX_SAFE_INTEGER);
    const restarted = grantTimedAllowance(edge, { nowMs: NOW, duration: "1_hour" });
    expect(restarted).toEqual({ revision: 1, allowance: timedAllowance(NOW + HOUR_1, NOW) });
  });

  test("grants until disconnect with no expiry and fails closed on a bad clock", () => {
    // Given: the default policy
    // When: the owner grants until disconnect at NOW
    const granted = grantUntilDisconnect(DEFAULT_APPROVAL_POLICY, NOW);

    // Then: the allowance has no expiry and still applies far in the future
    expect(granted).toEqual({ revision: 1, allowance: standingAllowance() });
    expect(decideApproval(granted, { nowMs: NOW + DAY_1 * 400 }).promptOwner).toBe(false);

    // And: an unusable clock fails closed to ask every time
    expect(grantUntilDisconnect(DEFAULT_APPROVAL_POLICY, Number.NaN)).toEqual({
      revision: 0,
      allowance: null,
    });
  });

  test("returns to ask every time when the owner stops the current allowance", () => {
    // Given: an active until-disconnect allowance
    const active = grantUntilDisconnect(DEFAULT_APPROVAL_POLICY, NOW);

    // When: the owner stops it
    const stopped = stopAllowance(active);

    // Then: no allowance remains and the revision records the owner action
    expect(stopped).toEqual({ revision: 2, allowance: null });
    expect(decideApproval(stopped, { nowMs: NOW })).toEqual({
      promptOwner: true,
      reason: "default_ask_every_time",
      allowance: null,
    });

    // And: stopping a policy without an allowance is still a valid higher revision,
    // and corrupt stored state fails closed to the default
    expect(stopAllowance(DEFAULT_APPROVAL_POLICY)).toEqual({ revision: 1, allowance: null });
    expect(stopAllowance("corrupt" as unknown)).toEqual({ revision: 0, allowance: null });
  });

  test("ends everything on disconnect", () => {
    // Given: an active timed allowance
    const active = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, { nowMs: NOW, duration: "1_day" });

    // When: the owner disconnects
    const ended = endAllOnDisconnect(active);

    // Then: no allowance remains under a higher revision
    expect(ended).toEqual({ revision: 2, allowance: null });

    // And: corrupt stored state fails closed to the default
    expect(endAllOnDisconnect(undefined as unknown)).toEqual({ revision: 0, allowance: null });
  });

  test("restores a reload from stored state with the original absolute expiry", () => {
    // Given: a one-hour allowance granted at NOW and a reload half an hour later
    const granted = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, {
      nowMs: NOW,
      duration: "1_hour",
    });
    const stored = JSON.parse(JSON.stringify(granted)) as unknown;

    // When: the stored policy is restored at NOW plus thirty minutes
    const restored = restoreApprovalPolicy(stored, NOW + MINUTES_10 * 3);

    // Then: the original expiry survives unchanged and a reload never extends it
    expect(restored).toEqual({ revision: 1, allowance: timedAllowance(NOW + HOUR_1, NOW) });
    expect(decideApproval(restored, { nowMs: NOW + HOUR_1 - 1 }).promptOwner).toBe(false);
    expect(decideApproval(restored, { nowMs: NOW + HOUR_1 }).promptOwner).toBe(true);
  });

  test("drops an allowance that expired before the reload and keeps the revision", () => {
    // Given: a stored allowance whose absolute expiry has passed
    const stale = policyOf(timedAllowance(NOW, NOW - HOUR_1), 5);

    // When: it is restored one millisecond after expiry
    const restored = restoreApprovalPolicy(stale, NOW + 1);

    // Then: the expired allowance is gone but the revision is preserved
    expect(restored).toEqual({ revision: 5, allowance: null });

    // And: exactly at expiry the allowance is gone too, and one millisecond before it stays
    expect(restoreApprovalPolicy(stale, NOW)).toEqual({ revision: 5, allowance: null });
    expect(restoreApprovalPolicy(stale, NOW - 1)).toEqual(stale);
  });

  test("restores an until-disconnect allowance regardless of elapsed time", () => {
    // Given: a stored until-disconnect allowance
    const stored = policyOf(standingAllowance(), 3);

    // When: it is restored after a very long time
    const restored = restoreApprovalPolicy(stored, NOW + DAY_1 * 400);

    // Then: only the owner turning it off or disconnecting can end it, not the clock
    expect(restored).toEqual(stored);
  });

  test("fails closed on corrupt storage or an unusable reload clock", () => {
    // Given: a corrupt stored policy and a valid one with an unusable clock
    const valid = policyOf(timedAllowance(NOW + HOUR_1, NOW));

    // When: each is restored
    const corruptStored = restoreApprovalPolicy("corrupt" as unknown, NOW);
    const corruptClock = restoreApprovalPolicy(valid, Number.NaN);

    // Then: both return the ask-every-time default
    expect(corruptStored).toEqual({ revision: 0, allowance: null });
    expect(corruptClock).toEqual({ revision: 0, allowance: null });
  });

  test("converges open page copies by letting the highest revision win", () => {
    // Given: two copies where one granted and one stopped at different revisions
    const granted = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, {
      nowMs: NOW,
      duration: "1_hour",
    });
    const stopped = stopAllowance(granted);

    // When: the copies merge in both argument orders
    const aThenB = mergeApprovalPolicies(granted, stopped, NOW);
    const bThenA = mergeApprovalPolicies(stopped, granted, NOW);

    // Then: the higher revision wins in both directions
    expect(aThenB).toEqual(stopped);
    expect(bThenA).toEqual(stopped);

    // And: a stale allowance copy loses to a newer disconnected state
    const disconnected = endAllOnDisconnect(granted);
    expect(mergeApprovalPolicies(granted, disconnected, NOW)).toEqual(disconnected);
    expect(mergeApprovalPolicies(disconnected, granted, NOW)).toEqual(disconnected);
  });

  test("merges equal revisions with identical state deterministically", () => {
    // Given: two copies holding the same allowance at the same revision
    const a = policyOf(timedAllowance(NOW + HOUR_1, NOW), 4);
    const b = policyOf(timedAllowance(NOW + HOUR_1, NOW), 4);

    // When: they merge in both orders
    const aThenB = mergeApprovalPolicies(a, b, NOW);
    const bThenA = mergeApprovalPolicies(b, a, NOW);

    // Then: both orders converge to the same policy
    expect(aThenB).toEqual(a);
    expect(bThenA).toEqual(a);
  });

  test("resolves equal-revision conflicts toward the more restrictive state", () => {
    // Given: conflicting allowances at the same revision
    const none = policyOf(null, 4);
    const earlyTimed = policyOf(timedAllowance(NOW + MINUTES_10, NOW), 4);
    const lateTimed = policyOf(timedAllowance(NOW + HOUR_1, NOW), 4);
    const earlyStanding = policyOf(standingAllowance(NOW - 5), 4);
    const lateStanding = policyOf(standingAllowance(NOW), 4);
    const conflicts = [
      [earlyTimed, none],
      [lateTimed, earlyTimed],
      [earlyStanding, lateTimed],
      [lateStanding, earlyStanding],
    ] as const;

    // When: each conflict merges in both argument orders
    // Then: the more restrictive state wins and the result is order-independent
    for (const [a, b] of conflicts) {
      expect(mergeApprovalPolicies(a, b, NOW)).toEqual(mergeApprovalPolicies(b, a, NOW));
    }
    expect(mergeApprovalPolicies(earlyTimed, none, NOW).allowance).toBeNull();
    expect(mergeApprovalPolicies(lateTimed, earlyTimed, NOW).allowance).toEqual(
      timedAllowance(NOW + MINUTES_10, NOW),
    );
    expect(mergeApprovalPolicies(earlyStanding, lateTimed, NOW).allowance).toEqual(
      timedAllowance(NOW + HOUR_1, NOW),
    );
    expect(mergeApprovalPolicies(lateStanding, earlyStanding, NOW).allowance).toEqual(
      standingAllowance(NOW - 5),
    );
  });

  test("rejects future-dated allowances whose grantedAtMs is ahead of nowMs", () => {
    // Given: timed and until-disconnect policies with grantedAtMs in the future
    const futureTimed = policyOf(timedAllowance(NOW + 5_000 + HOUR_1, NOW + 5_000), 2);
    const futureStanding = policyOf(standingAllowance(NOW + 5_000), 2);

    // When: approval is decided, restored, or merged at NOW
    const timedDecision = decideApproval(futureTimed, { nowMs: NOW });
    const standingDecision = decideApproval(futureStanding, { nowMs: NOW });

    // Then: both fail closed to prompting the owner and are dropped on restore and merge
    expect(timedDecision).toEqual({
      promptOwner: true,
      reason: "allowance_expired",
      allowance: null,
    });
    expect(standingDecision).toEqual({
      promptOwner: true,
      reason: "allowance_expired",
      allowance: null,
    });
    expect(restoreApprovalPolicy(futureTimed, NOW)).toEqual({ revision: 2, allowance: null });
    expect(restoreApprovalPolicy(futureStanding, NOW)).toEqual({ revision: 2, allowance: null });
    expect(mergeApprovalPolicies(DEFAULT_APPROVAL_POLICY, futureTimed, NOW)).toEqual({
      revision: 2,
      allowance: null,
    });
  });

  test("drops expired allowances before comparing equal revisions", () => {
    // Given: one copy with an expired allowance and one clean copy at the same revision
    const expired = policyOf(timedAllowance(NOW, NOW - HOUR_1), 4);
    const clean = policyOf(null, 4);

    // When: they merge after the expiry
    // Then: both converge to ask every time
    expect(mergeApprovalPolicies(expired, clean, NOW)).toEqual({ revision: 4, allowance: null });

    // And: a divergent active copy at the same revision cannot widen approval
    // past the more restrictive expired state
    const divergent = policyOf(timedAllowance(NOW + HOUR_1, NOW), 4);
    expect(mergeApprovalPolicies(expired, divergent, NOW)).toEqual({
      revision: 4,
      allowance: null,
    });
    expect(mergeApprovalPolicies(divergent, expired, NOW)).toEqual({
      revision: 4,
      allowance: null,
    });
  });

  test("treats corrupt copies as the default and never mutates its inputs", () => {
    // Given: a corrupt copy, a valid copy, and a frozen snapshot of the valid copy
    const valid = policyOf(timedAllowance(NOW + HOUR_1, NOW), 7);
    const snapshot = JSON.stringify(valid);

    // When: corrupt values merge with the valid copy, two corrupt values merge,
    // and the clock is unusable
    const withValid = mergeApprovalPolicies("corrupt" as unknown, valid, NOW);
    const corruptPair = mergeApprovalPolicies(null, undefined, NOW);
    const badClock = mergeApprovalPolicies(valid, valid, Number.NaN);

    // Then: the valid copy survives, corrupt copies converge on the default,
    // and the unusable clock fails closed
    expect(withValid).toEqual(valid);
    expect(corruptPair).toEqual({ revision: 0, allowance: null });
    expect(badClock).toEqual({ revision: 0, allowance: null });
    expect(JSON.stringify(valid)).toBe(snapshot);
  });

  test("names the owner-facing mode for the page to render", () => {
    // Given: the default, active timed, expired, until-disconnect, and corrupt states
    const states: Array<{ policy: unknown; nowMs: number; expected: ApprovalMode }> = [
      { policy: DEFAULT_APPROVAL_POLICY as unknown, nowMs: NOW, expected: "ask_every_time" },
      {
        policy: policyOf(timedAllowance(NOW + HOUR_1, NOW)) as unknown,
        nowMs: NOW,
        expected: "allow_all_timed",
      },
      {
        policy: policyOf(timedAllowance(NOW, NOW - HOUR_1)) as unknown,
        nowMs: NOW,
        expected: "ask_every_time",
      },
      {
        policy: policyOf(standingAllowance()) as unknown,
        nowMs: NOW + DAY_1 * 400,
        expected: "allow_all_until_disconnect",
      },
      { policy: "corrupt" as unknown, nowMs: NOW, expected: "ask_every_time" },
      { policy: DEFAULT_APPROVAL_POLICY as unknown, nowMs: Number.NaN, expected: "ask_every_time" },
    ];

    // When: each state is read as a mode
    // Then: corrupt and expired states fall back to ask every time
    for (const state of states) {
      expect(approvalModeOf(state.policy, state.nowMs)).toBe(state.expected);
    }
  });

  test("composes with the access boundary so a refusal always wins over an allowance", () => {
    // Given: an active one-day allowance and the owner webpage as a live source
    const allowance = grantTimedAllowance(DEFAULT_APPROVAL_POLICY, {
      nowMs: NOW,
      duration: "1_day",
    });

    // When: access allows and the allowance is active
    const approval = decideApproval(allowance, {
      nowMs: NOW,
      request: { website: "https://accounts.example.com" },
    });
    const access = decideBitwardenRelease(accessInput());

    // Then: the prompt is skipped and the release proceeds without asking the owner
    expect(approval).toEqual({
      promptOwner: false,
      reason: "allowance_active",
      allowance: { kind: "timed", grantedAtMs: NOW, expiresAtMs: NOW + DAY_1 },
    });
    expect(access).toEqual({
      allowed: true,
      newRelease: true,
      submittedRetained: false,
      sourceMode: "webpage",
      sourceGeneration: 1,
    });

    // When: the page has closed while the allowance is still active
    const refused = decideBitwardenRelease(accessInput({ sources: [webpage({ closed: true })] }));

    // Then: the access refusal wins over the allowance and nothing is released
    expect(refused).toMatchObject({ allowed: false, code: "SOURCE_CLOSED" });
    expect(decideApproval(allowance, { nowMs: NOW }).promptOwner).toBe(false);

    // When: no allowance is active and access would allow
    const prompt = decideApproval(DEFAULT_APPROVAL_POLICY, { nowMs: NOW });

    // Then: the request is still shown to the owner before any release
    expect(prompt).toEqual({
      promptOwner: true,
      reason: "default_ask_every_time",
      allowance: null,
    });
    expect(decideBitwardenRelease(accessInput()).allowed).toBe(true);

    // When: the allowance expired before a reload and the state was restored
    const restored = restoreApprovalPolicy(allowance, NOW + DAY_1);

    // Then: the owner is asked again even though the page is still live
    expect(restored).toEqual({ revision: 1, allowance: null });
    expect(decideApproval(restored, { nowMs: NOW + DAY_1 }).promptOwner).toBe(true);
    expect(decideBitwardenRelease(accessInput()).allowed).toBe(true);
  });

  test("stays a pure decision module with no imports and re-exports identically", () => {
    // Given: the module source and the package entry points
    const source = readFileSync(resolve(import.meta.dir, "../src/approval-policy.ts"), "utf8");

    // When: the source and exports are inspected
    // Then: there are no imports and no DOM, network, or host-runtime references
    expect(source).not.toMatch(/(^|\n)\s*import\b/);
    expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|document|window|localStorage|indexedDB)\b/);
    expect(decideApproval).toBe(decideFromIndex);
    expect(decideApproval).toBe(decideFromBrowser);
  });
});
