import { describe, expect, test } from "bun:test";

import {
  fillIntentDigest,
  type SignedFillReceipt,
  type SignedPreparedFill,
} from "../../src/fill.ts";
import {
  createAuditEventRef,
  createConnectionId,
  createGrantId,
  createRequestId,
} from "../../src/ids.ts";
import type { CredentialRepository, RepositoryOptions } from "../../src/repository/repository.ts";

export const now = "2026-12-02T12:00:00.000Z";
export const old = "2026-01-01T12:00:00.000Z";
export const owner = {
  userId: "owner",
  conversationId: "conversation",
  agentId: "agent",
  browserId: "browser",
};
export const keys = {
  kmsKeyId: "regional-key",
  dekEnc: new Uint8Array([1]),
  remoteIdentityEnc: new Uint8Array([2]),
  noiseStateEnc: new Uint8Array([3]),
};
export interface Harness {
  repository: CredentialRepository;
  execute(source: string): Promise<void>;
  count(table: string): Promise<number>;
  queries: string[];
  batches: number[];
}
export type Factory = (options?: RepositoryOptions) => Promise<Harness>;

export async function connect(repository: CredentialRepository) {
  const connectionId = createConnectionId();
  await repository.createConnection(owner.userId, {
    connectionId,
    label: "Personal",
    relayUrl: "wss://relay.example.test",
    now,
  });
  expect(
    await repository.updateConnection(
      owner.userId,
      connectionId,
      1,
      { state: "connected", peerFingerprint: "a".repeat(64), now },
      keys,
    ),
  ).toBe(true);
  return connectionId;
}
export async function grant(
  repository: CredentialRepository,
  connectionId: string,
  requestedAt = now,
) {
  const entryId = createGrantId();
  expect(
    await repository.createGrant(owner, {
      entryId,
      requestId: createRequestId(),
      connectionId,
      websiteOrigin: "https://example.test",
      reason: "Sign in",
      protoRequestId: crypto.randomUUID(),
      now: requestedAt,
    }),
  ).toBe(true);
  return entryId;
}

