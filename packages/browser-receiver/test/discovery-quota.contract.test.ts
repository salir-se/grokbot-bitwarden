import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createConnectionId, type RequestScope } from "@salir/gbb-common/browser";

import { ReceiverItemDiscovery } from "../src/discovery.ts";
import { openDiscoveryAuthorityFixture } from "./fixtures/discovery-authority.ts";

test("the discovery component shares a durable hourly quota across contexts, instances and reopen", async () => {
  // Given: two receiver components use independent connections to one actual SQLite test authority.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-discovery-quota-"));
  const path = join(scratch, "authority.sqlite");
  let time = 1760000000000;
  const scope: RequestScope = {
    user_id: "owner",
    connection_id: createConnectionId(time),
    conversation_id: "conversation-a",
    agent_id: "agent",
    browser_id: "browser",
    receiver_epoch: crypto.randomUUID(),
  };
  const marker = `private-vault-${crypto.randomUUID()}`;
  let calls = 0;
  const provider = {
    search: async () => {
      calls++;
      return {
        status: "ok",
        items: [{ internalItemId: marker, name: "Work login", hosts: ["example.test"] }],
        truncated: false,
      };
    },
  };
  const first = openDiscoveryAuthorityFixture(path, scope, () => time);
  const second = openDiscoveryAuthorityFixture(path, scope, () => time);
  const receivers = [first, second].map(
    (authority) =>
      new ReceiverItemDiscovery(scope, { ...authority.ports, provider, now: () => time }),
  );
  let reopened: ReturnType<typeof openDiscoveryAuthorityFixture> | undefined;
  let afterRestart: ReceiverItemDiscovery | undefined;
  try {
    // When: independent contexts race forty query attempts against the connection's thirty-query budget.
    const outcomes = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        receivers[index % 2]!.search(
          { ...scope, conversation_id: "conversation-" + index },
          { query: "work" },
        ).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, code: error.message }),
        ),
      ),
    );

    // Then: only thirty provider queries execute, and all excess attempts fail before metadata is read.
    expect(outcomes.filter((value) => value.ok)).toHaveLength(30);
    expect(
      outcomes
        .filter((value) => !value.ok)
        .every((value) => "code" in value && value.code === "RATE_LIMITED"),
    ).toBe(true);
    expect(calls).toBe(30);
    for (const receiver of receivers) receiver.revoke();
    first.close();
    second.close();
    reopened = openDiscoveryAuthorityFixture(path, scope, () => time);
    afterRestart = new ReceiverItemDiscovery(scope, {
      ...reopened.ports,
      provider,
      now: () => time,
    });
    await expect(afterRestart.search(scope, { query: "work" })).rejects.toThrow("RATE_LIMITED");
    time += 3599999;
    await expect(afterRestart.search(scope, { query: "work" })).rejects.toThrow("RATE_LIMITED");
    time++;
    expect((await afterRestart.search(scope, { query: "work" })).items).toHaveLength(1);

    // And: the durable authority stores policy/quota metadata, never the receiver's raw vault mapping.
    expect((await readFile(path)).includes(Buffer.from(marker))).toBe(false);
  } finally {
    receivers.forEach((receiver) => receiver.revoke());
    afterRestart?.revoke();
    first.close();
    second.close();
    reopened?.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the durable quota reservation compares current owner policy and retains its clock rollback fence", async () => {
  // Given: an actual test authority has observed a policy revision and a monotonically increasing clock.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-discovery-policy-"));
  let time = 1760000000000;
  const scope: RequestScope = {
    user_id: "owner",
    connection_id: createConnectionId(time),
    conversation_id: "conversation",
    agent_id: "agent",
    browser_id: "browser",
    receiver_epoch: crypto.randomUUID(),
  };
  const authority = openDiscoveryAuthorityFixture(
    join(scratch, "authority.sqlite"),
    scope,
    () => time,
  );
  try {
    const revision = (await authority.ports.policy.inspect(scope)).revision;
    authority.setOptIn(false);

    // When: a reservation races an owner opt-out or presents another owner's scope.
    expect(
      await authority.ports.quota.reserve({
        scope,
        request_id: crypto.randomUUID(),
        policy_revision: revision,
      }),
    ).toBe("unavailable");
    authority.setOptIn(true);
    const current = (await authority.ports.policy.inspect(scope)).revision;
    const request = { scope, request_id: crypto.randomUUID(), policy_revision: current };
    expect(await authority.ports.quota.reserve(request)).toBe("reserved");
    expect(await authority.ports.quota.reserve(request)).toBe("reserved");
    expect(
      await authority.ports.quota.reserve({ ...request, scope: { ...scope, user_id: "foreign" } }),
    ).toBe("unavailable");
    time--;

    // Then: policy changes and clock rollback cannot turn a stale reservation into new query permission.
    expect(
      await authority.ports.quota.reserve({ ...request, request_id: crypto.randomUUID() }),
    ).toBe("unavailable");
  } finally {
    authority.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
