import { expect, test } from "bun:test";

import {
  fillIntentDigest,
  parseFillPermit,
  parseFillReceipt,
  parsePreparedFill,
  publicFillResult,
} from "../src/fill.ts";
import { createConnectionId, createGrantId } from "../src/ids.ts";

function prepared() {
  return {
    body: {
      version: 1 as const,
      purpose: "fill_intent" as const,
      operation_id: crypto.randomUUID(),
      previous_operation_id: null,
      context: {
        user_id: "owner-a",
        connection_id: createConnectionId(),
        conversation_id: "conversation-a",
        agent_id: "agent-a",
        browser_id: "browser-a",
        receiver_epoch: crypto.randomUUID(),
      },
      entry_id: createGrantId(),
      protocol_request_id: crypto.randomUUID(),
      expires_at_ms: 100000,
      target: {
        tab_id: 1,
        frame_id: 0,
        document_id: crypto.randomUUID(),
        origin: "https://login.example.test",
      },
      submit: true,
      stage: "login" as const,
      fields: 3 as const,
    },
    signature: btoa(String.fromCharCode(...new Uint8Array(64))),
  };
}

function receipt() {
  const intent = prepared();
  return {
    body: {
      version: 1 as const,
      purpose: "fill_receipt" as const,
      operation_id: intent.body.operation_id,
      intent_sha256: fillIntentDigest(intent.body),
      effect: "input" as const,
      fields: 3 as const,
      submission: "acknowledged" as const,
      cleanup: "cleared" as const,
      continuation: "none" as const,
      error_code: null,
    },
    signature: intent.signature,
  };
}

test("binds private fill metadata to the original owner, document and immutable intent", () => {
  // Given: a receiver-prepared operation contains no credential values or public completion flags.
  const intent = prepared();

  // When: each boundary parses the same metadata and computes its transcript digest.
  expect(parsePreparedFill(intent)).toEqual(intent);
  const digest = fillIntentDigest(intent.body);
  const reordered = Object.fromEntries(Object.entries(intent.body).reverse());

  // Then: key order preserves the binding while another document or owner changes it.
  expect(fillIntentDigest(reordered)).toBe(digest);
  expect(
    fillIntentDigest({
      ...intent.body,
      target: { ...intent.body.target, document_id: "other" },
    }),
  ).not.toBe(digest);
  expect(
    fillIntentDigest({
      ...intent.body,
      context: { ...intent.body.context, user_id: "owner-b" },
    }),
  ).not.toBe(digest);

  // And: the parser owns its metadata copy rather than retaining a mutable caller object.
  const parsed = parsePreparedFill(intent);
  intent.body.target.document_id = crypto.randomUUID();
  expect(parsed.body.target.document_id).not.toBe(intent.body.target.document_id);
});

test("refuses extra fields, unsafe targets and ambiguous private fill phases", () => {
  // Given: only a complete owner/document binding and safe login phase may cross the private channel.
  const intent = prepared();
  const invalid = [
    null,
    [],
    { ...intent, password: "sample-value" },
    { ...intent, signature: "not-a-signature" },
    { ...intent, body: { ...intent.body, complete: false } },
    { ...intent, body: { ...intent.body, operation_id: "-".repeat(36) } },
    {
      ...intent,
      body: { ...intent.body, previous_operation_id: intent.body.operation_id },
    },
    { ...intent, body: { ...intent.body, expires_at_ms: NaN } },
    {
      ...intent,
      body: {
        ...intent.body,
        context: { ...intent.body.context, browser_id: [] },
      },
    },
    {
      ...intent,
      body: { ...intent.body, target: { ...intent.body.target, tab_id: -1 } },
    },
    {
      ...intent,
      body: {
        ...intent.body,
        target: { ...intent.body.target, frame_id: 0.5 },
      },
    },
    {
      ...intent,
      body: {
        ...intent.body,
        target: { ...intent.body.target, origin: "http://example.test" },
      },
    },
    {
      ...intent,
      body: {
        ...intent.body,
        target: { ...intent.body.target, origin: "https://example.test/path" },
      },
    },
    { ...intent, body: { ...intent.body, stage: "username", fields: 3 } },
  ];

  // When: untrusted metadata tries to broaden the command or weaken target identity.
  for (const candidate of invalid) {
    // Then: the entire command is refused with one fixed diagnostic and no raw argument echo.
    expect(() => parsePreparedFill(candidate)).toThrow("FILL_CONTRACT_INVALID");
  }
});

