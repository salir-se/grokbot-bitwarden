import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface VoiceProfile {
  voice: string;
  model: string;
  stability: number;
  similarity_boost: number;
  speed: number;
}

export function premiumBody(text: string, profile: VoiceProfile) {
  if (!text.trim() || text.length > 12000) throw new Error("NARRATION_INVALID");
  if (
    !/^[A-Za-z0-9]{10,64}$/.test(profile.voice) ||
    profile.model !== "eleven_v4" ||
    profile.speed !== 1 ||
    ![profile.stability, profile.similarity_boost].every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 1,
    )
  )
    throw new Error("VOICE_PROFILE_INVALID");
  return {
    text,
    model_id: profile.model,
    voice_settings: { stability: profile.stability, similarity_boost: profile.similarity_boost },
  };
}

export async function premiumAudio(
  cache: string,
  text: string,
  profile: VoiceProfile,
  apiKey: string,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  const body = premiumBody(text, profile);
  if (!apiKey) throw new Error("ELEVENLABS_KEY_REQUIRED");
  const key = createHash("sha256").update(JSON.stringify({ profile, body })).digest("hex");
  const audioPath = join(cache, key + ".mp3"),
    ledgerPath = join(cache, key + ".request.json");
  await mkdir(cache, { recursive: true });
  if (await Bun.file(audioPath).exists()) {
    const bytes = new Uint8Array(await readFile(audioPath));
    let ledger;
    try {
      ledger = await Bun.file(ledgerPath).json();
    } catch {
      throw new Error("PREMIUM_CACHE_INVALID");
    }
    if (
      ledger.provider_sha256 !== createHash("sha256").update(bytes).digest("hex") ||
      !bytes.length
    )
      throw new Error("PREMIUM_CACHE_INVALID");
    return { key, bytes, cached: true };
  }
  // Reserve before dispatch so a crash or concurrent invocation cannot spend twice.
  try {
    await writeFile(
      ledgerPath,
      JSON.stringify({ status: "request_started", requests: 1, key }) + "\n",
      { flag: "wx", mode: 0o600 },
    );
  } catch {
    throw new Error("PREMIUM_REQUEST_UNCERTAIN");
  }
  try {
    const response = await fetcher("https://api.elevenlabs.io/v1/text-to-speech/" + profile.voice, {
      method: "POST",
      redirect: "error",
      headers: { "xi-api-key": apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify(body),
    });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/"))
      throw new Error();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 64 * 1024 * 1024) throw new Error();
    await writeFile(audioPath, bytes, { flag: "wx", mode: 0o600 });
    await writeFile(
      ledgerPath,
      JSON.stringify({
        status: "provider_audio_cached",
        requests: 1,
        key,
        provider_sha256: createHash("sha256").update(bytes).digest("hex"),
      }) + "\n",
    );
    return { key, bytes, cached: false };
  } catch {
    throw new Error("PREMIUM_REQUEST_FAILED");
  }
}
