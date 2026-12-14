import { expect, test } from "bun:test";

import {
  PAIRING_CLIENT_HEADER,
  type PairingAttemptView,
  PairingRoom,
} from "../src/pairing-room.ts";
import { MemoryRuntime } from "./fixtures/pairing-runtime.ts";

test("a concurrent pairing burst preserves each client's allowance across a restart", async () => {
  // Given: one client requests 100 pairing links in the same instant.
  const runtime = new MemoryRuntime();
  let now = 1_700_000_000_000;
  const openRoom = () => new PairingRoom(runtime, { now: () => now });
  let room = openRoom();
  const issue = (client = "203.0.113.1") =>
    room.handle(
      new Request("https://pairing.example.test/pair/bootstrap", {
        method: "POST",
        headers: { [PAIRING_CLIENT_HEADER]: client },
      }),
    );

  // When: the room receives the entire burst before any request completes.
  const start = performance.now();
  const responses = await Promise.all(Array.from({ length: 100 }, () => issue()));
  const ms = performance.now() - start;
  if (process.env.GBB_TEST_REPORT_PHASES === "1") {
    console.log("GBB_TEST_PHASE " + JSON.stringify({ phase: "pairing.burst", ms }));
  }

  // Then: only 20 distinct links and connections are issued. Keep their values out of diagnostics.
  const admitted = responses.filter((response) => response.status === 200);
  expect(admitted.length).toBe(20);
  const links = await Promise.all(
    admitted.map((response) => response.json() as Promise<PairingAttemptView>),
  );
  expect(new Set(links.map((link) => link.pageUrl).filter(Boolean)).size).toBe(20);
  expect(new Set(links.map((link) => link.connection).filter(Boolean)).size).toBe(20);

  // And: every other request receives the same safe retry guidance.
  const limited = responses.filter((response) => response.status === 429);
  expect(limited.length).toBe(80);
  for (const response of limited) {
    const body = (await response.json()) as { error?: { code: string; retryAfterSeconds: number } };
    expect(response.headers.get("retry-after") === "60").toBe(true);
    expect(body.error?.code === "PAIRING_RATE_LIMITED" && body.error.retryAfterSeconds === 60).toBe(
      true,
    );
  }

  // And: a restart preserves the limit until the exact minute boundary without delaying another client.
  room = openRoom();
  expect((await issue("203.0.113.2")).status).toBe(200);
  now += 59_999;
  const early = await issue();
  expect(early.status).toBe(429);
  expect(early.headers.get("retry-after") === "1").toBe(true);
  now += 1;
  expect((await issue()).status).toBe(200);
});