export function repositoryContract(name: string, factory: Factory) {
  describe(name, () => {
    test("releases abandoned operation locks when an independently authorized epoch rotates or the connection revokes", async () => {
      // Given: an actual storage adapter has a live receiver and a durably claimed operation without a receipt.
      for (const action of ["rotate", "revoke"]) {
        const { repository } = await factory({
          revocations: {
            async status() {
              return "active";
            },
          },
          receiverSessions: {
            async authorize() {
              return "active";
            },
          },
        });
        const connectionId = createConnectionId();
        await repository.createConnection(owner.userId, {
          connectionId,
          label: "Receiver",
          relayUrl: "wss://relay.example.test",
          now,
        });
        const session = {
          receiverEpoch: crypto.randomUUID(),
          enrollmentRef: crypto.randomUUID(),
          authorityId: crypto.randomUUID(),
          authorityGeneration: 1,
          artifactSha256: "b".repeat(64),
          receiverFingerprint: "c".repeat(64),
          peerFingerprint: "f".repeat(64),
          relaySession: "d".repeat(64),
          checkpointSeq: 1,
          checkpointDigest: "e".repeat(64),
          now,
        };
        await repository.activateReceiverSession(owner.userId, connectionId, 1, session);
        const entryId = await grant(repository, connectionId);
        const expiresAt = new Date(Date.parse(now) + 300000).toISOString();
        await repository.transitionGrant(owner, entryId, 1, { state: "granted", expiresAt, now });
        const row = (await repository.getGrant(owner, entryId))!;
        const prepared: SignedPreparedFill = {
          body: {
            version: 1,
            purpose: "fill_intent",
            operation_id: crypto.randomUUID(),
            previous_operation_id: null,
            context: {
              user_id: owner.userId,
              connection_id: connectionId,
              conversation_id: owner.conversationId,
              agent_id: owner.agentId,
              browser_id: owner.browserId,
              receiver_epoch: session.receiverEpoch,
            },
            entry_id: entryId,
            protocol_request_id: row.protoRequestId,
            expires_at_ms: Date.parse(expiresAt),
            target: {
              tab_id: 1,
              frame_id: 0,
              document_id: crypto.randomUUID(),
              origin: "https://example.test",
            },
            submit: true,
            stage: "login",
            fields: 3,
          },
          signature: btoa(String.fromCharCode(...new Uint8Array(64))),
        };
        expect(await repository.reserveFillOperation(owner, row.revision, prepared, now)).toBe(
          true,
        );
        const connection = (await repository.getConnection(owner.userId, connectionId))!;

        // When: revocation or a fresh independently authorized receiver epoch fences the old operation.
        if (action === "revoke")
          expect(
            await repository.revokeConnection(
              owner.userId,
              connectionId,
              connection.stateVersion,
              "user_disconnect",
              now,
            ),
          ).toBe(true);
        else
          expect(
            await repository.activateReceiverSession(
              owner.userId,
              connectionId,
              connection.stateVersion,
              {
                ...session,
                receiverEpoch: crypto.randomUUID(),
                enrollmentRef: crypto.randomUUID(),
                authorityGeneration: 2,
                relaySession: "9".repeat(64),
                checkpointSeq: 2,
                checkpointDigest: "8".repeat(64),
              },
            ),
          ).toBe(true);

        // Then: possible submission stays terminal while the obsolete intent cannot permanently lock a future browser context.
        expect((await repository.getGrant(owner, entryId))?.errorCode).toBe("SUBMISSION_UNKNOWN");
        expect((await repository.getFillOperation(owner, prepared.body.operation_id))?.state).toBe(
          "uncertain",
        );
      }
    });
    test("claims one browser fill before effects and atomically records its bounded terminal receipt", async () => {
      // Given: actual storage holds an independently authorized receiver and owner-bound approved grant.
      const { repository, count } = await factory({
        revocations: {
          async status() {
            return "active";
          },
        },
        receiverSessions: {
          async authorize() {
            return "active";
          },
        },
      });
      const connectionId = createConnectionId();
      await repository.createConnection(owner.userId, {
        connectionId,
        label: "Receiver",
        relayUrl: "wss://relay.example.test",
        now,
      });
      const receiverEpoch = crypto.randomUUID();
      await repository.activateReceiverSession(owner.userId, connectionId, 1, {
        receiverEpoch,
        enrollmentRef: crypto.randomUUID(),
        authorityId: crypto.randomUUID(),
        authorityGeneration: 1,
        artifactSha256: "b".repeat(64),
        receiverFingerprint: "c".repeat(64),
        peerFingerprint: "f".repeat(64),
        relaySession: "d".repeat(64),
        checkpointSeq: 1,
        checkpointDigest: "e".repeat(64),
        now,
      });
      const entryId = await grant(repository, connectionId);
      const expiresAt = new Date(Date.parse(now) + 300000).toISOString();
      expect(
        await repository.transitionGrant(owner, entryId, 1, { state: "granted", expiresAt, now }),
      ).toBe(true);
      const row = (await repository.getGrant(owner, entryId))!;
      const prepared: SignedPreparedFill = {
        body: {
          version: 1,
          purpose: "fill_intent",
          operation_id: crypto.randomUUID(),
          previous_operation_id: null,
          context: {
            user_id: owner.userId,
            connection_id: connectionId,
            conversation_id: owner.conversationId,
            agent_id: owner.agentId,
            browser_id: owner.browserId,
            receiver_epoch: receiverEpoch,
          },
          entry_id: entryId,
          protocol_request_id: row.protoRequestId,
          expires_at_ms: Date.parse(expiresAt),
          target: {
            tab_id: 1,
            frame_id: 0,
            document_id: crypto.randomUUID(),
            origin: "https://example.test",
          },
          submit: true,
          stage: "login",
          fields: 3,
        },
        signature: btoa(String.fromCharCode(...new Uint8Array(64))),
      };

      // When: two operation IDs race for the same last-observed grant revision and browser.
      const competing = {
        ...prepared,
        body: { ...prepared.body, operation_id: crypto.randomUUID() },
      };
      const attempts = await Promise.all([
        repository.reserveFillOperation(owner, row.revision, prepared, now),
        repository.reserveFillOperation(owner, row.revision, competing, now),
      ]);
      const winner = attempts[0] ? prepared : competing;

      // Then: one complete durable intent wins and records possible submission before dispatch.
      expect(attempts.filter(Boolean)).toHaveLength(1);
      expect(await count("credential_fill_operation")).toBe(1);
      expect((await repository.getGrant(owner, entryId))?.submissionOutcome).toBe("pending");
      const operation = await repository.getFillOperation(owner, winner.body.operation_id);
      expect(operation?.state).toBe("intent");
      expect(
        await repository.getFillOperation(
          { ...owner, agentId: "foreign" },
          winner.body.operation_id,
        ),
      ).toBeNull();
      const receipt: SignedFillReceipt = {
        body: {
          version: 1,
          purpose: "fill_receipt",
          operation_id: winner.body.operation_id,
          intent_sha256: fillIntentDigest(winner.body),
          effect: "input",
          fields: 3,
          submission: "acknowledged",
          cleanup: "cleared",
          continuation: "none",
          error_code: null,
        },
        signature: prepared.signature,
      };

      // And: a bounded receipt consumes exactly once and joins the same transaction as its outbox update.
      expect(await repository.finishFillOperation(owner, receipt, now)).toBe(true);
      expect(await repository.finishFillOperation(owner, receipt, now)).toBe(false);
      expect((await repository.getGrant(owner, entryId))?.state).toBe("consumed");
      expect((await repository.getFillOperation(owner, winner.body.operation_id))?.state).toBe(
        "finished",
      );
      expect((await repository.pendingNotifications(owner)).at(-1)?.state).toBe("consumed");
    });
    test("activates receiver metadata atomically without fabricating encrypted host keys", async () => {
      // Given: independently authorized receiver metadata and two concurrent connection writers.
      let authorized = true;
      const { repository, count } = await factory({
        revocations: {
          async status() {
            return "active";
          },
        },
        receiverSessions: {
          async authorize() {
            return authorized ? "active" : "unknown";
          },
        },
      });
      const connectionId = createConnectionId();
      await repository.createConnection(owner.userId, {
        connectionId,
        label: "Receiver",
        relayUrl: "wss://relay.example.test",
        now,
      });
      const session = {
        receiverEpoch: crypto.randomUUID(),
        enrollmentRef: crypto.randomUUID(),
        authorityId: "a".repeat(64),
        authorityGeneration: 1,
        artifactSha256: "b".repeat(64),
        receiverFingerprint: "c".repeat(64),
        peerFingerprint: "f".repeat(64),
        relaySession: "d".repeat(64),
        checkpointSeq: 1,
        checkpointDigest: "e".repeat(64),
        now,
      };

      // When: both writers activate the same last observed version using different approved metadata.
      const results = await Promise.all([
        repository.activateReceiverSession(owner.userId, connectionId, 1, session),
        repository.activateReceiverSession(owner.userId, connectionId, 1, {
          ...session,
          checkpointSeq: 2,
        }),
      ]);

      // Then: one complete session wins and no legacy key row is forged to make the connection ready.
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await count("receiver_session")).toBe(1);
      expect((await repository.getConnection(owner.userId, connectionId))?.state).toBe("connected");
      expect(await repository.readKeyMaterial(owner.userId, connectionId)).toBeNull();
      expect(await repository.getReceiverSession("foreign", connectionId)).toBeNull();
      expect((await repository.getReceiverSession(owner.userId, connectionId))?.receiverEpoch).toBe(
        session.receiverEpoch,
      );
      const entryId = await grant(repository, connectionId);

      // And: restored metadata cannot authorize new work when independent session authority becomes unknown.
      authorized = false;
      expect(
        await repository.createGrant(owner, {
          entryId: createGrantId(),
          requestId: createRequestId(),
          connectionId,
          websiteOrigin: "https://example.test",
          reason: "Sign in",
          protoRequestId: crypto.randomUUID(),
          now,
        }),
      ).toBe(false);
      expect(
        await repository.transitionGrant(owner, entryId, 1, {
          state: "granted",
          expiresAt: "2026-12-02T12:05:00.000Z",
          now,
        }),
      ).toBe(false);
      expect(
        await repository.updateConnection(owner.userId, connectionId, 2, {
          state: "degraded",
          now,
        }),
      ).toBe(false);
      expect(
        await repository.revokeConnection(owner.userId, connectionId, 2, "user_disconnect", now),
      ).toBe(true);
      expect(await count("receiver_session")).toBe(0);
    });

    test("fences stale receiver metadata and preserves uncertain submission across epoch rotation", async () => {
      // Given: one independently authorized receiver epoch with an uncertain submission already recorded.
      const { repository } = await factory({
        revocations: {
          async status() {
            return "active";
          },
        },
        receiverSessions: {
          async authorize() {
            return "active";
          },
        },
      });
      const connectionId = createConnectionId();
      await repository.createConnection(owner.userId, {
        connectionId,
        label: "Receiver",
        relayUrl: "wss://relay.example.test",
        now,
      });
      const session = {
        receiverEpoch: crypto.randomUUID(),
        enrollmentRef: crypto.randomUUID(),
        authorityId: "a".repeat(64),
        authorityGeneration: 1,
        artifactSha256: "b".repeat(64),
        receiverFingerprint: "c".repeat(64),
        peerFingerprint: "f".repeat(64),
        relaySession: "d".repeat(64),
        checkpointSeq: 1,
        checkpointDigest: "e".repeat(64),
        now,
      };
      expect(await repository.activateReceiverSession(owner.userId, connectionId, 1, session)).toBe(
        true,
      );
      const entryId = await grant(repository, connectionId);
      await repository.transitionGrant(owner, entryId, 1, {
        state: "granted",
        expiresAt: "2026-12-02T12:05:00.000Z",
        now,
      });
      await repository.transitionGrant(owner, entryId, 2, {
        state: "granted",
        submissionOutcome: "pending",
        now,
      });

      const pendingId = await grant(repository, connectionId);

      // When: a writer reuses a checkpoint number with different bytes, then legitimately rotates the epoch.
      expect(
        await repository.activateReceiverSession(owner.userId, connectionId, 2, {
          ...session,
          checkpointDigest: "f".repeat(64),
        }),
      ).toBe(false);
      const rotated = {
        ...session,
        receiverEpoch: crypto.randomUUID(),
        enrollmentRef: crypto.randomUUID(),
        authorityGeneration: 2,
        relaySession: "1".repeat(64),
        checkpointSeq: 2,
      };
      expect(await repository.activateReceiverSession(owner.userId, connectionId, 2, rotated)).toBe(
        true,
      );

      // Then: old metadata cannot return and a possible submission remains terminal uncertainty, never replayable input.
      expect(await repository.activateReceiverSession(owner.userId, connectionId, 3, session)).toBe(
        false,
      );
      expect(await repository.getGrant(owner, entryId)).toMatchObject({
        state: "consumed",
        errorCode: "SUBMISSION_UNKNOWN",
      });
      expect(await repository.getGrant(owner, pendingId)).toMatchObject({
        state: "error",
        errorCode: "GRANT_GONE",
      });
      expect((await repository.getReceiverSession(owner.userId, connectionId))?.receiverEpoch).toBe(
        rotated.receiverEpoch,
      );
    });

    test("blocks denied retries and pauses only after five distinct explicit denials", async () => {
      // Given: explicit user denials are durable and direct owner authorization is a separate one-use port.
      let retry = false;
      const { repository } = await factory({
        revocations: {
          async status() {
            return "active";
          },
        },
        deniedRetries: {
          async consume() {
            const allowed = retry;
            retry = false;
            return allowed;
          },
        },
      });
      const connectionId = await connect(repository);
      const reserve = async (origin: string, at = now) =>
        repository.createGrant(owner, {
          entryId: createGrantId(),
          requestId: createRequestId(),
          connectionId,
          websiteOrigin: origin,
          reason: "Continue task",
          protoRequestId: crypto.randomUUID(),
          now: at,
        });
      const first = await grant(repository, connectionId);
      await repository.transitionGrant(owner, first, 1, {
        state: "denied",
        errorCode: "APPROVAL_DENIED",
        now,
      });

      // When: an agent retries the same origin or the owner authorizes exactly one new attempt.
      expect(await reserve("https://example.test")).toBe(false);
      retry = true;
      expect(await reserve("https://example.test")).toBe(true);
      expect(await reserve("https://example.test")).toBe(false);
      for (let index = 0; index < 4; index++) {
        const entryId = createGrantId();
        expect(
          await repository.createGrant(owner, {
            entryId,
            requestId: createRequestId(),
            connectionId,
            websiteOrigin: `https://site${index}.test`,
            reason: "Continue task",
            protoRequestId: crypto.randomUUID(),
            now,
          }),
        ).toBe(true);
        expect(
          await repository.transitionGrant(owner, entryId, 1, {
            state: "denied",
            errorCode: "APPROVAL_DENIED",
            now,
          }),
        ).toBe(true);
      }

      // Then: the fifth denial pauses the connection and resuming cannot erase the prior origin denial.
      expect((await repository.getConnection(owner.userId, connectionId))?.pausedUntil).toBe(
        "2026-12-02T12:10:00.000Z",
      );
      expect(await reserve("https://fresh.test")).toBe(false);
      expect(
        await repository.resumeRequests(owner.userId, connectionId, "2026-12-02T12:01:00.000Z"),
      ).toBe(true);
      expect(await reserve("https://fresh.test", "2026-12-02T12:01:00.000Z")).toBe(true);
      expect(await reserve("https://example.test", "2026-12-02T12:01:00.000Z")).toBe(false);
    });

    test("does not count non-denial failures and resumes an elapsed pause exactly once", async () => {
      // Given: several terminal failures are distinct from an explicit human denial.
      const { repository } = await factory();
      const connectionId = await connect(repository);
      const reserve = async (index: number, at = now) => {
        const entryId = createGrantId();
        expect(
          await repository.createGrant(owner, {
            entryId,
            requestId: createRequestId(),
            connectionId,
            websiteOrigin: `https://failure${index}.test`,
            reason: "Continue task",
            protoRequestId: crypto.randomUUID(),
            now: at,
          }),
        ).toBe(true);
        return entryId;
      };
      for (const [index, state, code] of [
        [0, "error", "USER_CLIENT_LOCKED"],
        [1, "timed_out", "APPROVAL_TIMEOUT"],
        [2, "not_found", "CREDENTIAL_NOT_FOUND"],
        [3, "ambiguous", "CREDENTIAL_AMBIGUOUS"],
        [4, "error", "PROTOCOL_ERROR"],
      ] as const) {
        const entryId = await reserve(index);
        await repository.transitionGrant(owner, entryId, 1, { state, errorCode: code, now });
      }
      expect((await repository.getConnection(owner.userId, connectionId))?.pausedUntil).toBeNull();

      // When: five actual denials pause requests and the exact pause deadline subsequently passes.
      for (let index = 5; index < 10; index++) {
        const entryId = await reserve(index);
        await repository.transitionGrant(owner, entryId, 1, {
          state: "denied",
          errorCode: "APPROVAL_DENIED",
          now,
        });
      }
      const after = "2026-12-02T12:10:00.000Z";
      await reserve(10, after);
      await reserve(11, after);

      // Then: automatic resume resets the denial window once and never relabels other failures as denials.
      expect((await repository.getConnection(owner.userId, connectionId))?.pausedUntil).toBeNull();
      const audit = await repository.listAudit(owner.userId);
      expect(audit.filter((event) => event.type === "approval_denied")).toHaveLength(5);
      expect(audit.filter((event) => event.type === "requests_paused")).toHaveLength(1);
      expect(audit.filter((event) => event.type === "requests_resumed")).toHaveLength(1);
    });

    test("never substitutes legacy encrypted rows for missing receiver authority evidence", async () => {
      // Given: restored legacy key ciphertext exists but the receiver profile has no enrolled pointer.
      const { repository } = await factory({
        revocations: {
          async status() {
            return "active";
          },
        },
        receiverSessions: {
          async authorize() {
            return "unknown";
          },
        },
      });
      const connectionId = await connect(repository);

      // When: live grant admission is attempted under the explicitly configured receiver profile.
      const accepted = await repository.createGrant(owner, {
        entryId: createGrantId(),
        requestId: createRequestId(),
        connectionId,
        websiteOrigin: "https://example.test",
        reason: "Continue task",
        protoRequestId: crypto.randomUUID(),
        now,
      });

      // Then: ciphertext presence cannot act as fabricated readiness or bypass independent receiver authorization.
      expect(accepted).toBe(false);
    });

    test("reserves bounded pending and hourly request capacity before protocol dispatch", async () => {
      // Given: a connected owner reserves requests durably before any external credential request.
      const { repository } = await factory();
      const connectionId = await connect(repository);
      const reserve = () =>
        repository.createGrant(owner, {
          entryId: createGrantId(),
          requestId: createRequestId(),
          connectionId,
          websiteOrigin: "https://example.test",
          reason: "Sign in",
          protoRequestId: crypto.randomUUID(),
          now,
        });
      const pending = [];
      for (let index = 0; index < 3; index++) pending.push(await grant(repository, connectionId));

      // When: pending capacity is full, and later completed attempts exhaust the hourly budget.
      expect(await reserve()).toBe(false);
      for (const id of pending)
        await repository.transitionGrant(owner, id, 1, { state: "error", now });
      for (let index = 3; index < 20; index++) {
        const id = await grant(repository, connectionId);
        await repository.transitionGrant(owner, id, 1, { state: "error", now });
      }

      // Then: both budgets are enforced at reservation time and cannot be bypassed by completing requests.
      expect(await reserve()).toBe(false);
    });

    test("fences concurrent connection writers and keeps dependent keys with the winning version", async () => {
      // Given: two executors share the same last observed connection version.
      const { repository, batches } = await factory();
      const connectionId = await connect(repository);
      batches.length = 0;

      // When: both try to replace the encrypted Noise state in one atomic operation.
      const changed = await Promise.all(
        [10, 20].map((value) =>
          repository.updateConnection(
            owner.userId,
            connectionId,
            2,
            { state: "connected", now },
            { ...keys, noiseStateEnc: new Uint8Array([value]) },
          ),
        ),
      );

      // Then: exactly one version and its associated keys are committed.
      expect(changed.filter(Boolean)).toHaveLength(1);
      expect((await repository.getConnection(owner.userId, connectionId))?.stateVersion).toBe(3);
      expect((await repository.readKeyMaterial(owner.userId, connectionId))?.noiseStateEnc).toEqual(
        new Uint8Array([changed[0] ? 10 : 20]),
      );
      expect(batches).toEqual([2, 2]);
    });

    test("requires a bounded approval TTL and never extends it during later fill steps", async () => {
      // Given: a pending grant has no approval expiry yet.
      const { repository } = await factory();
      const entryId = await grant(repository, await connect(repository));

      // When: approval omits its deadline or supplies a deadline beyond the hard lifetime.
      expect(await repository.transitionGrant(owner, entryId, 1, { state: "granted", now })).toBe(
        false,
      );
      expect(
        await repository.transitionGrant(owner, entryId, 1, {
          state: "granted",
          now,
          expiresAt: "2026-12-02T12:15:01.000Z",
        }),
      ).toBe(false);
      expect(
        await repository.transitionGrant(owner, entryId, 1, {
          state: "granted",
          now,
          expiresAt: "2026-12-02T12:05:00.000Z",
        }),
      ).toBe(true);
      expect(
        await repository.transitionGrant(owner, entryId, 2, {
          state: "granted",
          now,
          expiresAt: "2026-12-02T12:10:00.000Z",
          submissionOutcome: "pending",
        }),
      ).toBe(false);

      // Then: a legitimate intermediate step keeps the original deadline unchanged.
      expect(
        await repository.transitionGrant(owner, entryId, 2, {
          state: "granted",
          now,
          submissionOutcome: "pending",
        }),
      ).toBe(true);
      expect((await repository.getGrant(owner, entryId))?.expiresAt).toBe(
        "2026-12-02T12:05:00.000Z",
      );
    });

    test("refuses state jumps that would discard a live connection's keys", async () => {
      // Given: the owner's connection is already paired.
      const { repository } = await factory();
      const connectionId = await connect(repository);

      // When: a writer tries to skip the disconnect protocol or restart pairing over the live session.
      expect(
        await repository.updateConnection(owner.userId, connectionId, 2, {
          state: "unconnected",
          now,
        }),
      ).toBe(false);
      expect(
        await repository.updateConnection(owner.userId, connectionId, 2, { state: "pairing", now }),
      ).toBe(false);
      expect(
        await repository.updateConnection(owner.userId, connectionId, 2, {
          state: "degraded",
          now,
        }),
      ).toBe(true);
      expect(
        await repository.updateConnection(owner.userId, connectionId, 3, { state: "pairing", now }),
      ).toBe(false);

      // Then: the existing keys survive and only the permitted degradation advances its version.
      expect((await repository.getConnection(owner.userId, connectionId))?.stateVersion).toBe(3);
      expect((await repository.readKeyMaterial(owner.userId, connectionId))?.noiseStateEnc).toEqual(
        new Uint8Array([3]),
      );
    });

    test("never clears paired Noise state or restores a pairing PSK during a key refresh", async () => {
      // Given: a live paired connection has already erased its one-time pairing secret.
      const { repository } = await factory();
      const connectionId = await connect(repository);

      // When: a refresh omits Noise state, or tries to include a PSK while degraded.
      expect(
        await repository.updateConnection(
          owner.userId,
          connectionId,
          2,
          { state: "connected", now },
          { kmsKeyId: "key", dekEnc: keys.dekEnc, remoteIdentityEnc: keys.remoteIdentityEnc },
        ),
      ).toBe(false);
      expect(
        await repository.updateConnection(
          owner.userId,
          connectionId,
          2,
          { state: "degraded", now },
          { ...keys, pskEnc: new Uint8Array([9]) },
        ),
      ).toBe(true);

      // Then: the paired state remains complete and the old pairing secret is not persisted again.
      const material = await repository.readKeyMaterial(owner.userId, connectionId);
      expect(material?.noiseStateEnc).toEqual(keys.noiseStateEnc);
      expect(material?.pskEnc).toBeNull();
    });

    test("erases the pairing PSK when verification completes without replacement keys", async () => {
      // Given: a verified handshake has persisted its Noise state while awaiting activation.
      const { repository } = await factory();
      const connectionId = createConnectionId();
      await repository.createConnection(owner.userId, {
        connectionId,
        label: "Personal",
        relayUrl: "wss://relay.example.test",
        now,
      });
      await repository.updateConnection(
        owner.userId,
        connectionId,
        1,
        {
          state: "awaiting_verification",
          peerFingerprint: "a".repeat(64),
          now,
        },
        { ...keys, pskEnc: new Uint8Array([9]) },
      );

      // When: a stale activation loses its version race before final verification succeeds.
      expect(
        await repository.updateConnection(owner.userId, connectionId, 1, {
          state: "connected",
          now,
        }),
      ).toBe(false);
      expect((await repository.readKeyMaterial(owner.userId, connectionId))?.pskEnc).toEqual(
        new Uint8Array([9]),
      );
      expect(
        await repository.updateConnection(owner.userId, connectionId, 2, {
          state: "connected",
          now,
        }),
      ).toBe(true);

      // Then: only the established session keys remain available to the owner.
      const material = await repository.readKeyMaterial(owner.userId, connectionId);
      expect(material?.noiseStateEnc).toEqual(keys.noiseStateEnc);
      expect(material?.pskEnc).toBeNull();
    });

    test("keeps terminal grant decisions immutable and isolates every authenticated scope field", async () => {
      // Given: an approved request has a single authenticated conversation and agent.
      const { repository, count } = await factory();
      const connectionId = await connect(repository);
      const entryId = await grant(repository, connectionId);

      // When: a different user, conversation, agent, or browser supplies that handle.
      for (const field of Object.keys(owner)) {
        const other = { ...owner, [field]: "different" };
        expect(await repository.getGrant(other, entryId)).toBeNull();
        expect(await repository.transitionGrant(other, entryId, 1, { state: "denied", now })).toBe(
          false,
        );
      }
      expect(await repository.transitionGrant(owner, entryId, 1, { state: "denied", now })).toBe(
        true,
      );
      expect(await repository.transitionGrant(owner, entryId, 2, { state: "granted", now })).toBe(
        false,
      );

      // Then: the original refusal survives, with one notification and no foreign mutation.
      expect((await repository.getGrant(owner, entryId))?.state).toBe("denied");
      expect(await count("credential_notification")).toBe(1);
    });

    test("rolls back a grant decision if its notification cannot be persisted", async () => {
      // Given: durable notification delivery is temporarily unable to accept writes.
      const { repository, execute, count } = await factory();
      const connectionId = await connect(repository);
      const entryId = await grant(repository, connectionId);
      await execute(
        "CREATE TRIGGER reject_outbox BEFORE INSERT ON credential_notification BEGIN SELECT RAISE(ABORT, 'CNRY-private-error'); END",
      );

      // When: the owner approves the pending grant.
      const failure = await repository
        .transitionGrant(owner, entryId, 1, {
          state: "granted",
          now,
          expiresAt: "2026-12-02T12:05:00.000Z",
        })
        .catch((error: unknown) => error);

      // Then: neither a decision without delivery nor a secret-bearing storage error escapes.
      expect(failure).toMatchObject({ code: "STORAGE_ERROR", message: "STORAGE_ERROR" });
      expect(JSON.stringify(failure)).not.toContain("CNRY-private-error");
      expect((await repository.getGrant(owner, entryId))?.revision).toBe(1);
      expect(await count("credential_notification")).toBe(0);
    });

    test("delivers current owner-bound state and acknowledges a notification only once", async () => {
      // Given: a grant has emitted a refusal notification.
      const { repository } = await factory();
      const entryId = await grant(repository, await connect(repository));
      await repository.transitionGrant(owner, entryId, 1, { state: "denied", now });
      const [notification] = await repository.pendingNotifications(owner);

      // When: another owner tries to acknowledge it before the rightful receiver.
      expect(
        await repository.acknowledgeNotification(
          { ...owner, userId: "other" },
          notification!.eventId,
          now,
        ),
      ).toBe(false);
      expect(await repository.acknowledgeNotification(owner, notification!.eventId, now)).toBe(
        true,
      );
      expect(await repository.acknowledgeNotification(owner, notification!.eventId, now)).toBe(
        false,
      );

      // Then: redelivery is drained for this owner only.
      expect(await repository.pendingNotifications(owner)).toEqual([]);
    });

    test("keeps provider preferences and audit rows private to their owner", async () => {
      // Given: the owner has two eligible providers and another owner has an independent preference.
      const { repository } = await factory();
      const connectionId = await connect(repository);
      await repository.setPreference(owner.userId, "onepassword", {
        preferred: true,
        declined: false,
        usesProvider: true,
        now,
      });
      await repository.setPreference("other", "onepassword", {
        preferred: true,
        declined: false,
        usesProvider: true,
        now,
      });

      // When: this owner chooses Bitwarden and records a metadata-only request event.
      await repository.setPreference(owner.userId, "bitwarden", {
        preferred: true,
        declined: false,
        usesProvider: true,
        now,
      });
      await repository.appendAudit(owner.userId, {
        eventRef: createAuditEventRef(),
        connectionId,
        type: "request_created",
        outcome: "ok",
        at: now,
      });

      // Then: one preference wins for this user, while foreign choices and audit remain isolated.
      expect(
        (await repository.getPreferences(owner.userId))
          .filter((row) => row.preferred === 1)
          .map((row) => row.provider),
      ).toEqual(["bitwarden"]);
      expect(
        (await repository.getPreferences("other"))
          .filter((row) => row.preferred === 1)
          .map((row) => row.provider),
      ).toEqual(["onepassword"]);
      expect(await repository.listAudit("other")).toEqual([]);
      expect(await repository.listConnections("other")).toEqual([]);
      expect((await repository.listAudit(owner.userId))[0]?.type).toBe("request_created");
      expect((await repository.listConnections(owner.userId))[0]?.connectionId).toBe(connectionId);
    });

    test("purges bounded expired metadata and notifications without deleting active grants or revocation evidence", async () => {
      // Given: expired audit/grant metadata coexists with an old but still active grant.
      const { repository, count } = await factory();
      const connectionId = await connect(repository);
      const expired = await grant(repository, connectionId, old);
      const active = await grant(repository, connectionId, old);
      await repository.transitionGrant(owner, expired, 1, { state: "denied", now: old });
      await repository.appendAudit(owner.userId, {
        eventRef: createAuditEventRef(),
        at: old,
        type: "request_created",
        outcome: "ok",
      });
      await repository.appendAudit(owner.userId, {
        eventRef: createAuditEventRef(),
        at: now,
        type: "request_created",
        outcome: "ok",
      });

      // When: retention runs with a one-row batch limit.
      expect(await repository.purgeRetained(now, 1)).toEqual({
        audit: 1,
        grants: 1,
        connections: 0,
      });

      // Then: the old terminal grant cascades its outbox away, while active work and recent audit survive.
      expect(await repository.getGrant(owner, expired)).toBeNull();
      expect((await repository.getGrant(owner, active))?.state).toBe("pending");
      expect(await count("credential_notification")).toBe(0);
      expect(await count("credential_audit")).toBe(1);

      // And: retiring the connection later preserves append-only revocation evidence through metadata cleanup.
      await repository.revokeConnection(owner.userId, connectionId, 2, "user_disconnect", old);
      await repository.purgeRetained(now, 100);
      expect(await repository.getConnection(owner.userId, connectionId)).toBeNull();
      expect(await repository.getGrant(owner, active)).toBeNull();
      expect(await count("revoked_connection_ids")).toBe(1);
    });

    test("retires an old failed pairing so its label can be reused without reviving its identity", async () => {
      // Given: an abandoned key-free pairing has been unconnected for more than a day
      const { repository, count } = await factory();
      const oldId = createConnectionId();
      expect(
        await repository.createConnection(owner.userId, {
          connectionId: oldId,
          label: "Personal",
          relayUrl: "wss://relay.example.test",
          now: old,
        }),
      ).toBe(true);
      expect(
        await repository.updateConnection(owner.userId, oldId, 1, {
          state: "unconnected",
          now: old,
        }),
      ).toBe(true);

      // When: retention removes stale metadata
      expect((await repository.purgeRetained(now, 50)).connections).toBe(1);

      // Then: a new identity can use the label, and the retired ID stays fenced
      expect(
        await repository.createConnection(owner.userId, {
          connectionId: createConnectionId(),
          label: "Personal",
          relayUrl: "wss://relay.example.test",
          now,
        }),
      ).toBe(true);
      expect(
        await repository.createConnection(owner.userId, {
          connectionId: oldId,
          label: "Retired",
          relayUrl: "wss://relay.example.test",
          now,
        }),
      ).toBe(false);
      expect(await count("revoked_connection_ids")).toBe(1);
    });

    test("retention keeps recent failed pairings and any pairing that still has encrypted key material", async () => {
      // Given: one failed pairing is recent and another old pairing still has a recovery key row
      const { repository, execute, count } = await factory();
      for (const [label, at] of [
        ["Recent", now],
        ["Recovery", old],
      ] as const) {
        const connectionId = createConnectionId();
        expect(
          await repository.createConnection(owner.userId, {
            connectionId,
            label,
            relayUrl: "wss://relay.example.test",
            now: at,
          }),
        ).toBe(true);
        expect(
          await repository.updateConnection(owner.userId, connectionId, 1, {
            state: "unconnected",
            now: at,
          }),
        ).toBe(true);
        if (label === "Recovery")
          await execute(
            `INSERT INTO connection_key_material(connection_id,kms_key_id,dek_enc,remote_identity_enc,updated_at) VALUES('${connectionId}','synthetic',X'01',X'02','${old}')`,
          );
      }

      // When: retention considers the failed setup metadata
      expect((await repository.purgeRetained(now, 50)).connections).toBe(0);

      // Then: recent setup and encrypted recovery state are preserved without new tombstones
      expect(await count("provider_connection")).toBe(2);
      expect(await count("revoked_connection_ids")).toBe(0);
    });

    test("reconnects under the same label without reviving a revoked identity or deleting retained grants", async () => {
      // Given: the owner disconnects a connection whose grants and audit are retained.
      const { repository, count } = await factory();
      const oldId = await connect(repository);
      const entryId = await grant(repository, oldId);
      await repository.revokeConnection(owner.userId, oldId, 2, "user_disconnect", now);
      const newId = createConnectionId();

      // When: the owner reconnects immediately using the same display label and a new identity.
      expect(
        await repository.createConnection(owner.userId, {
          connectionId: newId,
          label: "Personal",
          relayUrl: "wss://relay.example.test",
          now,
        }),
      ).toBe(true);

      // Then: only key-free terminal metadata is replaced and the revoked identity stays unusable.
      expect(await repository.getConnection(owner.userId, oldId)).toBeNull();
      expect((await repository.getConnection(owner.userId, newId))?.state).toBe("pairing");
      expect((await repository.getGrant(owner, entryId))?.connectionId).toBeNull();
      expect(await count("revoked_connection_ids")).toBe(1);
      expect(
        await repository.createConnection(owner.userId, {
          connectionId: oldId,
          label: "Burned",
          relayUrl: "wss://relay.example.test",
          now,
        }),
      ).toBe(false);
    });

    test("requires independent recovery authority for every live approval and submit-step transition", async () => {
      // Given: a pending request and a granted login were created before external revocation evidence changes.
      let status: "active" | "unknown" | "revoked" = "active";
      const { repository, count } = await factory({
        revocations: {
          async status() {
            return status;
          },
        },
      });
      const connectionId = await connect(repository);
      const pending = await grant(repository, connectionId);
      const live = await grant(repository, connectionId);
      await repository.transitionGrant(owner, live, 1, {
        state: "granted",
        now,
        expiresAt: "2026-12-02T12:05:00.000Z",
      });
      const before = await count("credential_notification");

      // When: independently authoritative status is unknown or revoked.
      for (const blocked of ["unknown", "revoked"] as const) {
        status = blocked;
        expect(
          await repository.transitionGrant(owner, pending, 1, {
            state: "granted",
            now,
            expiresAt: "2026-12-02T12:05:00.000Z",
          }),
        ).toBe(false);
        expect(
          await repository.transitionGrant(owner, live, 2, {
            state: "granted",
            now,
            submissionOutcome: "pending",
          }),
        ).toBe(false);
      }

      // Then: no live decision/outbox is committed, but terminal cleanup is still possible.
      expect(await count("credential_notification")).toBe(before);
      expect(await repository.transitionGrant(owner, pending, 1, { state: "cancelled", now })).toBe(
        true,
      );
      expect(await repository.transitionGrant(owner, live, 2, { state: "revoked", now })).toBe(
        true,
      );
    });

    test("fences restored keys whenever independently authoritative revocation evidence is unavailable", async () => {
      // Given: valid live rows exist, but the independent authority becomes unreachable.
      let status: "active" | "unknown" | "revoked" = "active";
      const { repository } = await factory({
        revocations: {
          async status() {
            return status;
          },
        },
      });
      const connectionId = await connect(repository);
      status = "unknown";

      // When: a cold-start reader or writer attempts to reuse that session.
      expect(await repository.readKeyMaterial(owner.userId, connectionId)).toBeNull();
      expect(
        await repository.updateConnection(
          owner.userId,
          connectionId,
          2,
          { state: "connected", now },
          keys,
        ),
      ).toBe(false);
      status = "revoked";
      expect(
        await repository.createGrant(owner, {
          entryId: createGrantId(),
          requestId: createRequestId(),
          connectionId,
          websiteOrigin: "https://example.test",
          reason: "Sign in",
          protoRequestId: "old-session",
          now,
        }),
      ).toBe(false);

      // Then: metadata remains available for diagnosis without returning live encrypted keys.
      expect((await repository.getConnection(owner.userId, connectionId))?.stateVersion).toBe(2);
    });
  });
}
