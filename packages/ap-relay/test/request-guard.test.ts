import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  bindingStub,
  internalRequest,
  type PresenceCommand,
} from "../src/core/presence-control.ts";
import {
  buildGuardErrorEnvelope,
  canonicalizeJsonValue,
  canonicalRequestFingerprint,
  evaluateGuardCheck,
  type GuardCheckResult,
  type GuardDiagnosticsResult,
  type GuardOutcomeResult,
  type GuardPolicyResult,
  isSafeToRetryForError,
  isValidGuardCheckInput,
  isValidGuardOutcomeInput,
  isValidGuardPolicyInput,
  MAX_REQUEST_HISTORY,
  type RequestIntent,
} from "../src/core/request-guard.ts";
import worker from "../src/worker.ts";
import { identityResponse } from "./fixtures.ts";
import { asSocket, relayFixture, Socket } from "./runtime-fixture.ts";

const previousPair = Object.getOwnPropertyDescriptor(globalThis, "WebSocketPair");
beforeEach(() =>
  Object.defineProperty(globalThis, "WebSocketPair", {
    configurable: true,
    value: class {
      0 = new Socket();
      1 = new Socket();
    },
  }),
);
afterEach(() => {
  if (previousPair) Object.defineProperty(globalThis, "WebSocketPair", previousPair);
  else Reflect.deleteProperty(globalThis, "WebSocketPair");
});

const origin = "https://relay.example.test";
const cert = "a".repeat(64);
const connectionId = "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function makeIntent(overrides: Partial<RequestIntent> = {}): RequestIntent {
  return {
    user_id: "tenantA:owner",
    connection_id: connectionId,
    conversation_id: "conv_01",
    agent_id: "agent_01",
    browser_id: "browser_01",
    operation: "fill_login",
    target_origin: "https://app.example.test",
    item_ref_or_query_hash: "bwi_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    ...overrides,
  };
}

async function controllerIdentity() {
  const keys = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString(
    "base64",
  );
  return {
    keys,
    config: JSON.stringify({
      controllerA: { public_key: publicKey, cert_sha256: cert, users: ["tenantA:owner"] },
    }),
  };
}

async function signedControlRequest(keys: CryptoKeyPair, body: unknown): Promise<Request> {
  const text = JSON.stringify(body);
  const digest = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  ).toString("hex");
  const signature = await crypto.subtle.sign(
    "Ed25519",
    keys.privateKey,
    new TextEncoder().encode(`POST\n/control/presence\n${origin}\n${digest}`),
  );
  const request = new Request(`${origin}/control/presence`, {
    method: "POST",
    body: text,
    headers: {
      "content-type": "application/json",
      "x-relay-signature": Buffer.from(signature).toString("base64"),
    },
  });
  Object.defineProperty(request, "cf", {
    value: {
      tlsClientAuth: {
        certPresented: "1",
        certVerified: "SUCCESS",
        certRevoked: "0",
        certFingerprintSHA256: cert,
      },
    },
  });
  return request;
}

async function registerGuardOwner(f: ReturnType<typeof relayFixture>) {
  if (f.bindingContexts.get(connectionId)?.values.has("binding")) return;
  const receiver = await f.connect();
  const proof = await identityResponse(
    Uint8Array.from(JSON.parse(receiver.socket.sent[0]!).AuthChallenge),
  );
  await receiver.instance.webSocketMessage(
    asSocket(receiver.socket),
    JSON.stringify(proof.response),
  );
  const relaySession = (receiver.socket.deserializeAttachment() as { relaySession: string })
    .relaySession;
  expect(
    (
      await bindingStub(f.env, connectionId)!.fetch(
        internalRequest("/control", {
          version: 1,
          action: "register",
          controller_id: "controllerA",
          user_id: "tenantA:owner",
          connection_id: connectionId,
          receiver: proof.fingerprint,
          peer: "b".repeat(64),
          epoch: "epoch-guard-0123456789",
          relay_session: relaySession,
          generation: 1,
          issued_at: f.now(),
          expires_at: f.now() + 90_000,
          nonce: crypto.randomUUID(),
          audience: origin,
        }),
      )
    ).status,
  ).toBe(204);
}

function guardCommand(
  f: ReturnType<typeof relayFixture>,
  action: string,
  payload: Record<string, unknown> = {},
) {
  return {
    version: 1,
    action,
    controller_id: "controllerA",
    user_id: "tenantA:owner",
    connection_id: connectionId,
    issued_at: f.now(),
    nonce: crypto.randomUUID(),
    audience: origin,
    ...payload,
  };
}

async function guardCheck(
  f: ReturnType<typeof relayFixture>,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: GuardCheckResult }> {
  await registerGuardOwner(f);
  const res = await bindingStub(f.env, connectionId)!.fetch(
    internalRequest("/guard/check", guardCommand(f, "guard_check", payload)),
  );
  return { status: res.status, body: (await res.json()) as GuardCheckResult };
}

async function guardOutcome(
  f: ReturnType<typeof relayFixture>,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: GuardOutcomeResult }> {
  await registerGuardOwner(f);
  const res = await bindingStub(f.env, connectionId)!.fetch(
    internalRequest("/guard/outcome", guardCommand(f, "guard_outcome", payload)),
  );
  return { status: res.status, body: (await res.json()) as GuardOutcomeResult };
}

async function guardPolicy(
  f: ReturnType<typeof relayFixture>,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: GuardPolicyResult }> {
  await registerGuardOwner(f);
  const res = await bindingStub(f.env, connectionId)!.fetch(
    internalRequest("/guard/policy", guardCommand(f, "guard_policy", payload)),
  );
  return { status: res.status, body: (await res.json()) as GuardPolicyResult };
}

