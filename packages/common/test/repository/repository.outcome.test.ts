// Outcome test: repository writes retain metadata, isolate owners and atomically fence revoked sessions.
// outcome-flags: storage primitives do not activate credential providers or release credentials.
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

const databases: Database[] = [];
const now = "2026-12-02T12:00:00.000Z";
const owner = {
  userId: "owner",
  conversationId: "conversation",
  agentId: "agent",
  browserId: "browser",
};
const keys = {
  kmsKeyId: "regional-key",
  dekEnc: new Uint8Array([1]),
  remoteIdentityEnc: new Uint8Array([2]),
  noiseStateEnc: new Uint8Array([3]),
};

function setup(authority: "active" | "revoked" | "unknown" = "active") {
  const client = new Database(":memory:");
  databases.push(client);
  client.exec("PRAGMA foreign_keys = ON");
  const db = drizzle(client);
  migrateSqlite(db, resolve(import.meta.dir, "../../../../migrations"));
  const queries: string[] = [];
  const repository = createSqliteRepository(
    drizzle(client, {
      logger: {
        logQuery(query) {
          queries.push(query);
        },
      },
    }),
    {
      revocations: {
        async status() {
          return authority;
        },
      },
    },
  );
  return { client, repository, queries };
}

async function connected(repository: ReturnType<typeof setup>["repository"]) {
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
    { state: "connected", peerFingerprint: "a".repeat(64), now },
    keys,
  );
  return connectionId;
}

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe("SQLite repository outcome", () => {
  test("stores paired metadata, commits approved grants with their notifications, and removes live keys on revoke", async () => {
    // Given: an owner has a paired connection and a pending login grant.
    const { repository, queries } = setup();
    const connectionId = await connected(repository);
    const entryId = createGrantId();
    await repository.createGrant(owner, {
      entryId,
      requestId: createRequestId(),
      connectionId,
      websiteOrigin: "https://example.test",
      reason: "Sign in",
      protoRequestId: "protocol-1",
      now,
    });

    // When: approval changes the grant and then the owner revokes the connection.
    expect(
      await repository.transitionGrant(owner, entryId, 1, {
        state: "granted",
        expiresAt: "2026-12-02T12:05:00.000Z",
        now,
      }),
    ).toBe(true);
    expect((await repository.pendingNotifications(owner)).map((row) => row.state)).toEqual([
      "granted",
    ]);
    expect(
      await repository.revokeConnection(owner.userId, connectionId, 2, "user_disconnect", now),
    ).toBe(true);

    // Then: metadata remains owner-readable, secrets are gone, and each state change has an outbox record.
    expect((await repository.getConnection(owner.userId, connectionId))?.state).toBe("revoked");
    expect(await repository.readKeyMaterial(owner.userId, connectionId)).toBeNull();
    expect((await repository.getGrant(owner, entryId))?.state).toBe("revoked");
    expect((await repository.pendingNotifications(owner)).map((row) => row.state)).toEqual([
      "revoked",
      "revoked",
    ]);

    // And: metadata SQL uses explicit projections and parameter binding.
    expect(queries.some((query) => /select\s+\*/i.test(query))).toBe(false);
    expect(queries.some((query) => query.includes("?"))).toBe(true);
    expect(queries.some((query) => query.includes(owner.userId))).toBe(false);
  });

  test("stale connection and grant writers cannot change keys or append a notification", async () => {
    // Given: one writer already owns the next connection version and grant revision.
    const { repository, client } = setup();
    const connectionId = await connected(repository);
    const entryId = createGrantId();
    await repository.createGrant(owner, {
      entryId,
      requestId: createRequestId(),
      connectionId,
      websiteOrigin: "https://example.test",
      reason: "Sign in",
      protoRequestId: "protocol-2",
      now,
    });
    expect(await repository.transitionGrant(owner, entryId, 1, { state: "denied", now })).toBe(
      true,
    );

    // When: a stale writer tries to replace Noise state and approve the denied grant.
    expect(
      await repository.updateConnection(
        owner.userId,
        connectionId,
        1,
        { state: "connected", now },
        { ...keys, noiseStateEnc: new Uint8Array([99]) },
      ),
    ).toBe(false);
    expect(await repository.transitionGrant(owner, entryId, 1, { state: "granted", now })).toBe(
      false,
    );

    // Then: the winning key and terminal grant survive with exactly one event.
    expect((await repository.readKeyMaterial(owner.userId, connectionId))?.noiseStateEnc).toEqual(
      new Uint8Array([3]),
    );
    expect((await repository.getGrant(owner, entryId))?.state).toBe("denied");
    expect(client.query("SELECT count(*) AS count FROM credential_notification").get()).toEqual({
      count: 1,
    });
  });

  test("conceals other owners and refuses unknown runtime fields", async () => {
    // Given: a connection belongs to another authenticated owner.
    const { repository } = setup();
    const connectionId = await connected(repository);

    // When: a different owner tries to read or mutate it and a caller supplies plaintext fields.
    expect(await repository.getConnection("other", connectionId)).toBeNull();
    expect(
      await repository.updateConnection("other", connectionId, 2, { state: "degraded", now }),
    ).toBe(false);
    await expect(
      repository.createConnection(owner.userId, {
        connectionId: createConnectionId(),
        label: "Other",
        relayUrl: "wss://relay.example.test",
        now,
        password: "CANARY",
      } as never),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    // Then: the owner's original connection is unchanged and no foreign key material is returned.
    expect((await repository.getConnection(owner.userId, connectionId))?.state).toBe("connected");
    expect(await repository.readKeyMaterial("other", connectionId)).toBeNull();
  });
});