test("preserves existing 128-character authenticated context identifiers at the fill boundary", () => {
  // Given: the existing controller accepts full owner/conversation/agent/browser identifiers through 128 characters.
  const intent = prepared();
  const boundary = "a".repeat(128);
  const context = {
    ...intent.body.context,
    user_id: boundary,
    conversation_id: boundary,
    agent_id: boundary,
    browser_id: boundary,
  };

  // When: the same accepted context reaches a receiver-prepared fill operation.
  const parsed = parsePreparedFill({ ...intent, body: { ...intent.body, context } });

  // Then: the private contract preserves all accepted context fields without truncation.
  expect(parsed.body.context).toEqual(context);

  // And: identifiers beyond the existing limit remain refused.
  for (const field of ["user_id", "conversation_id", "agent_id", "browser_id"]) {
    expect(() =>
      parsePreparedFill({
        ...intent,
        body: {
          ...intent.body,
          context: { ...context, [field]: "a".repeat(129) },
        },
      }),
    ).toThrow("FILL_CONTRACT_INVALID");
  }
});

test("requires a bounded authority permit distinct from a receiver intent", () => {
  // Given: the independent authority commits the prepared intent before any credential input.
  const intent = prepared();
  const permit = {
    body: {
      version: 1 as const,
      purpose: "fill_permit" as const,
      authority_id: crypto.randomUUID(),
      enrollment_ref: crypto.randomUUID(),
      generation: 1,
      operation_id: intent.body.operation_id,
      intent_sha256: fillIntentDigest(intent.body),
      issued_at_ms: 1000,
      expires_at_ms: 6000,
    },
    signature: intent.signature,
  };

  // When: the receiver parses a permit whose lifetime is bounded by the existing live-lease ceiling.
  expect(parseFillPermit(permit)).toEqual(permit);

  // Then: extra fields, overlong/invalid expiry and receiver-signed intent shapes are rejected.
  for (const body of [
    { ...permit.body, expires_at_ms: 6001 },
    { ...permit.body, expires_at_ms: 1000 },
    { ...permit.body, generation: Infinity },
    { ...permit.body, intent_sha256: "bad" },
    { ...permit.body, password: "sample-value" },
  ]) {
    expect(() => parseFillPermit({ ...permit, body })).toThrow("FILL_CONTRACT_INVALID");
  }
  expect(() => parseFillPermit(intent)).toThrow("FILL_CONTRACT_INVALID");
});

test("projects only the canonical public fill output after confirmed cleanup", () => {
  // Given: a receiver has acknowledged input/submission and confirmed cleared DOM fields.
  const result = parseFillReceipt(receipt());

  // When: private signed metadata is projected into the existing public tool contract.
  const publicResult = publicFillResult(result.body);

  // Then: only the canonical success fields are returned, without receipt or target diagnostics.
  expect(publicResult).toEqual({
    ok: true,
    submitted: true,
    fields_filled: ["username", "password"],
  });
  const noSubmit = parseFillReceipt({
    ...result,
    body: {
      ...result.body,
      submission: "not_attempted",
      cleanup: "document_destroyed",
    },
  });
  expect(publicFillResult(noSubmit.body)).toEqual({
    ...publicResult,
    submitted: false,
  });
});

test("cannot turn uncertainty, residual values or contradictory cleanup into success", () => {
  // Given: lost acknowledgments and cleanup failures are distinct from a known no-submit outcome.
  const result = receipt();
  const uncertain = parseFillReceipt({
    ...result,
    body: {
      ...result.body,
      submission: "unknown",
      error_code: "SUBMISSION_UNKNOWN",
    },
  });
  expect(() => publicFillResult(uncertain.body)).toThrow("FILL_CONTRACT_INVALID");
  const residue = parseFillReceipt({
    ...result,
    body: { ...result.body, cleanup: "unconfirmed", error_code: "FILL_FAILED" },
  });
  expect(() => publicFillResult(residue.body)).toThrow("FILL_CONTRACT_INVALID");

  // When: a receipt attempts to combine input with no-cleanup-needed or a false continuation.
  for (const body of [
    { ...result.body, cleanup: "not_required" },
    { ...result.body, fields: 0 },
    { ...result.body, effect: "none" },
    { ...result.body, continuation: "password" },
    { ...result.body, submission: "unknown", error_code: null },
    { ...result.body, error_code: "arbitrary raw site message" },
    { ...result.body, password: "sample-value" },
  ]) {
    // Then: invalid progress claims cannot authorize control release or grant reuse.
    expect(() => parseFillReceipt({ ...result, body })).toThrow("FILL_CONTRACT_INVALID");
  }
});

test("allows only a clean acknowledged username stage to continue toward the same password workflow", () => {
  // Given: a username-only page has advanced while retaining the original approved item's deadline.
  const result = receipt();
  const intermediate = {
    ...result,
    body: {
      ...result.body,
      fields: 1 as const,
      continuation: "password" as const,
      cleanup: "document_destroyed" as const,
    },
  };

  // When: its metadata is accepted as an internal continuation rather than a new public mode.
  expect(parseFillReceipt(intermediate)).toEqual(intermediate);

  // Then: a non-submitting or uncertain username outcome cannot claim password continuation.
  for (const submission of ["not_attempted", "unknown"]) {
    expect(() =>
      parseFillReceipt({
        ...intermediate,
        body: { ...intermediate.body, submission },
      }),
    ).toThrow("FILL_CONTRACT_INVALID");
  }
});