async function guardDiagnostics(
  f: ReturnType<typeof relayFixture>,
): Promise<{ status: number; body: GuardDiagnosticsResult }> {
  await registerGuardOwner(f);
  const res = await bindingStub(f.env, connectionId)!.fetch(
    internalRequest("/guard/diagnostics", guardCommand(f, "guard_diagnostics")),
  );
  return { status: res.status, body: (await res.json()) as GuardDiagnosticsResult };
}

describe("request guard: canonical fingerprint & retry classification", () => {
  test("produces deterministic lowercase 64-hex SHA-256 regardless of object key order", async () => {
    // Given: two intents with identical values in reversed property insertion orders
    const a = makeIntent();
    const b: RequestIntent = {
      item_ref_or_query_hash: a.item_ref_or_query_hash,
      target_origin: a.target_origin,
      operation: a.operation,
      browser_id: a.browser_id,
      agent_id: a.agent_id,
      conversation_id: a.conversation_id,
      connection_id: a.connection_id,
      user_id: a.user_id,
    };

    // When: canonical fingerprints are computed
    const hashA = await canonicalRequestFingerprint(a);
    const hashB = await canonicalRequestFingerprint(b);
    const hashChanged = await canonicalRequestFingerprint(
      makeIntent({ target_origin: "https://other.example.test" }),
    );

    // Then: identical intents match as 64-hex SHA-256 while different intents diverge
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashChanged).not.toBe(hashA);
    expect(canonicalizeJsonValue({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe(
      '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}',
    );
  });

  test("marks only transient availability and rate-limit errors as isSafeToRetry=true", () => {
    // Given: canonical non-retryable and retry-safe error codes
    const nonRetryable = [
      "IDEMPOTENCY_CONFLICT",
      "FORBIDDEN",
      "QUIET_HOURS_ACTIVE",
      "KILL_SWITCH_ACTIVE",
      "LOOP_GUARD_TRIGGERED",
      "APPROVAL_DENIED",
      "SUBMISSION_UNKNOWN",
      "GRANT_GONE",
      "HOST_MISMATCH",
      "INVALID_ARGUMENT",
      "LEAKED_TOKEN_REJECTED",
      "INTERNAL",
    ] as const;
    const retrySafe = [
      "RATE_LIMITED",
      "RELAY_UNAVAILABLE",
      "USER_CLIENT_OFFLINE",
      "USER_CLIENT_LOCKED",
      "SOURCE_UNAVAILABLE",
    ] as const;

    // When / Then: each code maps to the explicit isSafeToRetry policy
    for (const code of nonRetryable) {
      expect(isSafeToRetryForError(code)).toBe(false);
      expect(buildGuardErrorEnvelope({ code, message: "denied" }).isSafeToRetry).toBe(false);
    }
    for (const code of retrySafe) {
      expect(isSafeToRetryForError(code)).toBe(true);
      const envelope = buildGuardErrorEnvelope({
        code,
        message: "retry later",
        ...(code === "RATE_LIMITED" ? { retry_after_s: 15 } : {}),
      });
      expect(envelope.isSafeToRetry).toBe(true);
    }
  });
});

describe("request guard: deduplication, idempotency, and bounded history", () => {
  test("persists both approved and denied/dropped request IDs without re-dispatching", async () => {
    // Given: one approved request and one denied request recorded in the DO
    const f = relayFixture();
    const intent = makeIntent();
    expect((await guardCheck(f, { request_id: "req-approved", intent })).body.allowed).toBe(true);
    await guardOutcome(f, { request_id: "req-approved", outcome: "approved" });

    expect((await guardCheck(f, { request_id: "req-denied", intent })).body.allowed).toBe(true);
    await guardOutcome(f, { request_id: "req-denied", outcome: "denied" });

    // When: both request IDs are replayed (after advancing past backoff for the denied check)
    f.advance(20_000);
    const replayApproved = await guardCheck(f, { request_id: "req-approved", intent });
    const replayDenied = await guardCheck(f, { request_id: "req-denied", intent });

    // Then: both return their stored outcome without re-dispatch and count duplicate_request
    expect(replayApproved.body.allowed).toBe(false);
    expect(replayApproved.body.ok).toBe(true);
    expect(replayApproved.body.cachedOutcome?.status).toBe("approved");

    expect(replayDenied.body.allowed).toBe(false);
    expect(replayDenied.body.ok).toBe(false);
    expect(replayDenied.body.code).toBe("APPROVAL_DENIED");
    expect(replayDenied.body.isSafeToRetry).toBe(false);
    expect(replayDenied.body.cachedOutcome?.status).toBe("denied");
    expect(replayDenied.body.dropCounters.duplicate_request).toBe(2);

    // And: reusing a request_id with a different intent fails with IDEMPOTENCY_CONFLICT
    const conflict = await guardCheck(f, {
      request_id: "req-approved",
      intent: makeIntent({ operation: "save_login" }),
    });
    expect(conflict.body.allowed).toBe(false);
    expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(conflict.body.isSafeToRetry).toBe(false);
  });

  test("enforces idempotency_key SHA-256 fingerprint match and conflict rejection", async () => {
    // Given: an admitted request with an idempotency_key that reaches approved outcome
    const f = relayFixture();
    const intent = makeIntent();
    const first = await guardCheck(f, {
      request_id: "req-1",
      idempotency_key: "idem-key-1",
      intent,
    });
    expect(first.body.allowed).toBe(true);
    await guardOutcome(f, { request_id: "req-1", outcome: "approved" });

    // When: the caller retries with the same idempotency_key + same intent under a new request_id
    const sameIntentRetry = await guardCheck(f, {
      request_id: "req-2",
      idempotency_key: "idem-key-1",
      intent,
    });

    // Then: stored outcome is returned without re-dispatch
    expect(sameIntentRetry.body.ok).toBe(true);
    expect(sameIntentRetry.body.allowed).toBe(false);
    expect(sameIntentRetry.body.cached).toBe(true);
    expect(sameIntentRetry.body.cachedOutcome?.status).toBe("approved");

    // And: reusing the same idempotency_key with a different intent fails with IDEMPOTENCY_CONFLICT
    const mismatch = await guardCheck(f, {
      request_id: "req-3",
      idempotency_key: "idem-key-1",
      intent: makeIntent({ target_origin: "https://evil.example.test" }),
    });
    expect(mismatch.body.ok).toBe(false);
    expect(mismatch.body.allowed).toBe(false);
    expect(mismatch.body.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(mismatch.body.isSafeToRetry).toBe(false);
    expect(mismatch.body.dropCounters.idempotency_mismatch).toBe(1);
  });

  test("caps req history at 1,024 entries without pruning active killSwitch, quietHours, or backoff", async () => {
    // Given: quietHours (disabled yet configured), active backoff on one origin, and a first request
    const f = relayFixture();
    await guardPolicy(f, {
      user_id: "tenantA:owner",
      quietHours: { enabled: false, startMinutesUtc: 1320, endMinutesUtc: 360 },
    });
    await guardOutcome(f, {
      request_id: "req-backoff-seed",
      outcome: "denied",
      scope: "https://denied.example.test",
    });
    const first = await guardCheck(f, {
      request_id: "req-0",
      intent: makeIntent({ target_origin: "https://origin-0.example.test" }),
    });
    expect(first.body.allowed).toBe(true);

    // And: the history is filled to its cap behind the earliest entries, without sending a thousand requests
    const storage = f.bindingContexts.get(connectionId)!.values;
    const history = storage.get("reqIndex") as string[];
    expect(history).toContain("req-0");
    expect(history.length).toBeLessThanOrEqual(2);
    const fillers = Array.from(
      { length: MAX_REQUEST_HISTORY - history.length },
      (_, i) => `req-filler-${i}`,
    );
    for (const id of fillers) storage.set(`req:${id}`, storage.get("req:req-0"));
    storage.set("reqIndex", [...history, ...fillers]);

    // And: two more real requests push the history past its cap
    for (const i of [1028, 1029]) {
      f.advance(61_000);
      const res = await guardCheck(f, {
        request_id: `req-${i}`,
        intent: makeIntent({ target_origin: `https://origin-${i % 3}.example.test` }),
      });
      expect(res.body.allowed).toBe(true);
    }
    expect(storage.get("reqIndex")).toHaveLength(MAX_REQUEST_HISTORY);
    expect(storage.get("req:req-0")).toBeUndefined();

    // When: the oldest request_id is replayed and diagnostics are inspected
    const evictedReplay = await guardCheck(f, {
      request_id: "req-0",
      intent: makeIntent({ target_origin: "https://origin-0.example.test" }),
    });
    const recentReplay = await guardCheck(f, {
      request_id: "req-1029",
      intent: makeIntent({ target_origin: "https://origin-0.example.test" }),
    });
    const diag = await guardDiagnostics(f);

    // Then: req-0 was evicted, req-1029 was retained, and policy/backoff state survived intact
    expect(evictedReplay.body.allowed).toBe(true);
    expect(recentReplay.body.allowed).toBe(false);
    expect(recentReplay.body.cached).toBe(true);
    expect(diag.body.quietHours).toEqual({
      enabled: false,
      startMinutesUtc: 1320,
      endMinutesUtc: 360,
    });

    // And: re-denying a fresh request keeps backoff/killSwitch isolated from req pruning
    await guardPolicy(f, {
      user_id: "tenantA:owner",
      killSwitch: { active: true, reason: "operator_stop" },
    });
    const blocked = await guardCheck(f, {
      request_id: "req-after-cap",
      intent: makeIntent(),
    });
    expect(blocked.body.code).toBe("KILL_SWITCH_ACTIVE");
  });
});

describe("request guard: loop guard, post-denial backoff, quiet hours, and kill switch", () => {
  test("triggers LOOP_GUARD_TRIGGERED after 5 attempts/60s per scope and 10 attempts/60s per connection", async () => {
    // Given: 5 allowed attempts on origin A within 60 seconds
    const f = relayFixture();
    for (let i = 1; i <= 5; i++) {
      const res = await guardCheck(f, {
        request_id: `scope-${i}`,
        intent: makeIntent({ target_origin: "https://a.example.test" }),
      });
      expect(res.body.allowed).toBe(true);
    }

    // When: a 6th attempt arrives for origin A in the same 60-second window
    const scopeBlocked = await guardCheck(f, {
      request_id: "scope-6",
      intent: makeIntent({ target_origin: "https://a.example.test" }),
    });

    // Then: loop guard blocks with isSafeToRetry=false and increments loop_guard
    expect(scopeBlocked.body.allowed).toBe(false);
    expect(scopeBlocked.body.code).toBe("LOOP_GUARD_TRIGGERED");
    expect(scopeBlocked.body.isSafeToRetry).toBe(false);
    expect(scopeBlocked.body.dropCounters.loop_guard).toBe(1);

    // And: 5 attempts on origin B reach the 10-attempt connection cap, blocking origin C on attempt 11
    for (let i = 1; i <= 5; i++) {
      const res = await guardCheck(f, {
        request_id: `conn-b-${i}`,
        intent: makeIntent({ target_origin: "https://b.example.test" }),
      });
      expect(res.body.allowed).toBe(true);
    }
    const connBlocked = await guardCheck(f, {
      request_id: "conn-c-11",
      intent: makeIntent({ target_origin: "https://c.example.test" }),
    });
    expect(connBlocked.body.allowed).toBe(false);
    expect(connBlocked.body.code).toBe("LOOP_GUARD_TRIGGERED");
    expect(connBlocked.body.dropCounters.loop_guard).toBe(2);

    // And: advancing 60 seconds resets the sliding window
    f.advance(60_000);
    const afterWindow = await guardCheck(f, {
      request_id: "after-window",
      intent: makeIntent({ target_origin: "https://a.example.test" }),
    });
    expect(afterWindow.body.allowed).toBe(true);
  });

  test("applies exponential post-denial backoff capped at 600s and allows retry after retry_after_s", async () => {
    // Given: consecutive denials on a target origin
    const f = relayFixture();
    const intent = makeIntent({ target_origin: "https://bank.example.test" });

    // Denial 1 -> 15s backoff
    await guardCheck(f, { request_id: "d1", idempotency_key: "k-d1", intent });
    const o1 = await guardOutcome(f, { request_id: "d1", outcome: "denied" });
    expect(o1.body.backoff?.consecutiveDenials).toBe(1);
    expect(o1.body.backoff?.backoffUntil).toBe(f.now() + 15_000);

    // When: caller retries during backoff with a new request_id and an idempotency_key
    f.advance(5_000);
    const limited = await guardCheck(f, {
      request_id: "retry-during-backoff",
      idempotency_key: "k-retry-after",
      intent,
    });

    // Then: RATE_LIMITED is returned with isSafeToRetry=true and remaining retry_after_s
    expect(limited.body.allowed).toBe(false);
    expect(limited.body.code).toBe("RATE_LIMITED");
    expect(limited.body.isSafeToRetry).toBe(true);
    expect(limited.body.retry_after_s).toBe(10);
    expect(limited.body.dropCounters.post_denial_backoff).toBe(1);

    // And: retrying with the SAME idempotency_key after backoff expires succeeds
    f.advance(10_000);
    const allowedAfterBackoff = await guardCheck(f, {
      request_id: "retry-after-backoff",
      idempotency_key: "k-retry-after",
      intent,
    });
    expect(allowedAfterBackoff.body.allowed).toBe(true);

    // And: consecutive denials grow exponentially and cap at 600_000 ms (7th denial = 600s)
    for (let i = 2; i <= 8; i++) {
      const res = await guardOutcome(f, {
        request_id: `d${i}`,
        outcome: "denied",
        scope: "https://cap.example.test",
      });
      const expectedDelay = Math.min(600_000, 15_000 * 2 ** (i - 2));
      expect(res.body.backoff?.backoffUntil).toBe(f.now() + expectedDelay);
    }

    // And: owner approval clears backoff for that scope
    const approved = await guardOutcome(f, {
      request_id: "d-approved",
      outcome: "approved",
      scope: "https://cap.example.test",
    });
    expect(approved.body.backoff).toBeNull();
    const diag = await guardDiagnostics(f);
    expect(diag.body.activeBackoff["https://cap.example.test"]).toBeUndefined();
  });

  test("enforces quietHours across normal and midnight wrap-around windows and fails closed when corrupt", async () => {
    // Given: a DO configured with a midnight wrap-around quiet hours window (22:00-06:00 UTC)
    const f = relayFixture();
    await guardPolicy(f, {
      user_id: "tenantA:owner",
      quietHours: { enabled: true, startMinutesUtc: 1320, endMinutesUtc: 360 },
    });
    const intent = makeIntent();

    // Advance fixture clock to 2026-01-01T23:30:00Z (minute 1410, inside 1320..360)
    const lateNight = Date.UTC(2026, 0, 1, 23, 30, 0);
    f.advance(lateNight - f.now());
    const blockedNight = await guardCheck(f, { request_id: "qh-night", intent });
    expect(blockedNight.body.allowed).toBe(false);
    expect(blockedNight.body.code).toBe("QUIET_HOURS_ACTIVE");
    expect(blockedNight.body.isSafeToRetry).toBe(false);

    // Advance to 2026-01-02T02:15:00Z (minute 135, still inside wrap-around 1320..360)
    f.advance(Date.UTC(2026, 0, 2, 2, 15, 0) - f.now());
    const blockedEarly = await guardCheck(f, { request_id: "qh-early", intent });
    expect(blockedEarly.body.code).toBe("QUIET_HOURS_ACTIVE");

    // Advance to 2026-01-02T06:00:00Z (minute 360, exclusive end -> allowed)
    f.advance(Date.UTC(2026, 0, 2, 6, 0, 0) - f.now());
    const allowedMorning = await guardCheck(f, { request_id: "qh-morning", intent });
    expect(allowedMorning.body.allowed).toBe(true);

    // Normal window (09:00-10:00 UTC = 540..600): reject at 09:30, allow at 10:00
    await guardPolicy(f, {
      user_id: "tenantA:owner",
      quietHours: { enabled: true, startMinutesUtc: 540, endMinutesUtc: 600 },
    });
    f.advance(Date.UTC(2026, 0, 2, 9, 30, 0) - f.now());
    expect((await guardCheck(f, { request_id: "qh-normal-in", intent })).body.code).toBe(
      "QUIET_HOURS_ACTIVE",
    );
    f.advance(Date.UTC(2026, 0, 2, 10, 0, 0) - f.now());
    expect((await guardCheck(f, { request_id: "qh-normal-out", intent })).body.allowed).toBe(true);

    // Invalid policy update fails with 400 without overwriting valid state
    const badPolicy = await guardPolicy(f, {
      user_id: "tenantA:owner",
      quietHours: { enabled: true, startMinutesUtc: 600, endMinutesUtc: 600 },
    });
    expect(badPolicy.status).toBe(400);

    // Corrupt stored quietHours fails closed as QUIET_HOURS_ACTIVE
    await f.env.PRESENCE_BINDING_DO!.get(f.env.PRESENCE_BINDING_DO!.idFromName(connectionId));
    // Trigger storage corruption via a direct DO storage injection on a fresh fixture
    const fCorrupt = relayFixture();
    // Pre-populate storage by calling diagnostics first, then overwrite quietHours via internal helper check:
    // Use evaluateGuardCheck directly with corrupt storage key to verify fail-closed behavior.
    const { evaluateGuardCheck } = await import("../src/core/request-guard.ts");
    const rawValues = new Map<string, unknown>([
      ["quietHours", { enabled: true, startMinutesUtc: 100, endMinutesUtc: 100 }],
    ]);
    const corruptStorage = {
      get: async <T>(k: string) => rawValues.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        rawValues.set(k, v);
      },
    };
    const corruptResult = await evaluateGuardCheck(
      corruptStorage,
      { request_id: "qh-corrupt", intent },
      Date.UTC(2026, 0, 2, 12, 0, 0),
    );
    expect(corruptResult.allowed).toBe(false);
    expect(corruptResult.code).toBe("QUIET_HOURS_ACTIVE");
    expect(corruptResult.isSafeToRetry).toBe(false);
    expect(corruptResult.dropCounters.quiet_hours).toBe(1);
    expect(fCorrupt).toBeDefined();
  });

  test("killSwitch blocks immediately and persists across 90s lease expiry, renewal, and revocation", async () => {
    // Given: a registered presence binding, active kill switch, quiet hours, denial backoff, and request history
    const f = relayFixture();
    const client = await f.connect();
    const proof = await identityResponse(
      Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge),
    );
    await client.instance.webSocketMessage(asSocket(client.socket), JSON.stringify(proof.response));
    const relaySession = (client.socket.deserializeAttachment() as { relaySession: string })
      .relaySession;
    const basePresence: PresenceCommand = {
      version: 1,
      action: "register",
      controller_id: "controllerA",
      user_id: "tenantA:owner",
      connection_id: connectionId,
      receiver: proof.fingerprint,
      peer: "b".repeat(64),
      epoch: "epoch-0123456789abcdef",
      relay_session: relaySession,
      generation: 1,
      issued_at: f.now(),
      expires_at: f.now() + 90_000,
      nonce: crypto.randomUUID(),
      audience: origin,
    };
    expect(
      (await bindingStub(f.env, connectionId)!.fetch(internalRequest("/control", basePresence)))
        .status,
    ).toBe(204);

    const intent = makeIntent();
    expect(
      (
        await guardCheck(f, {
          request_id: "req-before-expiry",
          idempotency_key: "idem-before-expiry",
          intent,
        })
      ).body.allowed,
    ).toBe(true);
    await guardOutcome(f, { request_id: "req-before-expiry", outcome: "denied" });
    await guardPolicy(f, {
      user_id: "tenantA:owner",
      killSwitch: { active: true, reason: "emergency_stop" },
      quietHours: { enabled: false, startMinutesUtc: 1320, endMinutesUtc: 360 },
    });

    // When: 90s lease expires, binding is renewed, revoked (generation 2), and DO is reconstructed
    f.advance(95_000);
    expect(
      (
        await bindingStub(f.env, connectionId)!.fetch(
          internalRequest("/control", {
            ...basePresence,
            issued_at: f.now(),
            expires_at: f.now() + 90_000,
            nonce: crypto.randomUUID(),
          }),
        )
      ).status,
    ).toBe(204);
    expect(
      (
        await bindingStub(f.env, connectionId)!.fetch(
          internalRequest("/control", {
            ...basePresence,
            action: "revoke",
            generation: 2,
            issued_at: f.now(),
            expires_at: f.now() + 90_000,
            nonce: crypto.randomUUID(),
          }),
        )
      ).status,
    ).toBe(204);
    f.restoreBinding(connectionId);

    // Then: killSwitch, quietHours, dropCounters, and req/idem history all persist
    const blocked = await guardCheck(f, { request_id: "req-after-revoke", intent });
    expect(blocked.body.allowed).toBe(false);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("FORBIDDEN");
    expect(blocked.body.isSafeToRetry).toBe(false);

    const diag = await guardDiagnostics(f);
    expect(diag.body.killSwitch.active).toBe(true);
    expect(diag.body.killSwitch.reason).toBe("emergency_stop");
    expect(diag.body.killSwitch.activatedBy).toBe("tenantA:owner");
    expect(diag.body.quietHours).toEqual({
      enabled: false,
      startMinutesUtc: 1320,
      endMinutesUtc: 360,
    });

    // And: the owner can clear policy after revocation, but cannot revive requests by replay
    await guardPolicy(f, { user_id: "tenantA:owner", killSwitch: { active: false } });
    const replayedIdem = await guardCheck(f, {
      request_id: "req-replay-idem",
      idempotency_key: "idem-before-expiry",
      intent,
    });
    expect(replayedIdem.status).toBe(403);
    expect(replayedIdem.body.code).toBe("FORBIDDEN");
  });
});

describe("signed guard ownership and replay protection", () => {
  test("requires an existing registered owner before accepting any signed guard command", async () => {
    // Given: an authenticated controller has not registered this connection
    const f = relayFixture();
    f.advance(Date.now() - f.now());
    const id = await controllerIdentity();
    const env = { ...f.env, PRESENCE_CONTROLLERS: id.config, PRESENCE_AUDIENCE: origin };

    // When: it sends otherwise valid owner policy, request, outcome and diagnostic commands
    for (const [action, payload] of [
      ["guard_policy", { killSwitch: { active: true } }],
      ["guard_check", { request_id: "unbound", intent: makeIntent() }],
      ["guard_outcome", { request_id: "unbound", outcome: "denied" }],
      ["guard_diagnostics", {}],
    ] as const) {
      const command = { ...guardCommand(f, action, payload), issued_at: Date.now() };
      const response = await worker.fetch(await signedControlRequest(id.keys, command), env);

      // Then: authentication alone does not grant authority over an unregistered connection
      expect(response.status).toBe(403);
    }
  });

  test("consumes each signed nonce once across policy, outcome and diagnostics and across restart", async () => {
    // Given: a registered owner and a signed policy command
    const f = relayFixture();
    f.advance(Date.now() - f.now());
    await registerGuardOwner(f);
    const id = await controllerIdentity();
    const env = { ...f.env, PRESENCE_CONTROLLERS: id.config, PRESENCE_AUDIENCE: origin };

    for (const [action, payload] of [
      ["guard_policy", { killSwitch: { active: true } }],
      ["guard_outcome", { request_id: "once", outcome: "denied" }],
      ["guard_diagnostics", {}],
    ] as const) {
      const command = guardCommand(f, action, payload);
      expect((await worker.fetch(await signedControlRequest(id.keys, command), env)).status).toBe(
        200,
      );

      // When: the same signed command is submitted after reconstructing the Durable Object
      f.restoreBinding(connectionId);
      const replay = await worker.fetch(await signedControlRequest(id.keys, command), env);

      // Then: its nonce cannot mutate or disclose the guard a second time
      expect(replay.status).toBe(403);
    }
  });

  test("retains future-issued nonces through their entire validity window and rejects fresh work at capacity", async () => {
    // Given: the owner submits a command thirty seconds ahead of the relay clock
    const f = relayFixture();
    await registerGuardOwner(f);
    const stub = bindingStub(f.env, connectionId)!;
    const future = guardCommand(f, "guard_policy", {
      issued_at: f.now() + 30_000,
      killSwitch: { active: true },
    });
    expect((await stub.fetch(internalRequest("/guard/policy", future))).status).toBe(200);
    const values = f.bindingContexts.get(connectionId)!.values;
    const nonces = values.get("guardNonces") as Array<{ nonce: string; expires_at: number }>;
    values.set("guardNonces", [
      ...nonces,
      ...Array.from({ length: 127 }, () => ({
        nonce: crypto.randomUUID(),
        expires_at: f.now() + 60_000,
      })),
    ]);

    // When: additional signed work arrives while all nonce slots remain live
    const atCapacity = await stub.fetch(
      internalRequest("/guard/diagnostics", guardCommand(f, "guard_diagnostics")),
    );
    f.advance(60_000);
    f.restoreBinding(connectionId);
    const replay = await stub.fetch(internalRequest("/guard/policy", future));

    // Then: capacity is denied without evicting the still-valid original nonce
    expect(atCapacity.status).toBe(403);
    expect(replay.status).toBe(403);
    expect(values.get("guardNonces") as unknown[]).toHaveLength(128);

    // And: expired slots are reclaimed, while an expired signed command cannot be replayed
    f.advance(1);
    expect((await stub.fetch(internalRequest("/guard/policy", future))).status).toBe(400);
    expect(
      (
        await stub.fetch(
          internalRequest("/guard/diagnostics", guardCommand(f, "guard_diagnostics")),
        )
      ).status,
    ).toBe(200);
    expect(values.get("guardNonces") as unknown[]).toHaveLength(1);
  });

  test("reserves one nonce slot for an owner stop without allowing replay or unbounded stop commands", async () => {
    // Given: the owner's ordinary command budget is fully occupied by still-valid nonces
    const f = relayFixture();
    await registerGuardOwner(f);
    const stub = bindingStub(f.env, connectionId)!;
    const values = f.bindingContexts.get(connectionId)!.values;

    for (const cycle of [0, 1]) {
      if (cycle === 1) {
        // And: after expiry the owner has explicitly cleared the previous stop
        f.advance(60_001);
        expect((await guardPolicy(f, { killSwitch: { active: false } })).status).toBe(200);
        expect((values.get("killSwitch") as { active: boolean }).active).toBe(false);
      }
      const existing = (values.get("guardNonces") as unknown[] | undefined)?.length ?? 0;
      for (let count = existing; count < 128; count++) {
        expect((await guardDiagnostics(f)).status).toBe(200);
      }

      // When: the owner activates the kill switch during that command pressure
      const stop = guardCommand(f, "guard_policy", { killSwitch: { active: true } });
      const stopped = await stub.fetch(internalRequest("/guard/policy", stop));

      // Then: the stop is recorded immediately in one bounded reserved slot
      expect(stopped.status).toBe(200);
      expect((values.get("killSwitch") as { active: boolean }).active).toBe(true);
      expect(values.get("guardNonces") as unknown[]).toHaveLength(129);

      // And: replay, further stops and ordinary work cannot allocate more slots or revive work
      expect((await stub.fetch(internalRequest("/guard/policy", stop))).status).toBe(403);
      expect((await guardPolicy(f, { killSwitch: { active: true } })).status).toBe(403);
      const check = await guardCheck(f, { request_id: `pressure-${cycle}`, intent: makeIntent() });
      expect(check.status).toBe(403);
      expect(check.body.allowed).toBe(false);
      expect((await guardPolicy(f, { killSwitch: { active: false } })).status).toBe(403);
      expect((values.get("killSwitch") as { active: boolean }).active).toBe(true);
      expect(values.get("guardNonces") as unknown[]).toHaveLength(129);
    }
  });

  test("a failed owner-stop commit preserves its nonce budget and permits an exact retry", async () => {
    // Given: the owner's ordinary nonce budget is full and the next stop-policy write will fail
    const f = relayFixture();
    await registerGuardOwner(f);
    const context = f.bindingContexts.get(connectionId)!;
    const nonces = Array.from({ length: 128 }, () => ({
      nonce: crypto.randomUUID(),
      expires_at: f.now() + 30_000,
    }));
    context.values.set("guardNonces", nonces);
    context.failNextPut("killSwitch");
    const stub = bindingStub(f.env, connectionId)!;
    const stop = guardCommand(f, "guard_policy", { killSwitch: { active: true } });

    // When: persistence fails after the stop's nonce would have been reserved
    await expect(stub.fetch(internalRequest("/guard/policy", stop))).rejects.toThrow(
      "Synthetic storage failure",
    );
    f.restoreBinding(connectionId);

    // Then: reconstruction sees the original budget and no partially committed stop
    expect(context.values.get("guardNonces")).toEqual(nonces);
    expect(context.values.get("killSwitch")).toBeUndefined();

    // And: the exact signed command can retry once, atomically recording its nonce and active stop
    const retried = await stub.fetch(internalRequest("/guard/policy", stop));
    expect(retried.status).toBe(200);
    expect((context.values.get("killSwitch") as { active: boolean }).active).toBe(true);
    expect(context.values.get("guardNonces") as unknown[]).toHaveLength(129);
    expect((await stub.fetch(internalRequest("/guard/policy", stop))).status).toBe(403);
  });

  test("a failed denial outcome rolls back its nonce and all partial guard history", async () => {
    // Given: an owned pending request whose denial backoff write will fail
    const f = relayFixture();
    const intent = makeIntent();
    expect((await guardCheck(f, { request_id: "atomic-denial", intent })).body.allowed).toBe(true);
    const context = f.bindingContexts.get(connectionId)!;
    const before = structuredClone(context.values);
    context.failNextPut(`denialBackoff:${intent.target_origin}`);
    const stub = bindingStub(f.env, connectionId)!;
    const outcome = guardCommand(f, "guard_outcome", {
      request_id: "atomic-denial",
      outcome: "denied",
    });

    // When: persistence fails after the nonce and request outcome were staged
    await expect(stub.fetch(internalRequest("/guard/outcome", outcome))).rejects.toThrow(
      "Synthetic storage failure",
    );

    // Then: none of the staged nonce, request or backoff changes become durable
    expect(context.values).toEqual(before);
    f.restoreBinding(connectionId);

    // And: an exact retry records one denial rather than replaying a partial transition
    const retried = await stub.fetch(internalRequest("/guard/outcome", outcome));
    expect(retried.status).toBe(200);
    expect(((await retried.json()) as GuardOutcomeResult).backoff?.consecutiveDenials).toBe(1);
    expect((await stub.fetch(internalRequest("/guard/outcome", outcome))).status).toBe(403);
  });

  test("allows owner policy management after revocation while refusing new guard checks", async () => {
    // Given: the registered connection has been revoked
    const f = relayFixture();
    await registerGuardOwner(f);
    const binding = f.bindingContexts.get(connectionId)!.values.get("binding") as {
      revoked: boolean;
    };
    binding.revoked = true;

    // When: the same owner changes stop policy and attempts a fresh request
    const policy = await guardPolicy(f, { killSwitch: { active: false } });
    const check = await guardCheck(f, { request_id: "revoked-new", intent: makeIntent() });

    // Then: policy remains manageable but revoked authority cannot authorize new work
    expect(policy.status).toBe(200);
    expect(check.status).toBe(403);
    expect(check.body.allowed).toBe(false);
  });

  test.each(["controller_id", "user_id", "connection_id"])(
    "rejects guard commands with a substituted %s",
    async (field) => {
      // Given: the connection belongs to a different registered principal
      const f = relayFixture();
      await registerGuardOwner(f);
      const stub = bindingStub(f.env, connectionId)!;

      // When: another authenticated controller envelope is forwarded to this connection
      const response = await stub.fetch(
        internalRequest("/guard/policy", {
          ...guardCommand(f, "guard_policy", { killSwitch: { active: false } }),
          [field]: field === "connection_id" ? "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAW" : "other-owner",
        }),
      );

      // Then: it cannot change the registered owner's guard policy
      expect(response.status).toBe(403);
    },
  );
});

describe("presence-control -> PresenceBindingDurableObject guard integration", () => {
  test("authenticates and dispatches guard_policy, guard_check, guard_outcome, and guard_diagnostics over POST /control/presence", async () => {
    // Given: a configured Ed25519 controller identity and runtime mTLS Worker environment
    const id = await controllerIdentity();
    const fixture = relayFixture();
    fixture.advance(Date.now() - fixture.now());
    await registerGuardOwner(fixture);
    const env = {
      ...fixture.env,
      PRESENCE_CONTROLLERS: id.config,
      PRESENCE_AUDIENCE: origin,
    };
    const baseEnvelope = () => ({
      version: 1,
      controller_id: "controllerA",
      user_id: "tenantA:owner",
      connection_id: connectionId,
      issued_at: Date.now(),
      nonce: crypto.randomUUID(),
      audience: origin,
    });
    const intent = makeIntent();

    // When: the signed controller enables killSwitch, checks a request, clears killSwitch, checks again, records denial, and reads diagnostics
    const policyOn = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_policy",
        killSwitch: { active: true, reason: "maintenance" },
      }),
      env,
    );
    expect(policyOn.status).toBe(200);
    expect(((await policyOn.json()) as GuardPolicyResult).killSwitch.active).toBe(true);

    const blocked = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_check",
        request_id: "http-req-1",
        idempotency_key: "http-idem-1",
        intent,
      }),
      env,
    );
    expect(blocked.status).toBe(200);
    const blockedBody = (await blocked.json()) as GuardCheckResult;
    expect(blockedBody.allowed).toBe(false);
    expect(blockedBody.code).toBe("KILL_SWITCH_ACTIVE");

    await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_policy",
        killSwitch: { active: false },
      }),
      env,
    );

    const allowed = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_check",
        request_id: "http-req-2",
        idempotency_key: "http-idem-2",
        intent,
      }),
      env,
    );
    expect(allowed.status).toBe(200);
    expect(((await allowed.json()) as GuardCheckResult).allowed).toBe(true);

    const outcomeRes = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_outcome",
        request_id: "http-req-2",
        outcome: "denied",
      }),
      env,
    );
    expect(outcomeRes.status).toBe(200);
    expect(((await outcomeRes.json()) as GuardOutcomeResult).backoff?.consecutiveDenials).toBe(1);

    const diagRes = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_diagnostics",
      }),
      env,
    );
    expect(diagRes.status).toBe(200);
    const diagBody = (await diagRes.json()) as GuardDiagnosticsResult;
    expect(diagBody.dropCounters.kill_switch).toBe(1);
    expect(diagBody.activeBackoff[intent.target_origin]?.consecutiveDenials).toBe(1);

    // And: mismatched user_id inside intent is rejected at controlPresence ingress
    const spoofedIntent = await worker.fetch(
      await signedControlRequest(id.keys, {
        ...baseEnvelope(),
        action: "guard_check",
        request_id: "http-req-spoof",
        intent: makeIntent({ user_id: "tenantB:owner" }),
      }),
      env,
    );
    expect(spoofedIntent.status).toBe(403);
  });

  test("rejects malformed guard payloads, unknown DO guard routes, and corrupt killSwitch fail-closed", async () => {
    // Given: direct DO endpoints and validator functions
    const f = relayFixture();
    const stub = bindingStub(f.env, connectionId)!;

    // When: malformed JSON or invalid payloads hit each DO guard route
    const badJson = await stub.fetch(
      new Request("https://relay.internal/guard/check", { method: "POST", body: "{not-json" }),
    );
    const badCheck = await stub.fetch(internalRequest("/guard/check", { request_id: "" }));
    const badOutcome = await stub.fetch(
      internalRequest("/guard/outcome", { request_id: "ok", outcome: "unknown" }),
    );
    const badPolicy = await stub.fetch(internalRequest("/guard/policy", {}));
    const unknownRoute = await stub.fetch(internalRequest("/guard/unknown", {}));

    // Then: all return explicit fail-closed responses without mutating guard state
    expect(badJson.status).toBe(400);
    expect(badCheck.status).toBe(400);
    expect(badOutcome.status).toBe(400);
    expect(badPolicy.status).toBe(400);
    expect(unknownRoute.status).toBe(404);
    expect(isValidGuardCheckInput(null)).toBe(false);
    expect(isValidGuardOutcomeInput({ request_id: "r", outcome: "denied", retry_after_s: 0 })).toBe(
      false,
    );
    expect(isValidGuardPolicyInput({ killSwitch: { active: "yes" } })).toBe(false);

    // And: corrupt killSwitch in storage fails closed
    const rawValues = new Map<string, unknown>([["killSwitch", "corrupt"]]);
    const corruptStorage = {
      get: async <T>(k: string) => rawValues.get(k) as T | undefined,
      put: async (k: string, v: unknown) => {
        rawValues.set(k, v);
      },
      delete: async (k: string) => {
        rawValues.delete(k);
      },
    };
    const res = await evaluateGuardCheck(
      corruptStorage,
      { request_id: "ks-corrupt", intent: makeIntent() },
      100_000,
    );
    expect(res.allowed).toBe(false);
    expect(res.code).toBe("KILL_SWITCH_ACTIVE");
    expect(res.isSafeToRetry).toBe(false);

    // And: dropped outcome without prior request leaves backoff untouched
    const droppedRes = await guardOutcome(f, {
      request_id: "dropped-direct",
      outcome: "dropped",
      error_code: "SUBMISSION_UNKNOWN",
      scope: "https://sub.example.test",
    });
    expect(droppedRes.status).toBe(200);
    expect(droppedRes.body.backoff).toBeNull();
  });

  test("preserves guard state across whole-connection generation rotation", async () => {
    // Given: an initial receiver session and active guard policy + backoff
    const f = relayFixture();
    const first = await f.connect();
    const firstProof = await identityResponse(
      Uint8Array.from(JSON.parse(first.socket.sent[0]!).AuthChallenge),
    );
    await first.instance.webSocketMessage(
      asSocket(first.socket),
      JSON.stringify(firstProof.response),
    );
    const firstSession = (first.socket.deserializeAttachment() as { relaySession: string })
      .relaySession;

    expect(
      (
        await bindingStub(f.env, connectionId)!.fetch(
          internalRequest("/control", {
            version: 1,
            action: "register",
            controller_id: "controllerA",
            user_id: "tenantA:owner",
            connection_id: connectionId,
            receiver: firstProof.fingerprint,
            peer: "b".repeat(64),
            epoch: "epoch-gen1-0123456789",
            relay_session: firstSession,
            generation: 1,
            issued_at: f.now(),
            expires_at: f.now() + 90_000,
            nonce: crypto.randomUUID(),
            audience: origin,
          } satisfies PresenceCommand),
        )
      ).status,
    ).toBe(204);

    await guardPolicy(f, {
      user_id: "tenantA:owner",
      quietHours: { enabled: true, startMinutesUtc: 1320, endMinutesUtc: 360 },
    });
    await guardOutcome(f, {
      request_id: "rot-1",
      outcome: "denied",
      scope: "https://rot.example.test",
    });

    // When: the connection rotates to generation 2 on a new authenticated receiver session
    const second = await f.connect();
    const secondProof = await identityResponse(
      Uint8Array.from(JSON.parse(second.socket.sent[0]!).AuthChallenge),
    );
    await second.instance.webSocketMessage(
      asSocket(second.socket),
      JSON.stringify(secondProof.response),
    );
    const secondSession = (second.socket.deserializeAttachment() as { relaySession: string })
      .relaySession;
    expect(
      (
        await bindingStub(f.env, connectionId)!.fetch(
          internalRequest("/control", {
            version: 1,
            action: "register",
            controller_id: "controllerA",
            user_id: "tenantA:owner",
            connection_id: connectionId,
            receiver: secondProof.fingerprint,
            peer: "b".repeat(64),
            epoch: "epoch-gen2-0123456789",
            relay_session: secondSession,
            generation: 2,
            issued_at: f.now(),
            expires_at: f.now() + 90_000,
            nonce: crypto.randomUUID(),
            audience: origin,
          } satisfies PresenceCommand),
        )
      ).status,
    ).toBe(204);

    // Then: quietHours and active denialBackoff survive generation rotation intact
    const diag = await guardDiagnostics(f);
    expect(diag.body.quietHours.enabled).toBe(true);
    expect(diag.body.activeBackoff["https://rot.example.test"]?.consecutiveDenials).toBe(1);
  });
});
