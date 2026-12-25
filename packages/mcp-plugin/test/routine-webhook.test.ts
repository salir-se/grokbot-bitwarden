import { expect, test } from "bun:test";

import { createRoutineWebhook, ownerRoutine } from "../src/routine-webhook.ts";

test("only an operator-provisioned HTTPS routine can receive a bounded wake-up", async () => {
  // Given: a verified destination and private sender key held only by the Worker
  const config = {
    id: crypto.randomUUID(),
    url: "https://routine.example.com/incoming",
    key: "synthetic-sender-key",
  };
  const calls: Request[] = [];
  const routine = createRoutineWebhook(JSON.stringify(config), async (request) => {
    calls.push(request);
    return Response.redirect("https://elsewhere.example.com");
  })!;
  // When: the routine tries to redirect the authenticated delivery
  const operation_id = crypto.randomUUID();
  expect(await routine.send("fill_ready", operation_id)).toBe(false);

  // Then: no second destination receives the key and the body carries no connection or website
  expect(calls).toHaveLength(1);
  const request = calls[0]!;
  expect(request.url).toBe(config.url);
  expect(request.method).toBe("POST");
  expect(request.redirect).toBe("manual");
  expect(request.headers.get("authorization") === "Bearer " + config.key).toBe(true);
  expect(await request.json()).toEqual({ event: "fill_ready", operation_id });
  expect(JSON.stringify(routine)).not.toContain(config.key);

  // And: invalid configuration stays disabled
  for (const raw of [
    undefined,
    "{",
    ...[
      "http://example.com/a",
      "https://127.0.0.1/a",
      "https://user@example.com/a",
      "https://example.com:444/a",
      "https://example.com/a#x",
    ].map((url) => JSON.stringify({ ...config, url })),
    JSON.stringify({ ...config, key: "bad\nheader" }),
    JSON.stringify({ ...config, id: "bad" }),
  ])
    expect(createRoutineWebhook(raw)).toBeNull();
});

test("routine failure cannot turn a fill into a retry", async () => {
  // Given: a provisioned routine whose provider may reject a delivery
  const raw = JSON.stringify({
    id: crypto.randomUUID(),
    url: "https://routine.example.com/incoming",
    key: "synthetic-sender-key",
  });
  // When: one event is accepted and a later transport fails
  const ok = createRoutineWebhook(raw, async () => new Response(null))!;
  const down = createRoutineWebhook(raw, async () => {
    throw Error("private-canary");
  })!;
  // Then: only fixed outcomes cross the boundary
  expect(await ok.send("fill_completed", crypto.randomUUID())).toBe(true);
  expect(await down.send("fill_ready", crypto.randomUUID())).toBe(false);
});

test("private setup only verifies the exact Grok Bot route for the requested routine", async () => {
  // Given: an owner chose one routine on the unlocked page
  const id = crypto.randomUUID();
  const url = "https://api2.cursor.sh/automations/webhook/" + id;
  const key = "crsr_synthetic_test_sender";
  const requests: Request[] = [];
  const post = async (request: Request) => {
    requests.push(request);
    return new Response();
  };

  // When: another routine, a lookalike or an altered destination is supplied
  for (const other of [
    url.replace(id, crypto.randomUUID()),
    url + "?x",
    url + "#x",
    url + "/",
    url.replace("api2.", "other."),
    url.replace("https:", "http:"),
    "https://api.grok.com/webhooks/" + id,
  ]) {
    expect(ownerRoutine({ id, url: other, key }, post)).toBeNull();
  }
  // Then: only the exact destination receives a verification event
  expect(await ownerRoutine({ id, url, key }, post)?.verify()).toBe(true);
  expect(requests.map((r) => r.url)).toEqual([url]);
  expect(await requests[0]!.json()).toEqual({ event: "verification" });
});
