// Outcome test: the public Worker bounds diagnostic input before parsing or reflecting it.
// outcome-flags: these public companion routes have no feature flag.
import { describe, expect, test } from "bun:test";

import worker from "../src/worker.ts";

const MAX_BODY_BYTES = 65_536;
const endpoint = "https://mcp.example.com/mcp";
const ping = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
const post = (body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
  worker.fetch(
    new Request(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
  );

describe("public MCP request byte budget", () => {
  test("accepts a complete request exactly at the byte ceiling", async () => {
    // Given: a valid client request padded exactly to the diagnostic input limit
    const body = ping + " ".repeat(MAX_BODY_BYTES - ping.length);

    // When: the public Worker reads the request
    const response = await post(body);

    // Then: the request still completes with its original correlation identifier
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  test.each([" ", "é"])(
    "rejects excess UTF-8 bytes despite a misleading content length",
    async (padding) => {
      // Given: a request over the byte limit, including multibyte text that fits a character-only limit
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "ping",
        params: {
          diagnostic: padding.repeat(MAX_BODY_BYTES / (padding === "é" ? 2 : 1)),
        },
      });

      // When: an untrusted client understates its content length
      const response = await post(body, { "content-length": "1" });

      // Then: the Worker refuses the body with a bounded non-reflecting error
      expect(response.status).toBe(413);
      expect((await response.text()).length).toBeLessThan(512);
    },
  );

  test("cancels a chunked body immediately after it crosses the byte ceiling", async () => {
    // Given: an unbounded client upload with no content-length header
    let reads = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads > 5) throw new Error("The Worker read beyond its input budget");
          controller.enqueue(new Uint8Array(16_384).fill(32));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );

    // When: the public Worker receives enough chunks to exceed its limit
    const response = await post(body);

    // Then: it rejects without waiting for or buffering the rest of the upload
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(reads).toBe(5);
  });

  test("accepts a ceiling-sized UTF-8 body split inside a multibyte character", async () => {
    // Given: a complete valid request at the byte ceiling, split inside a diagnostic character
    const empty = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { note: "" } });
    const note = "é".repeat(Math.floor((MAX_BODY_BYTES - empty.length) / 2));
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { note } });
    const bytes = new TextEncoder().encode(
      text + " ".repeat(MAX_BODY_BYTES - new TextEncoder().encode(text).length),
    );
    const split = bytes.indexOf(0xc3) + 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, split));
        controller.enqueue(bytes.subarray(split));
        controller.close();
      },
    });

    // When: the Worker receives the encoded character in separate network chunks
    const response = await post(body);

    // Then: it decodes the complete bounded request without corrupting its text
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  test("preserves the oversized response if upload cancellation itself fails", async () => {
    // Given: an oversized upload whose transport fails during cancellation
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BODY_BYTES + 1));
      },
      cancel() {
        throw new Error("Synthetic cancellation failure");
      },
    });

    // When: the Worker cancels it after detecting the excessive byte count
    const response = await post(body);

    // Then: the client still receives the deterministic oversized-request result
    expect(response.status).toBe(413);
    expect(await response.text()).not.toContain("Synthetic cancellation failure");
  });

  test("classifies a failed body read without reflecting the transport error", async () => {
    // Given: an upload stream that fails with sensitive diagnostic text
    const sensitive = `${"a".repeat(64)}_${"b".repeat(64)}`;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error(sensitive));
      },
    });

    // When: the public Worker attempts to read it
    const response = await post(body);

    // Then: the client receives a fixed malformed-request error instead of an unhandled failure
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(sensitive);
  });
});
