import { expect, test } from "bun:test";

import relayWorker, { isValidFrameSize } from "../src/index.ts";

test("the relay accepts complete Noise messages up to and including 65,535 bytes", () => {
  // Given: a peer sends the smallest and largest legal messages.
  // When: the relay checks each payload length.
  const allowed = [1, 65_535].map(isValidFrameSize);

  // Then: both boundary sizes are usable.
  expect(allowed).toEqual([true, true]);

  // And: an empty, fractional or oversized message cannot pass the same check.
  for (const invalid of [-1, 0, 0.5, 65_536]) expect(isValidFrameSize(invalid)).toBe(false);
});

test("a peer can confirm the relay protocol and message limits before connecting", async () => {
  // Given: a peer has no connection or credentials.
  const request = new Request("https://relay.example.com/health");

  // When: it checks compatibility before opening a socket.
  const response = await relayWorker.fetch(request);

  // Then: the public response identifies the service and its limits without connection data.
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual({
    ok: true,
    service: "ap-relay",
    protocol: "agent-access-v0",
    maxFrameBytes: 263_164,
    maxNoisePayloadBytes: 65_535,
  });
});
