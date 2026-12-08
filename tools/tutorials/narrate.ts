import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { premiumAudio, type VoiceProfile } from "./narration.ts";

const root = process.env.GBB_TUTORIAL_RUN_DIR;
if (!root || !["local", "premium"].includes(process.argv[2] ?? ""))
  throw new Error("NARRATION_RUN_REQUIRED");
const premium = process.argv[2] === "premium";
const profile: VoiceProfile = await Bun.file(join(root, "profile.json")).json();
const scenes: Array<{ scene: string; text: string; hold_seconds?: number }> = await Bun.file(
  join(root, "scenes.json"),
).json();
const cache = join(root, "audio/cache");
await mkdir(cache, { recursive: true });
let localEngine:
  | { generate: (text: string, options: { voice: string; speed: number }) => Promise<Buffer> }
  | undefined;
if (!premium) {
  const { env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  if (process.env.HF_HUB_CACHE) env.cacheDir = process.env.HF_HUB_CACHE;
  const { engines } = await import("@argo-video/cli");
  localEngine = engines.kokoro({ device: "cpu", dtype: "q8" });
}
const measured = [];
for (const scene of scenes) {
  if (!/^[a-z0-9-]+$/.test(scene.scene)) throw new Error("NARRATION_SCENE_INVALID");
  const file = join("audio", scene.scene + ".wav"),
    target = join(root, file);
  let key: string | undefined;
  const command = ["ffmpeg", "-v", "error", "-y"];
  if (!scene.text.trim()) command.push("-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", "3");
  else if (premium) {
    const audio = await premiumAudio(
      cache,
      scene.text,
      profile,
      process.env.ELEVENLABS_API_KEY ?? "",
    );
    key = audio.key;
    command.push("-i", join(cache, key + ".mp3"));
  } else {
    const localKey = createHash("sha256")
      .update("kokoro-af_heart-speed1:" + scene.text)
      .digest("hex");
    const localPath = join(cache, localKey + ".wav");
    if (!(await Bun.file(localPath).exists()))
      await writeFile(
        localPath,
        await localEngine!.generate(scene.text, { voice: "af_heart", speed: 1 }),
      );
    command.push("-i", localPath);
  }
  command.push("-ar", "24000", "-ac", "1", "-c:a", "pcm_f32le", target);
  if (await Bun.spawn(command, { stdout: "ignore", stderr: "ignore" }).exited)
    throw new Error("NARRATION_CONVERSION_FAILED");
  const probe = Bun.spawn(
    [
      "ffprobe",
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      target,
    ],
    { stdout: "pipe", stderr: "ignore" },
  );
  const duration = Number((await new Response(probe.stdout).text()).trim());
  if ((await probe.exited) || !Number.isFinite(duration) || duration <= 0 || duration > 180)
    throw new Error("NARRATION_DURATION_INVALID");
  const sha256 = createHash("sha256")
    .update(await readFile(target))
    .digest("hex");
  measured.push({
    ...scene,
    file,
    duration_seconds: duration,
    sha256,
    ...(key ? { cache_key: key } : {}),
    voice_profile: premium ? profile : { engine: "kokoro", voice: "af_heart", speed: 1 },
  });
  if (key) {
    const ledgerPath = join(cache, key + ".request.json");
    const ledger = await Bun.file(ledgerPath).json();
    await writeFile(
      ledgerPath,
      JSON.stringify({ ...ledger, status: "cached_complete", wav_sha256: sha256 }) + "\n",
    );
  }
  await writeFile(join(root, "audio/measured.json"), JSON.stringify(measured, null, 2) + "\n");
  console.log(
    JSON.stringify({
      scene: scene.scene,
      duration_seconds: duration,
      voice: premium ? "approved-premium" : "local",
    }),
  );
}
