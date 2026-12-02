import { expect, test } from "bun:test";

import {
  createConnectionId,
  createGrantId,
  createRecipientKey,
  publicSigningKey,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { receiverFixture } from "./fixture.ts";

test("prepares an owner-bound public enrollment offer under immutable authority roots", async () => {
  // Given: an independently built local receiver with pinned authority public keys.
  const seed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const authorityKey = await createRecipientKey();
  const authority = {
    authority_id: "a".repeat(64),
    signing_public_key: publicSigningKey(seed),
    sealing_public_key: authorityKey.publicKey,
  };
  const fixture = receiverFixture("delay", {
    receiver: { authority, buildId: "receiver-local-1" },
  });
  const connection = createConnectionId();
  try {
    // When: the trusted owner starts enrollment without passing key material or a replacement authority.
    const offer = await fixture.receiver.dispatch({
      operation: "prepareEnrollment",
      profile: "local-sealed-v1",
      user_id: "owner-a",
      connection_id: connection,
    });

    // Then: the controller receives only the public key offer and cannot turn that into self-enrollment.
    expect(offer).toMatchObject({
      ok: true,
      offer: {
        version: 1,
        profile: "local-sealed-v1",
        user_id: "owner-a",
        connection_id: connection,
        build_id: "receiver-local-1",
      },
    });
    expect((offer.offer as { recipient_key_hash: string }).recipient_key_hash).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(JSON.stringify(offer)).not.toContain("privateKey");
    expect(
      await fixture.receiver.dispatch({ operation: "enroll", offer: offer.offer }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(
      await fixture.receiver.dispatch({
        operation: "prepareEnrollment",
        profile: "production",
        user_id: "owner-a",
        connection_id: connection,
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(
      await fixture.receiver.dispatch({
        operation: "prepareEnrollment",
        profile: "local-sealed-v1",
        user_id: "owner-a",
        connection_id: connection,
        authority,
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
  } finally {
    fixture.stop();
    seed.zeroize();
  }
});

test("receives randomized sealed keys and withholds grants until encrypted checkpoint acknowledgment", async () => {
  // Given: independently generated authority and pairing keys, with no plaintext key on the controller API.
  const { metadataBytes, sealRecipient, signMetadata, openRecipient } =
    await import("@salir/gbb-common/browser");
  const authoritySeed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const authorityKey = await createRecipientKey();
  const psk = crypto.getRandomValues(new Uint8Array(32));
  const identity = crypto.getRandomValues(new Uint8Array(32));
  const fixture = receiverFixture("approve", {
    psk,
    receiver: {
      authority: {
        authority_id: "a".repeat(64),
        signing_public_key: publicSigningKey(authoritySeed),
        sealing_public_key: authorityKey.publicKey,
      },
      buildId: "receiver-local-1",
      monotonic: () => 0,
    },
  });
  try {
    const enrolled = await fixture.receiver.dispatch({
      operation: "prepareEnrollment",
      profile: "local-sealed-v1",
      user_id: "owner-a",
      connection_id: createConnectionId(),
    });
    const offer = enrolled.offer as import("@salir/gbb-common/browser").ReceiverEnrollmentOffer;
    const enrollment_ref = crypto.randomUUID();
    const { recipient_public_key, ...offerBody } = offer;
    const header = {
      ...offerBody,
      purpose: "pair" as const,
      enrollment_ref,
      generation: 1,
      key_version: 1,
      state_seq: 0,
      issued_at: fixture.now(),
      expires_at: fixture.now() + 30000,
      peer_fingerprint: fixture.bootstrap.peer_fingerprint,
      relay_url: fixture.bootstrap.relay_url,
    };
    const material = SecretBytes.fromUtf8(
      JSON.stringify({
        psk: btoa(String.fromCharCode(...psk)),
        relay_identity_seed: btoa(String.fromCharCode(...identity)),
      }),
    );
    const sealed = await sealRecipient(recipient_public_key, material, metadataBytes(header));
    material.zeroize();
    const body = { ...header, sealed };
    const leaseBody = {
      version: 1,
      purpose: "live_use",
      enrollment_ref,
      user_id: offer.user_id,
      connection_id: offer.connection_id,
      receiver_epoch: offer.receiver_epoch,
      recipient_key_hash: offer.recipient_key_hash,
      generation: 1,
      lease_seq: 1,
      issued_at: fixture.now(),
      expires_at: fixture.now() + 5000,
    };

    // When: a trusted authority signs an unsupported key-envelope version with otherwise valid encryption.
    const futureMaterial = SecretBytes.fromUtf8(
      JSON.stringify({
        psk: btoa(String.fromCharCode(...psk)),
        relay_identity_seed: btoa(String.fromCharCode(...identity)),
      }),
    );
    const futureHeader = { ...header, key_version: 2 };
    const futureBody = {
      ...futureHeader,
      sealed: await sealRecipient(
        recipient_public_key,
        futureMaterial,
        metadataBytes(futureHeader),
      ),
    };
    futureMaterial.zeroize();
    expect(
      await fixture.receiver.dispatch({
        operation: "beginBootstrap",
        capsule: { body: futureBody, signature: signMetadata(authoritySeed, futureBody) },
        lease: { body: leaseBody, signature: signMetadata(authoritySeed, leaseBody) },
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });

    // And: the controller then forwards the supported signed capsule and a signed live-use lease.
    const pending = await fixture.receiver.dispatch({
      operation: "beginBootstrap",
      capsule: { body, signature: signMetadata(authoritySeed, body) },
      lease: { body: leaseBody, signature: signMetadata(authoritySeed, leaseBody) },
    });

    // Then: initial transport readiness requires an authority-committed encrypted checkpoint, never host unwrap.
    expect(pending).toMatchObject({ ok: true, checkpoint_required: true });
    const submission =
      pending.checkpoint as import("@salir/gbb-common/browser").CheckpointSubmission;
    const { signature, sealed: encrypted, ...binding } = submission;
    const state = await openRecipient(authorityKey, encrypted, metadataBytes(binding));
    const digest = await crypto.subtle.digest(
      "SHA-256",
      state.expose((bytes) => bytes.slice()),
    );
    state.zeroize();
    const ackBody = {
      purpose: "checkpoint_ack",
      enrollment_ref,
      receiver_epoch: offer.receiver_epoch,
      generation: 1,
      state_seq: submission.state_seq,
      nonce: submission.nonce,
      state_digest: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(
        "",
      ),
      issued_at: fixture.now(),
      expires_at: fixture.now() + 30000,
    };
    expect(
      await fixture.receiver.dispatch({
        operation: "ackCheckpoint",
        ack: { body: ackBody, signature: signMetadata(authoritySeed, ackBody) },
      }),
    ).toMatchObject({ ok: true, ready: true });
    const context = {
      user_id: offer.user_id,
      connection_id: offer.connection_id,
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
      receiver_epoch: offer.receiver_epoch,
    };
    const entry_id = createGrantId();
    const host_intent_id = crypto.randomUUID();
    const request = {
      operation: "beginRequest",
      context,
      website: "https://example.test",
      entry_id,
      host_intent_id,
    };
    expect(await fixture.receiver.dispatch(request)).toMatchObject({
      ok: true,
      state: "pending",
      entry_id,
      receiver_epoch: offer.receiver_epoch,
    });
    expect(await fixture.receiver.dispatch(request)).toMatchObject({
      ok: false,
      error: { code: "FILL_IN_PROGRESS" },
    });
    expect(fixture.requests).toEqual(["example.test"]);
    expect(JSON.stringify(pending)).not.toContain(btoa(String.fromCharCode(...psk)));
  } finally {
    fixture.stop();
    authoritySeed.zeroize();
    psk.fill(0);
    identity.fill(0);
  }
});
