import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createConnectionId,
  createRecipientKey,
  hashBytes,
  MANAGED_DISCOVERY_PROFILE,
  managedScopeDigest,
  metadataBytes,
  openRecipient,
  parseDiscoveryAuthorization,
  SecretBytes,
  signMetadata,
} from "@salir/gbb-common/browser";

import { LocalKeyAuthority } from "../src/authority.ts";
import { serveAuthority } from "../src/cli.ts";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "gbb-discovery-policy-"));
  let time = 1760000000000;
  let authority = await LocalKeyAuthority.open({ directory, now: () => time });
  const user_id = "owner",
    connection_id = createConnectionId(time);
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: "ws://127.0.0.1:12345/ws",
    peer_fingerprint: "a".repeat(64),
  });
  provision.psk.zeroize();
  let enrollment_ref = "",
    generation = 0,
    receiver_epoch = "";
  let identity: SecretBytes;
  async function enroll() {
    const recipient = await createRecipientKey();
    receiver_epoch = crypto.randomUUID();
    const offer = {
      version: 1 as const,
      profile: "local-sealed-v1" as const,
      user_id,
      connection_id,
      receiver_epoch,
      recipient_public_key: recipient.publicKey,
      recipient_key_hash: hashBytes(Buffer.from(recipient.publicKey, "base64")),
      nonce: crypto.randomUUID(),
      build_id: "receiver-local-1",
    };
    const enrolled = await authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256: "b".repeat(64),
      controller_id: "controller-local",
    });
    enrollment_ref = enrolled.enrollment_ref;
    generation = enrolled.generation;
    const capsule = await authority.issueCapsule(enrollment_ref);
    const { sealed, ...binding } = capsule.body;
    const payload = await openRecipient(recipient, sealed, metadataBytes(binding));
    try {
      const value = payload.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
      identity?.zeroize();
      identity = SecretBytes.fromBytes(Buffer.from(value.relay_identity_seed, "base64"));
    } finally {
      payload.zeroize();
    }
    await authority.issueLease(enrollment_ref);
  }
  await enroll();
  function request(
    operation: "negotiate" | "search" | "release" = "search",
    operation_id = crypto.randomUUID(),
  ) {
    const scope = {
      user_id,
      connection_id,
      receiver_epoch,
      conversation_id: "c".repeat(128),
      agent_id: "a".repeat(128),
      browser_id: "b".repeat(128),
    };
    const body = {
      purpose: "gbb-discovery-check-v1",
      authority_id: authority.configuration.authority_id,
      user_id,
      connection_id,
      receiver_epoch,
      enrollment_ref,
      generation,
      peer_fingerprint: "a".repeat(64),
      profile: MANAGED_DISCOVERY_PROFILE,
      policy_revision: Math.max(1, revision),
      operation,
      operation_id,
      scope_digest: managedScopeDigest(scope),
      check_nonce: crypto.randomUUID(),
      operation_expires_at: time + 5000,
    } as const;
    return { body, signature: signMetadata(identity, body) };
  }
  let revision = 0;
  return {
    directory,
    user_id,
    connection_id,
    request,
    enroll,
    get authority() {
      return authority;
    },
    get ref() {
      return enrollment_ref;
    },
    get generation() {
      return generation;
    },
    now: () => time,
    advance: (delta: number) => {
      time += delta;
    },
    async policy(enabled: boolean) {
      const result = await authority.setDiscoveryPolicy({
        user_id,
        connection_id,
        profile: MANAGED_DISCOVERY_PROFILE,
        enabled,
        expected_revision: revision,
      });
      revision = result.revision;
      return result;
    },
    async reopen() {
      authority.close();
      authority = await LocalKeyAuthority.open({ directory, now: () => time });
    },
    async close() {
      identity.zeroize();
      authority.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("only trusted owner policy enables the specifically configured managed peer", async () => {
  // Given: a newly provisioned connection has no discovery profile or enabled policy.
  const f = await fixture();
  try {
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).resolves.toEqual({
      denied: "FEATURE_UNAVAILABLE",
    });

    // When: the owner explicitly enables the managed profile through management.
    await f.policy(true);
    const request = f.request();
    const result = await f.authority.authorizeDiscovery(f.ref, request);
    if ("denied" in result) throw new Error("TEST_AUTHORIZATION");
    const { purpose, ...expected } = request.body;
    expect(
      parseDiscoveryAuthorization(
        result,
        expected as never,
        f.authority.configuration.signing_public_key,
        f.now(),
      ).operation_id,
    ).toBe(request.body.operation_id);

    // Then: opt-out and policy compare-and-swap prevent new authorization without any initial waiting hour.
    await f.policy(false);
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).resolves.toEqual({
      denied: "FEATURE_DISABLED",
    });
    await expect(
      f.authority.setDiscoveryPolicy({
        user_id: "other",
        connection_id: f.connection_id,
        profile: MANAGED_DISCOVERY_PROFILE,
        enabled: true,
        expected_revision: 2,
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
    await expect(
      f.authority.setDiscoveryPolicy({
        user_id: f.user_id,
        connection_id: f.connection_id,
        profile: MANAGED_DISCOVERY_PROFILE,
        enabled: true,
        expected_revision: 1,
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    await f.close();
  }
});

test("rolling quota is atomic, retry-idempotent and independent of receiver context or restart", async () => {
  // Given: two independent authority handles share one owner connection's persistent ledger.
  const f = await fixture();
  let other: LocalKeyAuthority | undefined;
  try {
    await f.policy(true);
    other = await LocalKeyAuthority.open({ directory: f.directory, now: f.now });
    const first = f.request();

    // When: the same search is reauthorized with a fresh check and thirty distinct searches consume the window.
    const accepted = await f.authority.authorizeDiscovery(f.ref, first);
    expect("denied" in accepted).toBe(false);
    const repeated = f.request("search", first.body.operation_id);
    expect("denied" in (await other.authorizeDiscovery(f.ref, repeated))).toBe(false);
    const results = await Promise.all(
      Array.from({ length: 29 }, (_, i) =>
        (i % 2 ? f.authority : other!).authorizeDiscovery(f.ref, f.request()),
      ),
    );
    expect(results.every((result) => !("denied" in result))).toBe(true);
    await expect(other.authorizeDiscovery(f.ref, f.request())).resolves.toEqual({
      denied: "RATE_LIMITED",
    });
    other.close();
    other = undefined;
    await f.reopen();
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).resolves.toEqual({
      denied: "RATE_LIMITED",
    });

    // Then: re-enrollment cannot reset that count, but only expired attempts leave the rolling hour.
    f.advance(6000);
    await f.enroll();
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).resolves.toEqual({
      denied: "RATE_LIMITED",
    });
    f.advance(3600000);
    await f.enroll();
    expect("denied" in (await f.authority.authorizeDiscovery(f.ref, f.request()))).toBe(false);
  } finally {
    other?.close();
    await f.close();
  }
});

test("post-await reauthorization refuses stale policy, forged receiver checks and revoked epochs", async () => {
  // Given: a receiver has a pending search under one enabled policy revision.
  const f = await fixture();
  try {
    await f.policy(true);
    const old = f.request();
    await f.authority.authorizeDiscovery(f.ref, old);

    // When: its owner disables then re-enables discovery, or the host edits the receiver's challenge.
    await f.policy(false);
    await f.policy(true);
    await expect(f.authority.authorizeDiscovery(f.ref, old)).rejects.toThrow("AUTHORITY_DENIED");
    const request = f.request();
    await expect(
      f.authority.authorizeDiscovery(f.ref, {
        ...request,
        body: { ...request.body, check_nonce: crypto.randomUUID() },
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
    await f.authority.revoke(f.ref, f.generation);

    // Then: old authenticated metadata cannot resurrect a revoked connection or receiver epoch.
    await expect(f.authority.authorizeDiscovery(f.ref, request)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    await expect(f.policy(true)).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    await f.close();
  }
});

test("observed authority clock rollback irreversibly fences discovery rather than resetting its quota", async () => {
  // Given: a persistent independent authority has recorded a live authorization and quota attempt.
  const f = await fixture();
  try {
    await f.policy(true);
    await f.authority.authorizeDiscovery(f.ref, f.request());

    // When: the authority's own clock moves backwards, then appears healthy after reopening.
    f.advance(-1);
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    f.advance(3600001);
    await f.reopen();

    // Then: persisted rollback evidence continues to refuse discovery; no automatic recovery reenables it.
    await expect(f.policy(true)).rejects.toThrow("AUTHORITY_DENIED");
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).rejects.toThrow(
      "AUTHORITY_DENIED",
    );

    // And: other capacity checks cannot purge quota evidence after continuity has been lost.
    const provision = await f.authority.provision({
      user_id: f.user_id,
      connection_id: createConnectionId(f.now()),
      relay_url: "ws://127.0.0.1:12345/ws",
      peer_fingerprint: "b".repeat(64),
    });
    provision.psk.zeroize();
    const db = new Database(join(f.directory, "ledger.sqlite"), {
      readonly: true,
    });
    try {
      expect(db.query("SELECT count(*) AS count FROM discovery_attempt").get()).toEqual({
        count: 1,
      });
    } finally {
      db.close();
    }

    // And: defensive revocation remains available while discovery stays fenced.
    expect((await f.authority.revoke(f.ref, f.generation)).revoked).toBe(true);
  } finally {
    await f.close();
  }
});

test("the private authority socket forwards signed checks but cannot enable owner discovery policy", async () => {
  // Given: the controller can reach only the metadata socket, not the owner's management pipe.
  const f = await fixture();
  const socket = join(f.directory, "metadata.sock");
  const server = await serveAuthority(f.authority, socket);
  const post = (path: string, value: unknown) =>
    fetch("http://private.local" + path, {
      unix: socket,
      method: "POST",
      body: JSON.stringify(value),
    });
  try {
    // When: ordinary IPC attempts owner policy mutation or forwards a tampered receiver check.
    const mutation = await post("/discovery/policy", {
      user_id: f.user_id,
      connection_id: f.connection_id,
      enabled: true,
    });
    expect(mutation.status).toBe(404);
    await f.policy(true);
    const revision = await post("/discovery/revision", {
      user_id: f.user_id,
      connection_id: f.connection_id,
    });
    expect(revision.status).toBe(200);
    expect(((await revision.json()) as { revision: number }).revision).toBe(1);
    const request = f.request();
    const granted = await post("/discovery/authorize", { enrollment_ref: f.ref, request });

    // Then: only a real enrolled-receiver signature can produce the bound independent authorization.
    expect(granted.status).toBe(200);
    expect(((await granted.json()) as { body: { check_nonce: string } }).body.check_nonce).toBe(
      request.body.check_nonce,
    );
    const forged = await post("/discovery/authorize", {
      enrollment_ref: f.ref,
      request: { ...request, body: { ...request.body, check_nonce: crypto.randomUUID() } },
    });
    expect(forged.status).toBe(403);
  } finally {
    await server.stop();
    await f.close();
  }
});

test("discovery shares the authority total row cap without blocking exact retries or owner opt-out", async () => {
  // Given: the existing authority row budget includes retained lifecycle evidence and discovery state.
  const count = (db: Database) =>
    ["connections", "enrollments", "fill_witness", "discovery_policy", "discovery_attempt"].reduce(
      (total, table) =>
        total +
        (db.query(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count,
      0,
    );
  const fill = (db: Database, now: number) => {
    const missing = 10000 - count(db);
    const insert = db.query(
      "INSERT INTO connections(connection_id,user_id,pairing_ref,relay_url,peer_fingerprint,status,generation) VALUES(?,?,?,?,?,'revoked',1)",
    );
    db.transaction(() => {
      for (let i = 0; i < missing; i++)
        insert.run(
          createConnectionId(now),
          "retained-owner",
          crypto.randomUUID(),
          "ws://127.0.0.1:12345/ws",
          "a".repeat(64),
        );
    }).immediate();
  };
  const first = await fixture();
  const firstDb = new Database(join(first.directory, "ledger.sqlite"));
  try {
    fill(firstDb, first.now());

    // When: owner management tries to allocate a first discovery policy at the shared limit.
    await expect(first.policy(true)).rejects.toThrow("AUTHORITY_DENIED");

    // Then: no extra policy is allocated and retained tombstones remain present.
    expect(count(firstDb)).toBe(10000);
    expect(
      (firstDb.query("SELECT count(*) AS count FROM discovery_policy").get() as { count: number })
        .count,
    ).toBe(0);
  } finally {
    firstDb.close();
    await first.close();
  }

  const f = await fixture();
  const db = new Database(join(f.directory, "ledger.sqlite"));
  try {
    await f.policy(true);
    const original = f.request();
    expect("denied" in (await f.authority.authorizeDiscovery(f.ref, original))).toBe(false);
    fill(db, f.now());

    // When: the same reserved operation is reauthorized, then a different operation requests another row.
    const retried = await f.authority.authorizeDiscovery(
      f.ref,
      f.request("search", original.body.operation_id),
    );
    await expect(f.authority.authorizeDiscovery(f.ref, f.request())).rejects.toThrow(
      "AUTHORITY_DENIED",
    );

    // Then: exact retries remain idempotent and opting out does not require allocating or deleting evidence.
    expect("denied" in retried).toBe(false);
    expect(
      (db.query("SELECT count(*) AS count FROM discovery_attempt").get() as { count: number })
        .count,
    ).toBe(1);
    expect(count(db)).toBe(10000);
    expect((await f.policy(false)).revision).toBe(2);
    expect(count(db)).toBe(10000);
  } finally {
    db.close();
    await f.close();
  }
});

test("a connection provision paused for encryption cannot overtake the last discovery row allocation", async () => {
  // Given: another authority handle begins provisioning while exactly one shared row remains.
  const f = await fixture();
  const other = await LocalKeyAuthority.open({ directory: f.directory, now: f.now });
  const db = new Database(join(f.directory, "ledger.sqlite"));
  const count = () =>
    ["connections", "enrollments", "fill_witness", "discovery_policy", "discovery_attempt"].reduce(
      (n, table) =>
        n + (db.query(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count,
      0,
    );
  const missing = 9999 - count();
  const insert = db.query(
    "INSERT INTO connections(connection_id,user_id,pairing_ref,relay_url,peer_fingerprint,status,generation) VALUES(?,?,?,?,?,'revoked',1)",
  );
  db.transaction(() => {
    for (let i = 0; i < missing; i++)
      insert.run(
        createConnectionId(f.now()),
        "retained-owner",
        crypto.randomUUID(),
        "ws://127.0.0.1:12345/ws",
        "a".repeat(64),
      );
  }).immediate();
  let resume: () => void = () => {},
    reached: () => void = () => {},
    paused = false;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const spy = spyOn(crypto.subtle, "encrypt").mockImplementation(async (...args) => {
    if (!paused) {
      paused = true;
      reached();
      await gate;
    }
    return encrypt(...args);
  });
  let pending: Promise<string> | undefined;
  try {
    pending = other
      .provision({
        user_id: f.user_id,
        connection_id: createConnectionId(f.now()),
        relay_url: "ws://127.0.0.1:12345/ws",
        peer_fingerprint: "b".repeat(64),
      })
      .then(
        (value) => {
          value.psk.zeroize();
          return "allocated";
        },
        (error) =>
          error instanceof Error && error.message === "AUTHORITY_DENIED" ? "denied" : "unexpected",
      );
    await ready;

    // When: trusted discovery management commits the final row while provisioning awaits actual encryption.
    await f.policy(true);
    expect(count()).toBe(10000);
    resume();

    // Then: the later connection insert rechecks capacity transactionally and retains every existing row.
    expect(await pending).toBe("denied");
    expect(count()).toBe(10000);
  } finally {
    resume();
    await pending;
    spy.mockRestore();
    db.close();
    other.close();
    await f.close();
  }
});

for (const allocation of ["policy", "connection"] as const)
  test(`expired discovery reservations cannot permanently block a new ${allocation} at the total row cap`, async () => {
    // Given: the independent ledger is full of retained fences, one live reservation and expired reservations
    const f = await fixture();
    const db = new Database(join(f.directory, "ledger.sqlite"));
    const count = (table: string) =>
      (
        db.query(`SELECT count(*) AS count FROM ${table}`).get() as {
          count: number;
        }
      ).count;
    try {
      const attempt = db.query(
        "INSERT INTO discovery_attempt(operation_id,connection_id,user_id,receiver_epoch,generation,policy_revision,scope_digest,operation_expires_at,reserved_at) VALUES(?,?,?,?,?,?,?,?,?)",
      );
      const tombstone = db.query(
        "INSERT INTO connections(connection_id,user_id,pairing_ref,relay_url,peer_fingerprint,status,generation) VALUES(?,?,?,?,?,'revoked',1)",
      );
      db.transaction(() => {
        for (let i = 0; i < 151; i++) {
          const reserved = i === 150 ? f.now() : f.now() - 3600000;
          attempt.run(
            crypto.randomUUID(),
            f.connection_id,
            f.user_id,
            crypto.randomUUID(),
            f.generation,
            1,
            "a".repeat(64),
            reserved + 5000,
            reserved,
          );
        }
        const retained =
          10000 -
          [
            "connections",
            "enrollments",
            "fill_witness",
            "discovery_policy",
            "discovery_attempt",
          ].reduce((total, table) => total + count(table), 0);
        for (let i = 0; i < retained; i++)
          tombstone.run(
            createConnectionId(f.now()),
            "retained-owner",
            crypto.randomUUID(),
            "ws://127.0.0.1:12345/ws",
            "a".repeat(64),
          );
      }).immediate();
      const fences = count("connections");

      // When: owner management allocates a policy or provisions a different connection without running a search
      if (allocation === "policy") expect((await f.policy(true)).revision).toBe(1);
      else {
        const provision = await f.authority.provision({
          user_id: f.user_id,
          connection_id: createConnectionId(f.now()),
          relay_url: "ws://127.0.0.1:12345/ws",
          peer_fingerprint: "b".repeat(64),
        });
        provision.psk.zeroize();
      }

      // Then: bounded pruning reclaims only expired reservations and preserves irreversible connection evidence
      expect(count("discovery_attempt")).toBe(allocation === "policy" ? 51 : 1);
      expect(
        (
          db
            .query("SELECT count(*) AS count FROM discovery_attempt WHERE reserved_at>?")
            .get(f.now() - 3600000) as { count: number }
        ).count,
      ).toBe(1);
      expect(count("connections")).toBe(fences + Number(allocation === "connection"));
      expect(count("enrollments")).toBe(1);
    } finally {
      db.close();
      await f.close();
    }
  });
