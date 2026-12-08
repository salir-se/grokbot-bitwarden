import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { env, pipeline } from "@huggingface/transformers";

// Alignment never downloads a model or transfers narration to a provider.
// Install/cache the model separately through the approved tooling setup first.
export async function transcribeRun() {
  const root = process.env.GBB_TUTORIAL_RUN_DIR;
  if (!root || !process.env.GBB_TUTORIAL_REPO_ROOT) throw new Error("VIDEO_RUN_ENV_REQUIRED");
  const receipt = JSON.parse(readFileSync(join(root, "gbb-video-run.json"), "utf8"));
  assert.equal(receipt.run_directory, resolve(root));
  assert.equal(receipt.repository, resolve(process.env.GBB_TUTORIAL_REPO_ROOT));
  const rows = JSON.parse(readFileSync(join(root, "audio/measured.json"), "utf8"));
  const model = "Xenova/whisper-base.en";
  env.allowRemoteModels = false;
  if (process.env.HF_HUB_CACHE) env.cacheDir = process.env.HF_HUB_CACHE;
  let engine;
  for (const row of rows) {
    if (!row.text.trim()) continue;
    assert.match(row.scene, /^[a-z0-9-]+$/);
    const source = resolve(root, row.file);
    assert(source.startsWith(resolve(root) + "/audio/"));
    assert.equal(createHash("sha256").update(readFileSync(source)).digest("hex"), row.sha256);
    const dest = join(root, "timing", row.scene + ".words.json");
    if (existsSync(dest)) {
      const cached = JSON.parse(readFileSync(dest, "utf8"));
      if (cached.source_sha256 === row.sha256 && cached.model === model) continue;
    }
    engine ??= await pipeline("automatic-speech-recognition", model, {
      device: "cpu",
      local_files_only: true,
    });
    const decoded = spawnSync(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-i",
        source,
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "f32le",
        "-",
      ],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    assert.equal(decoded.status, 0, "VIDEO_ASR_DECODE_FAILED");
    const b = decoded.stdout;
    const audio = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const result = await engine(audio, { return_timestamps: "word" });
    const words = (result.chunks ?? []).map((c) => ({
      text: c.text.trim(),
      start: c.timestamp[0],
      end: c.timestamp[1] ?? c.timestamp[0],
    }));
    assert(
      words.length &&
        words.every(
          (w) =>
            Number.isFinite(w.start) && w.end >= w.start && w.end <= row.duration_seconds + 0.2,
        ),
    );
    writeFileSync(
      dest,
      JSON.stringify(
        {
          scene: row.scene,
          source: row.file,
          source_sha256: row.sha256,
          engine: "Offline Whisper ONNX",
          model,
          approximate_timing: true,
          words,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      JSON.stringify({ scene: row.scene, words: words.length, source_sha256: row.sha256 }),
    );
  }
}
