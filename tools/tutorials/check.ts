import { createHash } from "node:crypto";
import { join } from "node:path";

const run = process.env.GBB_TUTORIAL_RUN_DIR;
if (!run) throw new Error("VIDEO_RUN_REQUIRED");
const owner = await Bun.file(join(run, "gbb-video-run.json")).json();
const name = owner.film === "ask-every-time" ? "ask-me-every-time" : "emergency-reaction";
const mixed = Bun.file(join(run, "production", name + "-music.mp4"));
const media = (await mixed.exists())
  ? "production/" + name + "-music.mp4"
  : "production/" + name + ".mp4";
const file = Bun.file(join(run, media));
if (!(await file.exists())) throw new Error("VIDEO_RENDER_MISSING");
const probe = Bun.spawn(
  ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", join(run, media)],
  { stdout: "pipe", stderr: "ignore" },
);
const output = JSON.parse(await new Response(probe.stdout).text());
if (
  (await probe.exited) ||
  !output.streams.some((x: any) => x.codec_type === "video") ||
  !output.streams.some((x: any) => x.codec_type === "audio") ||
  !(Number(output.format.duration) > 0)
)
  throw new Error("VIDEO_STREAMS_INVALID");
if (
  await Bun.spawn(["ffmpeg", "-v", "error", "-i", join(run, media), "-f", "null", "-"], {
    stdout: "ignore",
    stderr: "ignore",
  }).exited
)
  throw new Error("VIDEO_DECODE_FAILED");
const captions = await Bun.file(join(run, "captions.srt")).text();
if (!captions.includes(" --> ")) throw new Error("VIDEO_CAPTIONS_MISSING");
const receipt = {
  media,
  sha256: createHash("sha256")
    .update(await file.bytes())
    .digest("hex"),
  duration_seconds: Number(output.format.duration),
  captions: "captions.srt",
  full_decode: "passed",
  approved: false,
  state: "needs_owner_review",
  listening: "not_tested",
  publication: "not_performed",
};
await Bun.write(join(run, "review-cut.json"), JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify(receipt));
