import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createConnectionId,
  createRecipientKey,
  metadataBytes,
  NoiseTransport,
  openRecipient,
  type ReceiverEnrollmentOffer,
  sealRecipient,
  SecretBytes,
  signMetadata,
  verifyMetadata,
} from "@salir/gbb-common/browser";

import { LocalKeyAuthority } from "../src/authority.ts";
import { serveAuthority } from "../src/cli.ts";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "gbb-local-authority-"));
  let time = 1760000000000;
  const authority = await LocalKeyAuthority.open({ directory, now: () => time });
  const connection_id = createConnectionId(time),
    user_id = "owner-a";
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: "ws://127.0.0.1:12345/ws",
    peer_fingerprint: "a".repeat(64),
  });
  const recipient = await createRecipientKey();
  const offer: ReceiverEnrollmentOffer = {
    version: 1,
    profile: "local-sealed-v1",
    user_id,
    connection_id,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
    recipient_key_hash: digest(Buffer.from(recipient.publicKey, "base64")),
    nonce: crypto.randomUUID(),
    build_id: "receiver-local-1",
  };
  const enroll = () =>
    authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256: "b".repeat(64),
      controller_id: "controller-a",
    });
  return {
    directory,
    authority,
    user_id,
    connection_id,
    provision,
    recipient,
    offer,
    enroll,
    advance: (ms: number) => {
      time += ms;
    },
    now: () => time,
    cleanup: async () => {
      provision.psk.zeroize();
      authority.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("enrolls only independently approved matching recipients and seals randomized pairing material", async () => {
  // Given: management provisioned one owner, while the controller knows no enrollment authority
  const f = await fixture();
  try {
    await expect(
      f.authority.enroll({
        pairing_ref: f.provision.pairing_ref,
        offer: { ...f.offer, user_id: "owner-b" },
        artifact_sha256: "b".repeat(64),
        controller_id: "controller-a",
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
    const enrolled = await f.enroll();

    // When: the controller requests the context-bound capsule twice
    const capsule = await f.authority.issueCapsule(enrolled.enrollment_ref);
    const repeated = await f.authority.issueCapsule(enrolled.enrollment_ref);
    const { sealed, ...binding } = capsule.body;
    const plaintext = await openRecipient(f.recipient, sealed, metadataBytes(binding));
    try {
      const payload = plaintext.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));

      // Then: only the enrolled receiver decrypts, and no secret appears in public capsule metadata
      expect(
        verifyMetadata(
          f.authority.configuration.signing_public_key,
          capsule.body,
          capsule.signature,
        ),
      ).toBe(true);
      expect(repeated).toEqual(capsule);
      expect(capsule.body.nonce).toBe(f.offer.nonce);
      expect(capsule.body.state_seq).toBe(0);
      expect(f.provision.psk.expose((bytes) => b64(bytes) === payload.psk)).toBe(true);
      expect(Buffer.from(payload.relay_identity_seed, "base64").length).toBe(32);
      expect(JSON.stringify(capsule).includes(payload.psk)).toBe(false);
      expect(
        (await readFile(join(f.directory, "ledger.sqlite"))).includes(Buffer.from(payload.psk)),
      ).toBe(false);
    } finally {
      plaintext.zeroize();
    }
    await expect(f.enroll()).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    await f.cleanup();
  }
});

test("checkpoints atomically retire the PSK and recover only committed Noise state into a fresh epoch", async () => {
  // Given: one independently enrolled receiver has consumed its sealed pairing capsule
  const f = await fixture();
  try {
    const enrolled = await f.enroll(),
      capsule = await f.authority.issueCapsule(enrolled.enrollment_ref);
    const { sealed, ...binding } = capsule.body;
    const plaintext = await openRecipient(f.recipient, sealed, metadataBytes(binding));
    const seed = plaintext.expose((bytes) =>
      SecretBytes.fromBytes(
        Buffer.from(JSON.parse(new TextDecoder().decode(bytes)).relay_identity_seed, "base64"),
      ),
    );
    plaintext.zeroize();
    const send = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32))),
      receive = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const transport = new NoiseTransport(send, receive, { now: () => Math.floor(f.now() / 1000) });
    send.zeroize();
    receive.zeroize();
    const state = transport.saveState();
    transport.zeroize();
    const fields = {
      enrollment_ref: enrolled.enrollment_ref,
      receiver_epoch: f.offer.receiver_epoch,
      generation: enrolled.generation,
      state_seq: 1,
      nonce: f.offer.nonce,
    };
    try {
      const body = {
        ...fields,
        sealed: await sealRecipient(
          f.authority.configuration.sealing_public_key,
          state,
          metadataBytes(fields),
        ),
      };
      const submission = { ...body, signature: signMetadata(seed, body) };

      // When: a signed checkpoint and its exact retry reach the authority before a receiver replacement
      const ack = await f.authority.checkpoint(submission);
      expect(await f.authority.checkpoint(submission)).toEqual(ack);
      expect(
        verifyMetadata(f.authority.configuration.signing_public_key, ack.body, ack.signature),
      ).toBe(true);
      const lease = await f.authority.issueLease(enrolled.enrollment_ref);
      const recipient = await createRecipientKey();
      const offer = {
        ...f.offer,
        receiver_epoch: crypto.randomUUID(),
        recipient_public_key: recipient.publicKey,
        recipient_key_hash: digest(Buffer.from(recipient.publicKey, "base64")),
        nonce: crypto.randomUUID(),
      };
      await expect(
        f.authority.enroll({
          pairing_ref: f.provision.pairing_ref,
          offer,
          artifact_sha256: "b".repeat(64),
          controller_id: "controller-a",
        }),
      ).rejects.toThrow("AUTHORITY_DENIED");
      f.advance(5001);
      const next = await f.authority.enroll({
        pairing_ref: f.provision.pairing_ref,
        offer,
        artifact_sha256: "b".repeat(64),
        controller_id: "controller-a",
      });
      const recovery = await f.authority.issueCapsule(next.enrollment_ref);
      const { sealed: recoverSealed, ...recoverBinding } = recovery.body;
      const recovered = await openRecipient(
        recipient,
        recoverSealed,
        metadataBytes(recoverBinding),
      );
      try {
        const payload = recovered.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));

        // Then: old authority is fenced, recovery contains no PSK and preserves checkpoint sequence
        expect(next.generation).toBeGreaterThan(enrolled.generation);
        expect(recovery.body.purpose).toBe("recover");
        expect(recovery.body.state_seq).toBe(1);
        expect(payload.psk === undefined).toBe(true);
        expect(state.expose((bytes) => b64(bytes) === payload.noise_state)).toBe(true);
        expect(lease.body.expires_at - lease.body.issued_at).toBeLessThanOrEqual(5000);
        await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
          "AUTHORITY_DENIED",
        );
        await expect(f.authority.checkpoint({ ...submission, state_seq: 0 })).rejects.toThrow(
          "AUTHORITY_DENIED",
        );
      } finally {
        recovered.zeroize();
      }
    } finally {
      state.zeroize();
      seed.zeroize();
    }
  } finally {
    await f.cleanup();
  }
});

