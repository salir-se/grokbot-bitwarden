import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { env, pipeline } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
if (process.argv.length !== 3 || process.argv[2] !== "--download")
  throw new Error("Explicit --download is required; normal production is offline.");
env.cacheDir =
  process.env.HF_HUB_CACHE ??
  resolve(fileURLToPath(new URL("../..", import.meta.url)), ".output/tutorials/models");
env.allowRemoteModels = true;
await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
  device: "cpu",
  dtype: "q8",
});
await pipeline("automatic-speech-recognition", "Xenova/whisper-base.en", { device: "cpu" });
console.log("Public local-model weights cached. No narration or provider request was made.");
