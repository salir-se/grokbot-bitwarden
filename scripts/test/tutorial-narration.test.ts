import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { premiumAudio, premiumBody } from "../../tools/tutorials/narration.ts";

const profile = {
  voice: "ERYeNqTplW8htIcCth1H",
  model: "eleven_v4",
  stability: 0.65,
  similarity_boost: 0.75,
  speed: 1,
};
const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

test("serializes the approved Salir voice settings without relying on a patched SDK", () => {
  // Given: the owner's selected narrator and natural playback speed.
  const body = premiumBody("Approved narration.", profile);

  // When: the provider request is constructed.
  expect(body).toEqual({
    text: "Approved narration.",
    model_id: "eleven_v4",
    voice_settings: { stability: 0.65, similarity_boost: 0.75 },
  });

  // Then: unsupported profiles and missing narration fail before any paid request.
  for (const bad of [
    { ...profile, speed: 2 },
    { ...profile, stability: 4 },
    { ...profile, voice: "" },
  ])
    expect(() => premiumBody("Text", bad)).toThrow("VOICE_PROFILE_INVALID");
  expect(() => premiumBody("", profile)).toThrow("NARRATION_INVALID");
});

test("stores provider audio once and reuses the hash-verified cache", async () => {
  // Given: a disposable run and an offline provider stub.
  const cache = await mkdtemp(join(tmpdir(), "gbb-voice-"));
  scratch.push(cache);
  let requests = 0;
  const fetcher = async (_url: string, init: RequestInit) => {
    requests++;
    expect(JSON.parse(String(init.body))).toEqual(premiumBody("Approved narration.", profile));
    expect(new Headers(init.headers).get("xi-api-key")).toBe("test-key");
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
  };

  // When: the same approved clip is requested twice.
  const one = await premiumAudio(cache, "Approved narration.", profile, "test-key", fetcher);
  const two = await premiumAudio(cache, "Approved narration.", profile, "test-key", fetcher);

  // Then: the provider is called once and both callers get the same verified bytes.
  expect(one.key).toBe(two.key);
  expect(requests).toBe(1);
  expect(two.bytes).toEqual(one.bytes);
  expect(JSON.stringify(two)).not.toContain("test-key");

  // And: damaged cached audio cannot silently trigger another paid request.
  await writeFile(join(cache, one.key + ".mp3"), "damaged");
  await expect(
    premiumAudio(cache, "Approved narration.", profile, "test-key", fetcher),
  ).rejects.toThrow("PREMIUM_CACHE_INVALID");
  expect(requests).toBe(1);
});

test("blocks blind retries after an uncertain paid request without logging credentials", async () => {
  // Given: a provider failure after the durable request reservation.
  const cache = await mkdtemp(join(tmpdir(), "gbb-voice-failure-"));
  scratch.push(cache);
  let requests = 0;
  const fetcher = async () => {
    requests++;
    return new Response("private provider diagnostic", { status: 503 });
  };

  // When: generation fails and the operator tries the same clip again.
  await expect(premiumAudio(cache, "Text", profile, "private-key", fetcher)).rejects.toThrow(
    "PREMIUM_REQUEST_FAILED",
  );
  await expect(premiumAudio(cache, "Text", profile, "private-key", fetcher)).rejects.toThrow(
    "PREMIUM_REQUEST_UNCERTAIN",
  );

  // Then: the failed request is never automatically repeated.
  expect(requests).toBe(1);
  await expect(premiumAudio(cache, "Text", profile, "", fetcher)).rejects.toThrow(
    "ELEVENLABS_KEY_REQUIRED",
  );
});

test("concurrent narration runs cannot dispatch the same paid clip twice", async () => {
  // Given: one paid request is still in flight.
  const cache = await mkdtemp(join(tmpdir(), "gbb-voice-concurrent-"));
  scratch.push(cache);
  let dispatch!: () => void, finish!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    dispatch = resolve;
  });
  const completed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let requests = 0;
  const fetcher = async () => {
    requests++;
    dispatch();
    await completed;
    return new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } });
  };

  // When: a second process attempts the same clip before completion.
  const first = premiumAudio(cache, "Same clip", profile, "test-key", fetcher);
  await dispatched;
  await expect(premiumAudio(cache, "Same clip", profile, "test-key", fetcher)).rejects.toThrow(
    "PREMIUM_REQUEST_UNCERTAIN",
  );
  finish();
  await first;

  // Then: the provider received exactly one request.
  expect(requests).toBe(1);
});