test("persists revocation generations and lease sequences across reopen and refuses clock rollback", async () => {
  // Given: an active independent ledger has issued a live permit
  const f = await fixture();
  let reopened: LocalKeyAuthority | undefined;
  try {
    const enrolled = await f.enroll();
    const first = await f.authority.issueLease(enrolled.enrollment_ref);
    f.authority.close();
    reopened = await LocalKeyAuthority.open({ directory: f.directory, now: f.now });

    // When: the process restarts, renews and then revokes that enrollment
    const second = await reopened.issueLease(enrolled.enrollment_ref);
    expect(second.body.lease_seq).toBeGreaterThan(first.body.lease_seq);
    f.advance(-1);
    await expect(reopened.issueLease(enrolled.enrollment_ref)).rejects.toThrow("AUTHORITY_DENIED");
    f.advance(2);
    const revoked = await reopened.revoke(enrolled.enrollment_ref, enrolled.generation);
    reopened.close();
    reopened = await LocalKeyAuthority.open({ directory: f.directory, now: f.now });

    // Then: neither a lease nor capsule can restore the old epoch after a snapshot-independent restart
    expect(await reopened.status(f.user_id, f.connection_id)).toBe("revoked");
    expect(revoked.generation).toBeGreaterThan(enrolled.generation);
    await expect(reopened.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    await expect(reopened.issueLease(enrolled.enrollment_ref)).rejects.toThrow("AUTHORITY_DENIED");
    expect(await reopened.status("another-owner", f.connection_id)).toBe("unknown");
  } finally {
    reopened?.close();
    await f.cleanup();
  }
});

test("an expired live-use epoch cannot be renewed without a new management enrollment", async () => {
  // Given: a live-use permit has reached its original five-second deadline
  const f = await fixture();
  try {
    const enrolled = await f.enroll();
    await f.authority.issueLease(enrolled.enrollment_ref);
    f.advance(5000);

    // When: an old controller asks to renew authority after that deadline
    await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );

    // Then: independently enrolling a fresh epoch permits a new strictly increasing lease
    const recipient = await createRecipientKey();
    const next = await f.authority.enroll({
      pairing_ref: f.provision.pairing_ref,
      offer: {
        ...f.offer,
        receiver_epoch: crypto.randomUUID(),
        nonce: crypto.randomUUID(),
        recipient_public_key: recipient.publicKey,
        recipient_key_hash: digest(Buffer.from(recipient.publicKey, "base64")),
      },
      artifact_sha256: "b".repeat(64),
      controller_id: "controller-a",
    });
    expect((await f.authority.issueLease(next.enrollment_ref)).body.generation).toBe(
      next.generation,
    );
  } finally {
    await f.cleanup();
  }
});

