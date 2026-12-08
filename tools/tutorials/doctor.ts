import { createHash } from "node:crypto";
import { join } from "node:path";

const repo = process.env.GBB_TUTORIAL_REPO_ROOT;
if (!repo) throw new Error("VIDEO_REPO_REQUIRED");
const missing: string[] = [];
for (const tool of ["node", "python3", "ffmpeg", "ffprobe"])
  if (!Bun.which(tool)) missing.push(tool);
if (
  Bun.which("python3") &&
  (await Bun.spawn(["python3", "-c", "import numpy"], { stdout: "ignore", stderr: "ignore" })
    .exited)
)
  missing.push("Python NumPy");
for (const name of ["@argo-video/cli", "playwright", "kokoro-js", "@huggingface/transformers"])
  if (!(await Bun.file(join(import.meta.dir, "node_modules", name, "package.json")).exists()))
    missing.push(name);
const manifest = await Bun.file(join(import.meta.dir, "assets/manifest.json")).json();
for (const asset of manifest.assets) {
  const file = Bun.file(join(import.meta.dir, "assets", asset.file));
  if (
    !(await file.exists()) ||
    createHash("sha256")
      .update(await file.bytes())
      .digest("hex") !== asset.sha256
  )
    missing.push("source asset " + asset.file);
}
console.log(
  JSON.stringify({
    state: missing.length ? "missing_prerequisites" : "toolchain_available",
    missing,
    models:
      "Offline-only during narration/alignment; cache approved model weights separately before use",
    secrets_checked: false,
    paid_requests: 0,
  }),
);
if (missing.length) process.exitCode = 1;
