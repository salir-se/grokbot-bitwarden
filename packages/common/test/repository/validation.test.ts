import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";

import {
  createAuditEventRef,
  createConnectionId,
  createGrantId,
  createRequestId,
} from "../../src/ids.ts";
import { migrateSqlite } from "../../src/repository/sqlite-migrations.ts";
import { createSqliteRepository } from "../../src/repository/sqlite.ts";
import { connect, grant, keys, now, owner } from "./contract.ts";

const databases: Database[] = [];
function setup() {
  const client = new Database(":memory:");
  databases.push(client);
  const db = drizzle(client);
  migrateSqlite(db, resolve(import.meta.dir, "../../../../migrations"));
  return {
    client,
    repository: createSqliteRepository(db, {
      revocations: {
        async status() {
          return "active";
        },
      },
    }),
  };
}
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe("repository trust boundaries", () => {
  test("rejects malformed, plaintext-bearing and unknown runtime input before storage", async () => {
    // Given: database methods can be called by untyped runtime code.
    const { repository } = setup();
    const connectionId = await connect(repository);
    const valid = {
      connectionId: createConnectionId(),
      label: "Other",
      relayUrl: "wss://relay.test",
      now,
    };

    // When: callers supply unsupported fields, invalid times, plaintext keys or invalid metadata shapes.
    for (const invalid of [
      null,
      [],
      { ...valid, password: "CNRY-plaintext" },
      { ...valid, label: 12 },
      { ...valid, now: "invalid" },
      { ...valid, relayUrl: "https://relay.test" },
      { ...valid, relayUrl: "not a URL" },
      { ...valid, relayUrl: "wss://user:pass@relay.test" },
      { ...valid, connectionId: "raw-vault-id" },
    ]) {
      await expect(
        repository.createConnection(owner.userId, invalid as never),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    await expect(repository.listConnections(owner.userId, NaN)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await expect(repository.listAudit(owner.userId, 101)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    await expect(repository.purgeRetained(now, 0)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.updateConnection(owner.userId, connectionId, 2, { state: "connected", now }, {
        ...keys,
        noiseStateEnc: "CNRY-plaintext",
      } as never),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.updateConnection(owner.userId, connectionId, 2, {
        state: "connected",
        now,
        peerFingerprint: "invalid",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.createGrant(owner, {
        entryId: createGrantId(),
        requestId: createRequestId(),
        connectionId,
        websiteOrigin: "http://example.test",
        reason: "Sign in",
        protoRequestId: "test",
        now,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.setPreference(owner.userId, "bitwarden", {
        preferred: "yes",
        declined: false,
        usesProvider: true,
        now,
      } as never),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.appendAudit(owner.userId, {
        eventRef: createAuditEventRef(),
        type: "request_created",
        at: now,
        outcome: "ok",
        password: "CNRY-plaintext",
      } as never),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    // Then: the existing owner-visible connection is unchanged and no plaintext input is retained.
    expect(await repository.listConnections(owner.userId)).toHaveLength(1);
    expect(await repository.listAudit(owner.userId)).toEqual([]);
  });

  test("handles failed pairing retry and distinguishes unresolved from acknowledged submissions on revoke", async () => {
    // Given: a pairing attempt is invalid before the owner retries with a fresh token.
    const { repository } = setup();
    const connectionId = createConnectionId();
    await repository.createConnection(owner.userId, {
      connectionId,
      label: "Personal",
      relayUrl: "wss://relay.test",
      now,
    });
    expect(
      await repository.updateConnection(
        owner.userId,
        connectionId,
        1,
        { state: "pairing", now },
        { ...keys, noiseStateEnc: null, pskEnc: new Uint8Array([9]) },
      ),
    ).toBe(true);
    expect((await repository.readKeyMaterial(owner.userId, connectionId))?.pskEnc).toEqual(
      new Uint8Array([9]),
    );
    expect(
      await repository.updateConnection(owner.userId, connectionId, 2, {
        state: "unconnected",
        now,
      }),
    ).toBe(true);
    expect(await repository.readKeyMaterial(owner.userId, connectionId)).toBeNull();
    expect(
      await repository.updateConnection(owner.userId, connectionId, 3, { state: "pairing", now }),
    ).toBe(true);
    expect(
      await repository.updateConnection(
        owner.userId,
        connectionId,
        4,
        { state: "connected", peerFingerprint: "a".repeat(64), now },
        keys,
      ),
    ).toBe(true);
    const unresolved = await grant(repository, connectionId);
    const acknowledged = await grant(repository, connectionId);
    const pending = await grant(repository, connectionId);
    for (const entryId of [unresolved, acknowledged]) {
      await repository.transitionGrant(owner, entryId, 1, {
        state: "granted",
        now,
        expiresAt: "2026-12-02T12:05:00.000Z",
      });
      await repository.transitionGrant(owner, entryId, 2, {
        state: "granted",
        now,
        submissionOutcome: "pending",
      });
    }
    await repository.transitionGrant(owner, acknowledged, 3, {
      state: "granted",
      now,
      submissionOutcome: "acknowledged",
    });

    // When: the owner disconnects while only one submit has an unresolved result.
    expect(
      await repository.revokeConnection("other", connectionId, 5, "user_disconnect", now),
    ).toBe(false);
    expect(
      await repository.revokeConnection(owner.userId, connectionId, 5, "user_disconnect", now),
    ).toBe(true);
    expect(
      await repository.revokeConnection(owner.userId, connectionId, 6, "user_disconnect", now),
    ).toBe(false);

    // Then: only unresolved submission consumes with uncertainty; known outcomes are not rewritten as unknown.
    expect(await repository.getGrant(owner, unresolved)).toMatchObject({
      state: "consumed",
      errorCode: "SUBMISSION_UNKNOWN",
    });
    expect(await repository.getGrant(owner, acknowledged)).toMatchObject({
      state: "revoked",
      errorCode: "GRANT_GONE",
    });
    expect((await repository.getGrant(owner, pending))?.state).toBe("cancelled");
  });

  test("refuses expired intermediate steps and foreign audit references without exposing database errors", async () => {
    // Given: an approved grant has an immutable lifetime and another owner cannot reference it in an audit.
    const { repository } = setup();
    const entryId = await grant(repository, await connect(repository));
    await repository.transitionGrant(owner, entryId, 1, {
      state: "granted",
      now,
      expiresAt: "2026-12-02T12:05:00.000Z",
    });

    // When: a late fill step, a mismatched outcome or a foreign audit tries to change that state.
    expect(
      await repository.transitionGrant(owner, entryId, 2, {
        state: "granted",
        now: "2026-12-02T12:06:00.000Z",
        submissionOutcome: "pending",
      }),
    ).toBe(false);
    expect(
      await repository.transitionGrant(owner, entryId, 2, {
        state: "granted",
        now,
        submissionOutcome: "acknowledged",
      }),
    ).toBe(false);
    await expect(
      repository.transitionGrant(owner, entryId, 2, {
        state: "granted",
        now,
        errorCode: "UNKNOWN",
      } as never),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      repository.appendAudit("other", {
        eventRef: createAuditEventRef(),
        entryId,
        at: now,
        type: "request_created",
        outcome: "ok",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    // Then: expiry remains unchanged and ordinary terminal cleanup is still allowed.
    expect(
      await repository.transitionGrant(owner, entryId, 2, {
        state: "expired",
        now: "2026-12-02T12:06:00.000Z",
      }),
    ).toBe(true);
    expect((await repository.getGrant(owner, entryId))?.expiresAt).toBe("2026-12-02T12:05:00.000Z");
  });
});