test("malformed ownership, recipient bindings and expired capsules fail without leaking input", async () => {
  // Given: one management-provisioned connection and a receiver public offer
  const f = await fixture();
  try {
    for (const offer of [
      { ...f.offer, recipient_key_hash: "f".repeat(64) },
      { ...f.offer, nonce: [f.offer.nonce] },
      { ...f.offer, recipient_public_key: "AQ==" },
      { ...f.offer, build_id: { label: "untrusted" } },
      { ...f.offer, extra: "untrusted" },
    ]) {
      // When: management receives a malformed or mismatched enrollment
      await expect(
        f.authority.enroll({
          pairing_ref: f.provision.pairing_ref,
          offer: offer as ReceiverEnrollmentOffer,
          artifact_sha256: "b".repeat(64),
          controller_id: "controller-a",
        }),
      ).rejects.toThrow("AUTHORITY_DENIED");
    }
    const enrolled = await f.enroll(),
      capsule = await f.authority.issueCapsule(enrolled.enrollment_ref);
    const foreign = await createRecipientKey();
    const { sealed, ...binding } = capsule.body;
    await expect(openRecipient(foreign, sealed, metadataBytes(binding))).rejects.toThrow();
    f.advance(30000);

    // Then: expiry and closed authority never mint replacements for the consumed enrollment
    await expect(f.authority.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    f.authority.close();
    await expect(f.authority.status(f.user_id, f.connection_id)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
  } finally {
    await f.cleanup();
  }
});

test("refuses production authority construction and never replaces an unreadable independent root", async () => {
  // Given: a local-only authority cannot authorize a production deployment
  const directory = await mkdtemp(join(tmpdir(), "gbb-local-authority-gate-"));
  const prior = process.env.APP_ENV;
  let accidental: LocalKeyAuthority | undefined;
  try {
    process.env.APP_ENV = "production";

    // When: an application attempts to open the local implementation under production settings
    await expect(
      LocalKeyAuthority.open({ directory }).then((value) => {
        accidental = value;
        return value;
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    accidental?.close();
    if (prior === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = prior;
    await rm(directory, { recursive: true, force: true });
  }
  const f = await fixture();
  try {
    f.authority.close();
    const changed = crypto.getRandomValues(new Uint8Array(32));
    await writeFile(join(f.directory, "root.key"), changed);

    // Then: corrupt root material fails closed and is preserved for reviewed recovery
    await expect(LocalKeyAuthority.open({ directory: f.directory })).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    expect(
      Buffer.from(await readFile(join(f.directory, "root.key"))).equals(Buffer.from(changed)),
    ).toBe(true);
    await rm(join(f.directory, "root.key"));
    await expect(LocalKeyAuthority.open({ directory: f.directory })).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
  } finally {
    await f.cleanup();
  }
});

async function checkpointFixture(
  f: Awaited<ReturnType<typeof fixture>>,
  enrollment_ref: string,
  generation: number,
) {
  const capsule = await f.authority.issueCapsule(enrollment_ref);
  const { sealed, ...binding } = capsule.body;
  const payload = await openRecipient(f.recipient, sealed, metadataBytes(binding));
  const seed = payload.expose((bytes) =>
    SecretBytes.fromBytes(
      Buffer.from(JSON.parse(new TextDecoder().decode(bytes)).relay_identity_seed, "base64"),
    ),
  );
  payload.zeroize();
  const send = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32))),
    receive = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const transport = new NoiseTransport(send, receive, { now: () => Math.floor(f.now() / 1000) });
  send.zeroize();
  receive.zeroize();
  const state = transport.saveState();
  transport.zeroize();
  const fields = {
    enrollment_ref,
    receiver_epoch: f.offer.receiver_epoch,
    generation,
    state_seq: 1,
    nonce: f.offer.nonce,
  };
  async function submission(material: SecretBytes = state) {
    const body = {
      ...fields,
      sealed: await sealRecipient(
        f.authority.configuration.sealing_public_key,
        material,
        metadataBytes(fields),
      ),
    };
    return { ...body, signature: signMetadata(seed, body) };
  }
  return {
    submission,
    cleanup: () => {
      state.zeroize();
      seed.zeroize();
    },
  };
}

test("revocation retains only encrypted cleanup state and requires an independent acknowledgment before erasing it", async () => {
  // Given: the receiver has committed a checkpoint with persisted PSK atomically retired
  const f = await fixture();
  let reopened: LocalKeyAuthority | undefined;
  try {
    const enrolled = await f.enroll(),
      checkpoint = await checkpointFixture(f, enrolled.enrollment_ref, enrolled.generation);
    try {
      await f.authority.checkpoint(await checkpoint.submission());
    } finally {
      checkpoint.cleanup();
    }
    const db = new Database(join(f.directory, "ledger.sqlite"), { readonly: true });
    try {
      expect((db.query("SELECT psk FROM connections").get() as { psk: null }).psk).toBeNull();
      expect(
        (db.query("SELECT capsule FROM enrollments").get() as { capsule: null }).capsule === null,
      ).toBe(true);
    } finally {
      db.close();
    }
    await expect(f.authority.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );

    // When: revocation fences live use before remote cleanup can be acknowledged
    const revoked = await f.authority.revoke(enrolled.enrollment_ref, enrolled.generation);
    expect(revoked.cleanup_pending).toBe(true);
    await expect(
      f.authority.confirmCleanup(enrolled.enrollment_ref, revoked.generation),
    ).rejects.toThrow("AUTHORITY_DENIED");
    await expect(f.authority.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    f.authority.close();
    reopened = await LocalKeyAuthority.open({
      directory: f.directory,
      now: f.now,
      cleanupAcknowledged: async () => true,
    });
    await expect(
      reopened.confirmCleanup(enrolled.enrollment_ref, enrolled.generation),
    ).rejects.toThrow("AUTHORITY_DENIED");

    // Then: only the trusted cleanup port erases the terminal blob; live authority stays revoked
    expect(await reopened.confirmCleanup(enrolled.enrollment_ref, revoked.generation)).toEqual({
      cleanup_pending: false,
    });
    const retired = new Database(join(f.directory, "ledger.sqlite"), { readonly: true });
    try {
      expect(
        (retired.query("SELECT cleanup_cipher FROM enrollments").get() as { cleanup_cipher: null })
          .cleanup_cipher,
      ).toBeNull();
      expect(
        (
          retired.query("SELECT identity,noise FROM connections").get() as {
            identity: null;
            noise: null;
          }
        ).identity,
      ).toBeNull();
    } finally {
      retired.close();
    }
    expect(await reopened.status(f.user_id, f.connection_id)).toBe("revoked");
  } finally {
    reopened?.close();
    await f.cleanup();
  }
});

test("rejects forged, foreign, invalid-state and conflicting checkpoints before changing committed state", async () => {
  // Given: an enrolled receiver can sign its own context-bound Noise-state checkpoints
  const f = await fixture();
  try {
    const enrolled = await f.enroll(),
      checkpoint = await checkpointFixture(f, enrolled.enrollment_ref, enrolled.generation);
    try {
      const valid = await checkpoint.submission();

      // When: signatures, ownership metadata or plaintext state are altered
      for (const value of [
        { ...valid, signature: Buffer.alloc(64).toString("base64") },
        { ...valid, receiver_epoch: crypto.randomUUID() },
        { ...valid, nonce: crypto.randomUUID() },
        { ...valid, generation: [enrolled.generation] },
        { ...valid, extra: true },
      ])
        await expect(f.authority.checkpoint(value as typeof valid)).rejects.toThrow(
          "AUTHORITY_DENIED",
        );
      const invalid = SecretBytes.fromUtf8("invalid Noise state");
      try {
        await expect(f.authority.checkpoint(await checkpoint.submission(invalid))).rejects.toThrow(
          "AUTHORITY_DENIED",
        );
      } finally {
        invalid.zeroize();
      }

      // Then: the valid checkpoint still commits exactly once and an old payload cannot gain a new identity
      const ack = await f.authority.checkpoint(valid);
      expect(await f.authority.checkpoint(valid)).toEqual(ack);
      f.advance(30000);
      await expect(f.authority.checkpoint(valid)).rejects.toThrow("AUTHORITY_DENIED");
    } finally {
      checkpoint.cleanup();
    }
  } finally {
    await f.cleanup();
  }
});

test("fresh management reprovision after revoke retains generation and never reuses revoked pairing material", async () => {
  // Given: one independently enrolled pairing has been revoked
  const f = await fixture();
  try {
    const enrollment = await f.enroll(),
      revoked = await f.authority.revoke(enrollment.enrollment_ref, enrollment.generation);

    // When: management explicitly provisions a replacement pairing
    const next = await f.authority.provision({
      user_id: f.user_id,
      connection_id: f.connection_id,
      relay_url: "ws://127.0.0.1:12345/ws",
      peer_fingerprint: "a".repeat(64),
    });
    try {
      const nextOffer = {
        ...f.offer,
        receiver_epoch: crypto.randomUUID(),
        nonce: crypto.randomUUID(),
      };
      const enrolled = await f.authority.enroll({
        pairing_ref: next.pairing_ref,
        offer: nextOffer,
        artifact_sha256: "b".repeat(64),
        controller_id: "controller-a",
      });

      // Then: generation increases and old keys, pairing references and owner substitutions never reactivate
      expect(enrolled.generation).toBeGreaterThan(revoked.generation);
      expect(next.pairing_ref).not.toBe(f.provision.pairing_ref);
      expect(
        next.psk.expose((bytes) =>
          f.provision.psk.expose((old) => Buffer.from(bytes).equals(Buffer.from(old))),
        ),
      ).toBe(false);
      await expect(
        f.authority.enroll({
          pairing_ref: f.provision.pairing_ref,
          offer: { ...nextOffer, nonce: crypto.randomUUID(), receiver_epoch: crypto.randomUUID() },
          artifact_sha256: "b".repeat(64),
          controller_id: "controller-a",
        }),
      ).rejects.toThrow("AUTHORITY_DENIED");
      await expect(
        f.authority.provision({
          user_id: "owner-b",
          connection_id: f.connection_id,
          relay_url: "ws://127.0.0.1:12345/ws",
          peer_fingerprint: "a".repeat(64),
        }),
      ).rejects.toThrow("AUTHORITY_DENIED");
    } finally {
      next.psk.zeroize();
    }
  } finally {
    await f.cleanup();
  }
});

test("revocation remains available during clock rollback and an exact retry preserves its terminal result", async () => {
  // Given: an active enrollment already has a short live-use lease and the host clock moves backward
  const f = await fixture();
  try {
    const enrolled = await f.enroll();
    await f.authority.issueLease(enrolled.enrollment_ref);
    f.advance(-1000);

    // When: the owner revokes rather than asking to mint new authority
    const first = await f.authority.revoke(enrolled.enrollment_ref, enrolled.generation);

    // Then: defensive cleanup succeeds and a lost acknowledgment can be retried without advancing generation
    expect(await f.authority.revoke(enrolled.enrollment_ref, enrolled.generation)).toEqual(first);
    expect(await f.authority.status(f.user_id, f.connection_id)).toBe("revoked");
    await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
  } finally {
    await f.cleanup();
  }
});

test("corrupted independent clock metadata cannot silently reset the rollback fence", async () => {
  // Given: a live independent ledger contains an unreadable or noncanonical persisted clock
  const f = await fixture();
  try {
    const enrolled = await f.enroll();
    const db = new Database(join(f.directory, "ledger.sqlite"));
    try {
      for (const invalid of ["NaN", "-1", "1e3", "0001", "9007199254740992"]) {
        db.query("UPDATE metadata SET value=? WHERE name='clock'").run(
          new TextEncoder().encode(invalid),
        );

        // When: a controller asks to mint new authority against that broken checkpoint
        await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
          "AUTHORITY_DENIED",
        );

        // Then: the invalid evidence is preserved for reviewed recovery rather than overwritten
        expect(
          new TextDecoder().decode(
            (
              db.query("SELECT value FROM metadata WHERE name='clock'").get() as {
                value: Uint8Array;
              }
            ).value,
          ),
        ).toBe(invalid);
      }
    } finally {
      db.close();
    }
  } finally {
    await f.cleanup();
  }
});

test("failed encrypted-state reads wipe every already-opened owned secret", async () => {
  // Given: the independent ledger has a readable identity followed by corrupted encrypted key state
  const f = await fixture();
  const opened: SecretBytes[] = [];
  let observing: ReturnType<typeof spyOn> | undefined;
  try {
    const enrolled = await f.enroll();
    const db = new Database(join(f.directory, "ledger.sqlite"));
    try {
      db.query("UPDATE connections SET psk=? WHERE connection_id=?").run(
        new Uint8Array([0]),
        f.connection_id,
      );
    } finally {
      db.close();
    }
    const original = SecretBytes.fromBytes;
    observing = spyOn(SecretBytes, "fromBytes").mockImplementation((bytes) => {
      const secret = original(bytes);
      opened.push(secret);
      return secret;
    });

    // When: capsule issuance encounters the unreadable second blob
    await expect(f.authority.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );

    // Then: the failed operation explicitly wipes its owned buffers without exposing their values
    expect(opened.length > 0).toBe(true);
    expect(opened.every((secret) => secret.isZeroized)).toBe(true);
  } finally {
    observing?.mockRestore();
    for (const secret of opened) secret.zeroize();
    await f.cleanup();
  }
});

test("corrupted encrypted cleanup state and clock cannot prevent terminal revocation", async () => {
  // Given: a checkpointed connection has unreadable cleanup sources and a corrupted issuance clock
  const f = await fixture();
  try {
    const enrolled = await f.enroll();
    const checkpoint = await checkpointFixture(f, enrolled.enrollment_ref, enrolled.generation);
    try {
      await f.authority.checkpoint(await checkpoint.submission());
    } finally {
      checkpoint.cleanup();
    }
    const db = new Database(join(f.directory, "ledger.sqlite"));
    try {
      const source = db.query("SELECT identity,noise FROM connections").get() as {
        identity: Uint8Array;
        noise: Uint8Array;
      };
      source.identity[source.identity.length - 1]! ^= 255;
      source.noise[source.noise.length - 1]! ^= 255;
      db.query("UPDATE connections SET identity=?,noise=?").run(source.identity, source.noise);
      db.query("UPDATE metadata SET value=? WHERE name='clock'").run(
        new TextEncoder().encode("NaN"),
      );
      await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
        "AUTHORITY_DENIED",
      );

      // When: management revokes without attempting to open broken cleanup material
      const result = await f.authority.revoke(enrolled.enrollment_ref, enrolled.generation);

      // Then: live issuance is fenced, while the original encrypted evidence retains its context
      expect(result.cleanup_pending).toBe(true);
      expect(await f.authority.status(f.user_id, f.connection_id)).toBe("revoked");
      await expect(f.authority.issueLease(enrolled.enrollment_ref)).rejects.toThrow(
        "AUTHORITY_DENIED",
      );
      await expect(f.authority.issueCapsule(enrolled.enrollment_ref)).rejects.toThrow(
        "AUTHORITY_DENIED",
      );
      await expect(f.enroll()).rejects.toThrow("AUTHORITY_DENIED");
      await expect(
        f.authority.confirmCleanup(enrolled.enrollment_ref, result.generation),
      ).rejects.toThrow("AUTHORITY_DENIED");
      const terminal = db
        .query("SELECT cleanup_cipher FROM enrollments WHERE enrollment_ref=?")
        .get(enrolled.enrollment_ref) as { cleanup_cipher: Uint8Array };
      const evidence = JSON.parse(new TextDecoder().decode(terminal.cleanup_cipher));
      expect(evidence).toMatchObject({
        version: 1,
        purpose: "cleanup_only",
        user_id: f.user_id,
        connection_id: f.connection_id,
        enrollment_ref: enrolled.enrollment_ref,
        receiver_epoch: f.offer.receiver_epoch,
        generation: enrolled.generation,
        revoked_generation: result.generation,
        source_integrity: "unverified",
      });
      expect(evidence.identity.aad).toBe(f.connection_id + ":identity");
      expect(evidence.noise.aad).toBe(f.connection_id + ":noise");
      expect(evidence.identity.ciphertext === b64(source.identity)).toBe(true);
      expect(evidence.noise.ciphertext === b64(source.noise)).toBe(true);
      const live = db.query("SELECT psk,identity,noise FROM connections").get() as Record<
        string,
        unknown
      >;
      expect(Object.values(live).every((value) => value === null)).toBe(true);
    } finally {
      db.close();
    }
  } finally {
    await f.cleanup();
  }
});

test("refuses an authority socket reached through a symlinked ancestor", async () => {
  // Given: a private socket directory is reachable through an alias controlled by the caller
  const f = await fixture();
  let server: Awaited<ReturnType<typeof serveAuthority>> | undefined;
  try {
    await mkdir(join(f.directory, "private"), { mode: 0o700 });
    await symlink(f.directory, join(f.directory, "alias"));

    // When: the authority tries to bind through the aliased path
    await expect(
      serveAuthority(f.authority, join(f.directory, "alias", "private", "authority.sock")).then(
        (value) => {
          server = value;
          return value;
        },
      ),
    ).rejects.toThrow("PRIVATE_PARENT_REQUIRED");

    // Then: no controller socket is created at the unverified real location
    expect(
      await lstat(join(f.directory, "private", "authority.sock")).catch(() => null),
    ).toBeNull();
  } finally {
    await server?.stop();
    await f.cleanup();
  }
});
