import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createConnectionId,
  createGrantId,
  createRecipientKey,
  fillIntentDigest,
  type FillReceiptBody,
  hashBytes,
  metadataBytes,
  openRecipient,
  type PreparedFillBody,
  type ReceiverEnrollmentOffer,
  SecretBytes,
  signMetadata,
  verifyMetadata,
} from "@salir/gbb-common/browser";

import { LocalKeyAuthority } from "../src/authority.ts";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "gbb-fill-witness-"));
  let now = 1760000000000;
  const options = { directory, now: () => now };
  let authority = await LocalKeyAuthority.open(options);
  const user_id = "owner-a",
    connection_id = createConnectionId();
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: "ws://127.0.0.1:12345/ws",
    peer_fingerprint: "a".repeat(64),
  });
  provision.psk.zeroize();
  const recipient = await createRecipientKey();
  const offer: ReceiverEnrollmentOffer = {
    version: 1,
    profile: "local-sealed-v1",
    user_id,
    connection_id,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
    recipient_key_hash: hashBytes(
      Uint8Array.from(atob(recipient.publicKey), (c) => c.charCodeAt(0)),
    ),
    nonce: crypto.randomUUID(),
    build_id: "receiver-local-1",
  };
  const enrolled = await authority.enroll({
    pairing_ref: provision.pairing_ref,
    offer,
    artifact_sha256: "b".repeat(64),
    controller_id: "controller-a",
  });
  const capsule = await authority.issueCapsule(enrolled.enrollment_ref);
  const { sealed, ...binding } = capsule.body;
  const opened = await openRecipient(recipient, sealed, metadataBytes(binding));
  const identity = opened.expose((bytes) => {
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return SecretBytes.fromBytes(
      Uint8Array.from(atob(payload.relay_identity_seed), (c) => c.charCodeAt(0)),
    );
  });
  opened.zeroize();
  await authority.issueLease(enrolled.enrollment_ref);
  const body: PreparedFillBody = {
    version: 1,
    purpose: "fill_intent",
    operation_id: crypto.randomUUID(),
    previous_operation_id: null,
    context: {
      user_id,
      connection_id,
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
      receiver_epoch: offer.receiver_epoch,
    },
    entry_id: createGrantId(),
    protocol_request_id: crypto.randomUUID(),
    expires_at_ms: now + 300000,
    target: {
      tab_id: 1,
      frame_id: 0,
      document_id: crypto.randomUUID(),
      origin: "https://login.example.test",
    },
    submit: true,
    stage: "username",
    fields: 1,
  };
  const signed = (value: PreparedFillBody) => ({
    body: value,
    signature: signMetadata(identity, value),
  });
  const receipt = (intent = body, patch: Partial<FillReceiptBody> = {}) => {
    const value: FillReceiptBody = {
      version: 1,
      purpose: "fill_receipt",
      operation_id: intent.operation_id,
      intent_sha256: fillIntentDigest(intent),
      effect: "input",
      fields: intent.fields,
      submission: "acknowledged",
      cleanup: "document_destroyed",
      continuation: "password",
      error_code: null,
      ...patch,
    };
    return { body: value, signature: signMetadata(identity, value) };
  };
  return {
    get authority() {
      return authority;
    },
    body,
    signed,
    receipt,
    enrolled,
    user_id,
    connection_id,
    advance(ms: number) {
      now += ms;
    },
    async restart() {
      await authority.close();
      authority = await LocalKeyAuthority.open(options);
    },
    async stop() {
      identity.zeroize();
      await authority.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("keeps independent possible-submission evidence across restart and refuses a fresh operation", async () => {
  // Given: a live receiver signs an operation before the controller or page can emit input.
  const f = await fixture();
  try {
    const intent = f.signed(f.body);
    const permit = await f.authority.reserveFill(f.enrolled.enrollment_ref, intent);

    // When: the authority restarts independently of any restored application metadata snapshot.
    await f.restart();
    expect(
      await f.authority.fillWitness(f.user_id, f.connection_id, f.body.entry_id),
    ).toMatchObject({ state: "pending", prepared: intent, receipt: null });
    expect(await f.authority.reserveFill(f.enrolled.enrollment_ref, intent)).toEqual(permit);
    const replacement = f.signed({ ...f.body, operation_id: crypto.randomUUID() });

    // Then: the unacknowledged effect cannot be erased by requesting a different operation ID.
    await expect(f.authority.reserveFill(f.enrolled.enrollment_ref, replacement)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    expect(
      verifyMetadata(f.authority.configuration.signing_public_key, permit.body, permit.signature),
    ).toBe(true);

    // And: whole-connection revocation never deletes the independent tombstone.
    await f.authority.revoke(f.enrolled.enrollment_ref, f.enrolled.generation);
    expect(
      await f.authority.fillWitness(f.user_id, f.connection_id, f.body.entry_id),
    ).toMatchObject({ state: "pending" });
    await expect(f.authority.reserveFill(f.enrolled.enrollment_ref, intent)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
  } finally {
    await f.stop();
  }
});

test("requires a signed clean username receipt and exact predecessor before one password continuation", async () => {
  // Given: the independent ledger holds a possible username-step submission.
  const f = await fixture();
  try {
    await f.authority.reserveFill(f.enrolled.enrollment_ref, f.signed(f.body));
    const result = f.receipt();
    await f.authority.finishFill(f.enrolled.enrollment_ref, result);
    expect(await f.authority.finishFill(f.enrolled.enrollment_ref, result)).toEqual({
      recorded: true,
    });
    const next: PreparedFillBody = {
      ...f.body,
      operation_id: crypto.randomUUID(),
      previous_operation_id: f.body.operation_id,
      stage: "password",
      fields: 2,
      target: { ...f.body.target, document_id: crypto.randomUUID() },
    };

    // When: a controller tries to replay the old stage, extend expiry or switch context.
    for (const body of [
      { ...next, previous_operation_id: null },
      { ...next, stage: "username" as const, fields: 1 as const },
      { ...next, expires_at_ms: next.expires_at_ms + 1 },
      { ...next, context: { ...next.context, agent_id: "other-agent" } },
    ])
      await expect(
        f.authority.reserveFill(f.enrolled.enrollment_ref, f.signed(body)),
      ).rejects.toThrow("AUTHORITY_DENIED");

    // Then: only the exact same workflow's next password stage receives a fresh permit.
    const permit = await f.authority.reserveFill(f.enrolled.enrollment_ref, f.signed(next));
    expect(permit.body.operation_id).toBe(next.operation_id);
    await f.authority.finishFill(
      f.enrolled.enrollment_ref,
      f.receipt(next, { continuation: "none" }),
    );
    await expect(
      f.authority.reserveFill(
        f.enrolled.enrollment_ref,
        f.signed({
          ...next,
          operation_id: crypto.randomUUID(),
          previous_operation_id: next.operation_id,
        }),
      ),
    ).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    await f.stop();
  }
});

test("refuses forged or contradictory receipts and expired permits without clearing the witness", async () => {
  // Given: only the enrolled receiver may resolve the independent effect witness.
  const f = await fixture();
  try {
    await f.authority.reserveFill(f.enrolled.enrollment_ref, f.signed(f.body));
    const result = f.receipt();

    // When: the caller changes a signed receipt or invents a cleanup/submission claim.
    await expect(
      f.authority.finishFill(f.enrolled.enrollment_ref, {
        ...result,
        body: { ...result.body, cleanup: "cleared" },
      }),
    ).rejects.toThrow("AUTHORITY_DENIED");
    const forbidden = f.receipt(f.body, { fields: 3, continuation: "none" });
    await expect(f.authority.finishFill(f.enrolled.enrollment_ref, forbidden)).rejects.toThrow(
      "AUTHORITY_DENIED",
    );
    f.advance(5000);

    // Then: replay cannot renew the permit or erase the unresolved independent evidence.
    await expect(
      f.authority.reserveFill(f.enrolled.enrollment_ref, f.signed(f.body)),
    ).rejects.toThrow("AUTHORITY_DENIED");
    expect(
      await f.authority.fillWitness(f.user_id, f.connection_id, f.body.entry_id),
    ).toMatchObject({ state: "pending" });

    // And: a wrong owner cannot inspect even the non-secret workflow metadata.
    await expect(
      f.authority.fillWitness("owner-b", f.connection_id, f.body.entry_id),
    ).rejects.toThrow("AUTHORITY_DENIED");
  } finally {
    await f.stop();
  }
});
