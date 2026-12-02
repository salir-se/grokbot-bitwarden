import { describe, expect, test } from "bun:test";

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
