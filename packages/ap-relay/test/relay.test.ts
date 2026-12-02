import { describe, expect, test } from "bun:test";

import relayWorker, {
  buildHealthResponse,
  isValidFrameSize,
  MAX_NOISE_MESSAGE_BYTES,
} from "../src/index.ts";

describe("@grokbot-bitwarden/ap-relay", () => {
  test("enforces MAX_NOISE_MESSAGE_BYTES (65,535 B)", () => {
    expect(isValidFrameSize(0)).toBe(false);
    expect(isValidFrameSize(1)).toBe(true);
    expect(isValidFrameSize(MAX_NOISE_MESSAGE_BYTES)).toBe(true);
    expect(isValidFrameSize(MAX_NOISE_MESSAGE_BYTES + 1)).toBe(false);
  });

  test("serves /health endpoint cleanly", async () => {
    const res = await relayWorker.fetch(new Request("https://relay.example.com/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(buildHealthResponse());
  });
});
