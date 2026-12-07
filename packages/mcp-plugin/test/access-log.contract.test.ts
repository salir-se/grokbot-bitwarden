import { expect, test } from "bun:test";

import schema from "../../../schemas/access-log-line.schema.json";
import { createAccessLog } from "../pairing-app/access-log.ts";

test("JSONL headers and observations keep the canonical version-one field contract", () => {
  // Given: the canonical schema and a tab observing connection, request and fill metadata.
  const log = createAccessLog(undefined, "/pair/s.contract", () => 1_800_000_000_000);
  log.state({
    state: "active",
    mode: "allow_all_timed",
    policy: { allowance: { expiresAtMs: 1_800_003_600_000 } },
    requests: [
      { id: "r.abcdefghijklmnopqrstuv", website: "https://example.com", state: "auto_approved" },
    ],
  });
  log.hosted({
    kind: "context",
    accountRevision: 0,
    requests: [],
    receipts: [
      {
        request_id: "r.abcdefghijklmnopqrstuv",
        state: "input_unknown",
        fields_filled: ["username"],
      },
    ],
  });
  log.transport(false);
  log.command({ type: "account.disconnect" });
  log.accountReset();

  // When: the exact downloadable bytes are decoded one line at a time.
  const [header, ...events] = log
    .jsonl()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

  // Then: output keys, version, evidence, status and field-role enums follow the canonical contract.
  expect(schema.$id).toBe("grokbot:access-log/line-v1");
  expect(schema.$defs.header.additionalProperties).toBe(false);
  expect(schema.$defs.event.additionalProperties).toBe(false);
  expect(Object.keys(header).sort()).toEqual([...schema.$defs.header.required].sort());
  expect(header.type).toBe(schema.$defs.header.properties.type.const);
  expect(header.version).toBe(schema.$defs.header.properties.version.const);
  expect(header.scope).toBe(schema.$defs.header.properties.scope.const);
  expect(header.evidence).toBe(schema.$defs.header.properties.evidence.const);
  expect(header.continuity).toBe(schema.$defs.header.properties.continuity.const);
  expect(schema.$defs.header.properties.refresh_retention.enum).toContain(header.refresh_retention);
  for (const event of events) {
    expect(Object.keys(event).sort()).toEqual([...schema.$defs.event.required].sort());
    expect(schema.$defs.event.properties.event.enum).toContain(event.event);
    expect(schema.$defs.event.properties.state.enum).toContain(event.state);
    expect(schema.$defs.event.properties.approval.enum).toContain(event.approval);
    if (event.origin)
      expect(event.origin).toMatch(new RegExp(schema.$defs.event.properties.origin.pattern));
    for (const role of [...event.fields_requested, ...event.fields_filled])
      expect(schema.$defs.event.properties.fields_requested.items.enum).toContain(role);
  }
});
