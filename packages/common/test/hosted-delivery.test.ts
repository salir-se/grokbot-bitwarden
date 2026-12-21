import { expect, test } from "bun:test";

import {
  type FieldDiscovery,
  type FieldSelection,
  HOSTED_CHANNEL,
  parseFieldDiscovery,
  parseFieldSelection,
  parseHostedFillOutcome,
  parseHostedOwnerCommand,
  parseHostedOwnerFrame,
  parseHostedReceiverCommand,
  parseHostedReceiverFrame,
  parseHostedReceiverResult,
  parseHostedTeachingPoint,
} from "../src/hosted-delivery.ts";

const id = () => crypto.randomUUID();
const selection = (): FieldSelection => ({
  discovery_id: id(),
  frame_handle: id(),
  fields: [{ field_handle: id(), role: "password" }],
});
const discovery = (): FieldDiscovery => ({
  discovery_id: id(),
  top_origin: "https://example.com",
  expires_at_ms: 30_000,
  frames: [
    {
      frame_handle: id(),
      origin_chain: ["https://example.com"],
      fields: [
        {
          field_handle: id(),
          form_handle: id(),
          ordinal: 1,
          kind: "password",
          role_hints: ["password"],
        },
      ],
    },
  ],
});

test("hosted metadata schemas preserve only bounded opaque field identities", () => {
  // Given: actual receiver-shaped field metadata and an opaque selection.
  const found = discovery(),
    selected = selection();
  // When: the protocol parses a discovery and selection.
  const parsed = parseFieldDiscovery(found);
  // Then: accepted metadata has the exact shape and cannot be widened with values or selectors.
  expect(parsed).toEqual(found);
  expect(parseFieldSelection(selected)).toEqual(selected);
  for (const raw of [
    { ...found, password: "private" },
    { ...found, top_origin: "https://example.com/path" },
    { ...found, frames: [] },
    {
      ...found,
      frames: [{ ...found.frames[0], fields: Array(65).fill(found.frames[0]!.fields[0]) }],
    },
    { ...found, frames: [{ ...found.frames[0], origin_chain: ["https://other.example"] }] },
  ])
    expect(() => parseFieldDiscovery(raw)).toThrow("HOSTED_MESSAGE_REFUSED");
  expect(() => parseFieldSelection({ ...selected, selector: "input" })).toThrow(
    "HOSTED_MESSAGE_REFUSED",
  );
  expect(() =>
    parseFieldSelection({ ...selected, fields: [...selected.fields, ...selected.fields] }),
  ).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("owner commands cannot carry vault IDs or approval widening", () => {
  // Given: the admitted owner's private metadata channel.
  const frame = {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready" as const,
    accountRevision: 2,
    operation_id: id(),
  };
  // When: a fresh local decision is encoded.
  expect(parseHostedOwnerCommand(frame)).toEqual(frame);
  // Then: unknown fields, wrong generations and arbitrary requests are refused without reflecting values.
  for (const raw of [
    { ...frame, itemId: "private" },
    { ...frame, accountRevision: -1 },
    { ...frame, operation_id: "bad" },
    { ...frame, kind: "evaluate" },
    {
      channel: HOSTED_CHANNEL,
      kind: "source.open",
      accountRevision: 2,
      source: { generation: id(), signing_key: "bad" },
    },
  ])
    expect(() => parseHostedOwnerCommand(raw)).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("teaching carries one bounded viewport point and returns only a highlight acknowledgement", () => {
  // Given: a short-lived request to highlight a suggested role on the paired website.
  const point = { x: 0, y: 65535, role: "username" as const };
  const frame = {
    channel: HOSTED_CHANNEL,
    kind: "teach" as const,
    id: id(),
    accountRevision: 1,
    website: "https://example.com",
    expires_at_ms: 5000,
    point,
  };
  const reply = {
    channel: HOSTED_CHANNEL,
    kind: "receiver.reply" as const,
    id: frame.id,
    accountRevision: 1,
    result: { highlighted: true as const },
  };

  // When: the point, request and acknowledgement cross the receiver channel.
  for (const role of ["username", "password", "totp"] as const)
    expect(parseHostedTeachingPoint({ ...point, role })).toEqual({ ...point, role });
  expect(parseHostedReceiverFrame(frame)).toEqual(frame);
  expect(parseHostedReceiverCommand(reply)).toEqual(reply);

  // Then: no unbounded coordinate, extra data, origin path or fill authority can cross with it.
  for (const bad of [
    null,
    { ...point, x: -1 },
    { ...point, x: "0" },
    { ...point, x: 0.1 },
    { ...point, y: 65536 },
    { ...point, y: NaN },
    { ...point, role: "passkey" },
    { ...point, role: ["username"] },
    { ...point, selector: "unexpected" },
  ]) {
    expect(() => parseHostedTeachingPoint(bad)).toThrow("HOSTED_MESSAGE_REFUSED");
    expect(() => parseHostedReceiverFrame({ ...frame, point: bad })).toThrow(
      "HOSTED_MESSAGE_REFUSED",
    );
  }
  for (const change of [
    { website: frame.website + "/login" },
    { expires_at_ms: 0 },
    { id: "bad" },
    { accountRevision: -1 },
    { binding: {} },
    { kind: "discover" },
  ])
    expect(() => parseHostedReceiverFrame({ ...frame, ...change })).toThrow(
      "HOSTED_MESSAGE_REFUSED",
    );

  // And: no field handle, coordinates or ambiguous result can ride back on an acknowledgement.
  for (const result of [
    { highlighted: false },
    { highlighted: 1 },
    { highlighted: true, point },
    { highlighted: true, candidates: [] },
    { highlighted: true, prepared: true },
    { highlighted: true, field_handle: id() },
  ])
    expect(() => parseHostedReceiverCommand({ ...reply, result })).toThrow(
      "HOSTED_MESSAGE_REFUSED",
    );
});

test("receiver messages and outcomes cannot reflect page content", () => {
  // Given: an enrolled receiver's bounded reply and the source's suspension frame.
  const reply = {
    channel: HOSTED_CHANNEL,
    kind: "receiver.reply" as const,
    accountRevision: 1,
    id: id(),
    result: { state: "refused" as const, fields_filled: [] },
  };
  // When: frames cross the private extension channel.
  expect(parseHostedReceiverCommand(reply)).toEqual(reply);
  expect(parseHostedReceiverResult(reply.result)).toEqual(reply.result);
  expect(
    parseHostedReceiverFrame({ channel: HOSTED_CHANNEL, kind: "pong", accountRevision: 1 }),
  ).toEqual({ channel: HOSTED_CHANNEL, kind: "pong", accountRevision: 1 });
  // Then: raw values, invalid role receipts and malformed contexts are rejected.
  for (const raw of [
    { state: "filled", fields_filled: ["password"], password: "private" },
    { state: "refused", fields_filled: ["password"] },
    { candidates: Array(33).fill({}) },
  ])
    expect(() => parseHostedReceiverResult(raw)).toThrow("HOSTED_MESSAGE_REFUSED");
  expect(() =>
    parseHostedReceiverFrame({ channel: HOSTED_CHANNEL, kind: "context", accountRevision: 1 }),
  ).toThrow("HOSTED_MESSAGE_REFUSED");
  expect(() =>
    parseHostedOwnerFrame({
      channel: HOSTED_CHANNEL,
      kind: "release",
      accountRevision: 1,
      binding: {},
    }),
  ).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("wire enums reject arrays instead of coercing them into trusted primitive values", () => {
  // Given: JSON values whose string coercion resembles an allowed enum.
  const found = discovery();
  const malformed = structuredClone(found) as any;
  malformed.frames[0].fields[0].kind = ["password"];

  // When: untrusted discovery and receipt messages cross the wire boundary.
  // Then: each malformed primitive is rejected before reaching any caller or model output.
  expect(() => parseFieldDiscovery(malformed)).toThrow("HOSTED_MESSAGE_REFUSED");
  expect(() =>
    parseHostedFillOutcome({
      operation_id: id(),
      request_id: "",
      state: ["pending"],
      fields_filled: [],
    }),
  ).toThrow("HOSTED_MESSAGE_REFUSED");
  expect(() => parseHostedReceiverResult({ state: ["refused"], fields_filled: [] })).toThrow(
    "HOSTED_MESSAGE_REFUSED",
  );
});

test("owner receipt frames allow only bounded terminal metadata", () => {
  // Given: a context containing a finished operation without field targets or secrets.
  const receipt = {
    operation_id: id(),
    request_id: "",
    state: "input_unknown" as const,
    fields_filled: [],
  };
  const frame = {
    channel: HOSTED_CHANNEL,
    kind: "context" as const,
    connection: "c.abcdefghijklmnopqrstuv",
    accountRevision: 0,
    receiver: null,
    source: null,
    requests: [],
    receipts: [receipt],
  };
  // When: the owner receives its outcome history.
  expect(parseHostedOwnerFrame(frame)).toEqual(frame);
  // Then: unfinished, oversized or secret-bearing histories are rejected.
  for (const receipts of [
    [{ ...receipt, state: "pending" }],
    Array(9).fill(receipt),
    [{ ...receipt, password: "private" }],
  ])
    expect(() => parseHostedOwnerFrame({ ...frame, receipts })).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("WebAuthn autocomplete is an optional frame hint and never a fill role", () => {
  // Given: a destination offering conditional passkey UI beside its username input.
  const found = discovery();
  const frame = found.frames[0]!;
  const page = (extra: object) => ({ ...found, frames: [{ ...frame, ...extra }] });
  const offered = page({ webauthn_autocomplete: true });
  // When: discovery crosses the browser and companion boundaries.
  // Then: only the fixed marker is retained and older replies still parse.
  expect(parseFieldDiscovery(offered)).toEqual(offered);
  expect(parseFieldDiscovery(found)).toEqual(found);
  for (const change of [
    { webauthn_autocomplete: false },
    { webauthn_autocomplete: "unknown" },
    { challenge: "unknown" },
    { fields: [{ ...frame.fields[0], role_hints: ["passkey"] }] },
  ])
    expect(() => parseFieldDiscovery(page(change))).toThrow("HOSTED_MESSAGE_REFUSED");
  // And: no credential selection can treat a passkey like a field.
  expect(() =>
    parseFieldSelection({ ...selection(), fields: [{ field_handle: id(), role: "passkey" }] }),
  ).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("visible roles on refused forms have no selectable handles", () => {
  // Given: a script-backed sign-in form without a safe POST destination.
  const source = discovery();
  const reply = (roles: unknown) => ({
    ...source,
    frames: [{ ...source.frames[0], fields: [], unavailable_roles: roles }],
  });
  // When: the browser reports only a fixed list of unavailable roles.
  // Then: no field reference is invented and free text or duplicates are refused.
  expect<unknown>(parseFieldDiscovery(reply(["username", "password"]))).toEqual(
    reply(["username", "password"]),
  );
  for (const roles of [[], ["password", "password"], ["passkey"], ["arbitrary"], {}])
    expect(() => parseFieldDiscovery(reply(roles))).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("a page that needs a person first carries no field the agent could select", () => {
  // Given: a bot check has replaced the sign-in form.
  const source = discovery();
  const page = (extra: object) => ({
    ...source,
    frames: [{ ...source.frames[0], fields: [], human_check: true, ...extra }],
  });
  // When: the browser reports it to the agent's tools.
  // Then: the fixed marker survives on its own.
  expect<unknown>(parseFieldDiscovery(page({}))).toEqual(page({}));
  // And: it can never arrive with a field, a blocked role, a passkey hint or free text.
  for (const change of [
    { human_check: false },
    { human_check: "Solve the puzzle" },
    { fields: source.frames[0]!.fields },
    { unavailable_roles: ["username"] },
    { webauthn_autocomplete: true },
  ])
    expect(() => parseFieldDiscovery(page(change))).toThrow("HOSTED_MESSAGE_REFUSED");
});

test("owner review carries only a decision and private live request identity", () => {
  // Given: a pending request for the current source, exact origin and paired browser.
  const base = { channel: HOSTED_CHANNEL, accountRevision: 1, id: id() } as const;
  const site = { website: "https://example.com", expires_at_ms: 5000 };
  const review = { ...base, ...site, kind: "teach.review", source_generation: id() } as const;
  const decision = { ...base, kind: "teach.decision", approved: false } as const;
  const resolution = {
    ...base,
    ...site,
    id: id(),
    kind: "teach.resolve",
    approved: true,
    review_id: review.id,
  } as const;
  const discover = { ...base, ...site, kind: "discover", review_id: review.id } as const;

  // When: each peer validates its own message.
  expect(parseHostedOwnerFrame(review)).toEqual(review);
  expect(parseHostedOwnerCommand(decision)).toEqual(decision);
  expect(parseHostedReceiverFrame(resolution)).toEqual(resolution);
  expect(parseHostedReceiverFrame(discover)).toEqual(discover);
  expect(parseHostedReceiverResult({ reviewed: true })).toEqual({ reviewed: true });

  // Then: free text, invalid identifiers and implied approvals are refused.
  expect(() => parseHostedOwnerFrame({ ...review, label: "private" })).toThrow();
  expect(() => parseHostedOwnerCommand({ ...decision, approved: 1 })).toThrow();
  expect(() => parseHostedReceiverFrame({ ...resolution, approved: "yes" })).toThrow();
  expect(() => parseHostedReceiverFrame({ ...discover, review_id: "missing" })).toThrow();
  expect(() => parseHostedReceiverResult({ reviewed: true, prepared: true })).toThrow();
});

test("only explicit owner consent can request a categorized field pattern", () => {
  // Given: an approved suggestion and its separate, optional contribution.
  const base = {
    channel: HOSTED_CHANNEL,
    accountRevision: 1,
    id: id(),
    approved: true,
    share: true,
  } as const;
  const decision = { ...base, kind: "teach.decision" } as const;
  const resolution = {
    ...base,
    kind: "teach.resolve",
    review_id: id(),
    website: "https://example.com",
    expires_at_ms: 5000,
  } as const;
  const pattern = { family: "member", suffix: "id", name_shape: "stem", id_shape: "stem" } as const;
  const reply = { reviewed: true, pattern } as const;

  // When: the access page opts in and the receiver confirms the live target.
  expect(parseHostedOwnerCommand(decision)).toEqual(decision);
  expect(parseHostedReceiverFrame(resolution)).toEqual(resolution);
  expect(parseHostedReceiverResult(reply)).toEqual(reply);

  // Then: denial, extra fields, free text and agent-controlled sharing fail closed.
  for (const extra of [{ share: false }, { share: 1 }, { approved: false }]) {
    expect(() => parseHostedOwnerCommand({ ...decision, ...extra })).toThrow();
    expect(() => parseHostedReceiverFrame({ ...resolution, ...extra })).toThrow();
  }
  for (const extra of [
    { family: "private" },
    { suffix: "private" },
    { name_shape: "customer-9" },
    { id_shape: 1 },
    { website: "https://example.com" },
    { value: "private" },
  ])
    expect(() =>
      parseHostedReceiverResult({ ...reply, pattern: { ...pattern, ...extra } }),
    ).toThrow();
  expect(() =>
    parseHostedTeachingPoint({ role: "username", x: 1, y: 2, review: "owner", share: true }),
  ).toThrow();
});

test("only the reviewed Apple username can bind a separate sign-in document", () => {
  // Given: the top-level account page embeds its identity service.
  const top = "https://account.apple.com";
  const child = "https://idmsa.apple.com";
  const found = discovery();
  const field = {
    ...found.frames[0]!.fields[0]!,
    kind: "text",
    form_handle: null,
    role_hints: ["username"],
  };
  const frame = { ...found.frames[0]!, origin_chain: [top, child], fields: [field] };
  const target = { tab_id: 3, frame_id: 7, document_id: "actual-panel", origin: child };
  const candidate = (entry: unknown, dest = target) => ({
    candidates: [{ target: dest, discovery: { ...found, top_origin: top, frames: [entry] } }],
  });

  // When: discovery exposes the precise parent and child to the owner and controller.
  const accepted = candidate(frame);
  // Then: the browser target stays bound to the child, never the outer origin.
  expect<unknown>(parseHostedReceiverResult(accepted)).toEqual(accepted);
  for (const unsafe of [
    candidate(frame, { ...target, origin: top }),
    candidate(frame, { ...target, frame_id: 0 }),
    candidate({ ...frame, origin_chain: [top, top, child] }),
    candidate({ ...frame, origin_chain: [top, child + ".example.org"] }),
    candidate({ ...frame, origin_chain: [top, "https://idmsa.apple.com:444"] }),
    candidate({ ...frame, fields: [{ ...field, role_hints: ["password"] }] }),
    candidate({ ...frame, fields: [{ ...field, kind: "password" }] }),
    candidate({ ...frame, fields: [{ ...field, form_handle: id() }] }),
    candidate({ ...frame, webauthn_autocomplete: true }),
  ])
    expect(() => parseHostedReceiverResult(unsafe)).toThrow("HOSTED_MESSAGE_REFUSED");
});
