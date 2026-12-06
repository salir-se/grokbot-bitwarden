import { expect, test } from "bun:test";

import {
  parseHostedAccountsResult,
  parseHostedFillAllowance,
  parseHostedOwnerCommand,
  parseHostedOwnerFrame,
} from "../src/hosted-delivery.ts";

const id = "11111111-1111-4111-8111-111111111111";
test("account discovery carries bounded opaque choices and expressly shared labels only", () => {
  // Given: one site's non-secret account choices and an expiry.
  const result = {
    state: "ready",
    count: 1,
    expires_at_ms: 10000,
    accounts: [
      { account_handle: id, label: "Work", fields_available: ["username", "password", "totp"] },
    ],
  } as const;
  // When: the public result is parsed.
  expect(parseHostedAccountsResult(result)).toEqual(result);
  // Then: vault identifiers, credential values and malformed choices cannot cross the contract.
  for (const bad of [
    { ...result, count: 2 },
    { ...result, accounts: [...result.accounts, ...result.accounts], count: 2 },
    { ...result, accounts: [{ ...result.accounts[0], username: "private" }] },
    { ...result, accounts: [{ ...result.accounts[0], label: "x\nsecret" }] },
    { ...result, accounts: [{ ...result.accounts[0], account_handle: "vault-item" }] },
    { ...result, accounts: [{ ...result.accounts[0], fields_available: ["notes"] }] },
  ])
    expect(() => parseHostedAccountsResult(bad)).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("fill allowances and source account queries retain strict private envelopes", () => {
  // Given: a current owner-authorized allowance and a query tied to the source generation.
  const allowance = { revision: 3, expires_at_ms: 3600000 };
  expect(parseHostedFillAllowance(allowance)).toEqual(allowance);
  expect(() => parseHostedFillAllowance({ ...allowance, revision: -1 })).toThrow();
  const query = {
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id,
    website: "https://example.com",
    source_generation: id,
    expires_at_ms: 5000,
  } as const;
  // When: private messages carry discovery or allowance-based readiness.
  expect(parseHostedOwnerFrame(query)).toEqual(query);
  const ready = {
    channel: "gbb-hosted-v1",
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: id,
    allowance_revision: 3,
  } as const;
  expect(parseHostedOwnerCommand(ready)).toEqual(ready);
  // Then: query origins and authority fields are not permissive extensions.
  expect(() => parseHostedOwnerFrame({ ...query, website: "https://example.com/path" })).toThrow();
  expect(() => parseHostedOwnerCommand({ ...ready, password: "private" })).toThrow();
});

test("account metadata and allowance clocks refuse malformed and oversized input", () => {
  // Given: browser-facing parsers with a fixed refusal vocabulary.
  const valid = { state: "ready", count: 0, accounts: [], expires_at_ms: 1 };
  // When: empty results, until-disconnect authority and boundary values are parsed.
  expect(parseHostedAccountsResult(valid)).toEqual({
    state: "ready",
    count: 0,
    accounts: [],
    expires_at_ms: 1,
  });
  expect(parseHostedAccountsResult({ state: "unavailable" })).toEqual({ state: "unavailable" });
  expect(parseHostedFillAllowance({ revision: 0, expires_at_ms: null })).toEqual({
    revision: 0,
    expires_at_ms: null,
  });
  // Then: corrupt counts, clocks, labels and unrecognized authority fail closed.
  for (const raw of [
    null,
    [],
    { state: "unavailable", count: 0 },
    { ...valid, expires_at_ms: 0 },
    { ...valid, count: -1 },
    {
      ...valid,
      accounts: Array.from({ length: 21 }, (_, i) => ({
        account_handle: crypto.randomUUID(),
        label: `Account ${i}`,
        fields_available: ["username"],
      })),
      count: 21,
    },
    {
      ...valid,
      accounts: [{ account_handle: id, label: " ", fields_available: ["username"] }],
      count: 1,
    },
    {
      ...valid,
      accounts: [{ account_handle: id, label: "x".repeat(65), fields_available: ["username"] }],
      count: 1,
    },
  ])
    expect(() => parseHostedAccountsResult(raw)).toThrow("HOSTED_MESSAGE_REFUSED");
  for (const raw of [
    null,
    [],
    { revision: 0, expires_at_ms: NaN },
    { revision: 0, expires_at_ms: 1.5 },
    { revision: Infinity, expires_at_ms: null },
    { revision: 0, expires_at_ms: null, approved: true },
  ])
    expect(() => parseHostedFillAllowance(raw)).toThrow("HOSTED_MESSAGE_REFUSED");
});
