# GBB tutorial tools

Developer-only source for **Ask me every time** and **Emergency reaction**. Everything specific to GBB is versioned here or under [the reusable music archive](../../docs/tutorials/assets/audio/salir-instrumental-v1/README.md). No Salir repository, absolute host checkout path, global npm package or patched SDK is required. This tool is not an application workspace and is excluded from distributed application/extension artifacts.

## Setup

Use the repository's pinned Bun toolchain. The qualified host has Node 26.2.0, Python 3.14.7 / NumPy 2.4.4 and FFmpeg 8.1.2. FFmpeg and ffprobe must be on PATH. The owner approved this isolated pinned development-only toolchain; its exact exceptions and scope are recorded in [the ownership and license decision](../../docs/adr/0052-gbb-owned-tutorial-production.md).

```bash
bun install --cwd tools/tutorials --frozen-lockfile --ignore-scripts
bun run check:video-tools
# Use an existing Python environment, or create an ignored project-local one.
python3 -m venv .output/tutorials/venv
.output/tutorials/venv/bin/pip install -r tools/tutorials/requirements.txt
bunx --cwd tools/tutorials playwright install chromium
```

Keep the Python environment's bin directory on PATH when running recipes. An existing compatible Chromium may be selected with `GBB_VIDEO_CHROME`; otherwise Playwright's installed Chromium is used. Chromium is installed once and reused across iterations. The recorder needs a sandbox-capable host or an explicitly trusted disposable container; the retained capture recipes use `--no-sandbox` as the original isolated recording environment did.

Local voice and alignment need approved cached Kokoro and Whisper model weights. Network downloads are not performed by narration, alignment, recording or tests. Explicitly cache the models with `node tools/tutorials/cache-models.mjs --download`; `HF_HUB_CACHE` selects the cache location (default `.output/tutorials/models`). Review model notices before downloading. No model weights are committed. If an ONNX native runtime is missing after the deliberately script-free install, review and run its pinned installation script separately; never enable arbitrary dependency lifecycle scripts globally.

## Review workflow

Create a new run instead of overwriting an approved cut. Commands always run from the GBB root:

```bash
bun run video prepare ask-every-time --run .output/tutorials/ask-review
bun run video doctor ask-every-time --run .output/tutorials/ask-review
bun run video narrate ask-every-time --run .output/tutorials/ask-review
bun run video align ask-every-time --run .output/tutorials/ask-review
# Keep the fixture server alive in a separate terminal.
bun run video serve ask-every-time --run .output/tutorials/ask-review
# In the recording terminal:
bun run video record ask-every-time --run .output/tutorials/ask-review
bun run video assemble ask-every-time --run .output/tutorials/ask-review
bun run video mix ask-every-time --run .output/tutorials/ask-review
bun run video check ask-every-time --run .output/tutorials/ask-review
```

For the second film, use `emergency-reaction` and another run directory; omit `mix`. Its selected soundtrack remains silence. Default fixture ports are 43991 and 44984. Optional `GBB_TUTORIAL_PORT` and `GBB_TUTORIAL_BASE_URL` must agree when overridden; fixtures bind to loopback only.

An approved `release.json` freezes narration, alignment, recording, assembly and mixing in that run; prepare another run for changes. Generated output symlinks are refused, except the exact local tool-module link. Recording subprocesses also disable Bun environment-file autoloading.

Preparation copies immutable source into the owned run and links only this GBB installation's tool modules. Generated files never modify tracked recipes. Keep the fixture server and browser installation running/reusable for quick iteration; repeat only the stage affected by an edit. Reprepare into a new run to adopt changed source. Raw recordings, provider caches and narration stems stay separate from final files. Assembly writes `production/ask-me-every-time.mp4` or `production/emergency-reaction.mp4`; optional first-film music writes `production/ask-me-every-time-music.mp4`. The check command produces `review-cut.json` with `approved: false`.

`audio/measured.json` and ASR words are bound to actual source hashes. A new voice, changed text or timeline requires fresh alignment, captions, action cues and review. Cached valid words are reused; a mismatched WAV causes alignment to run again. All illustrative activity and sample notifications stay labelled; a demonstration is not proof of actual push receipt or website sign-in.

The original premium source caches can be explicitly copied into a disposable run for migration qualification. Do not treat imported old evidence as a new render review. The [editorial skill](../../.agents/skills/living-tutorial-workflow/SKILL.md) requires full listening, visible boundary review and intended-device checks before a cut is called ready. Mechanical checks do not certify intelligibility or musical fit.

## Approved premium narration

Local Kokoro CPU/q8 with `af_heart`, natural speed, is the default review voice. The retained premium profile is Jacob L (`ERYeNqTplW8htIcCth1H`), model `eleven_v4`, stability 0.65, similarity 0.75, speed 1. Premium generation uses the exact serialized request shape previously qualified for these films; it does not depend on patched Argo/ElevenLabs SDK internals.

Only after approval of the narration and premium spend:

```bash
bun run video narrate ask-every-time --run .output/tutorials/ask-premium --voice premium --approve-external
```

The run must already be prepared. Supply `ELEVENLABS_API_KEY` through the operator environment or the existing GBB SOPS stores. Never put it in a command argument or source file. Each paid clip reserves a durable ledger before dispatch, caches the received MP3 and verifies its hash before reuse. An uncertain prior request is blocked rather than retried. A damaged cache requires investigation; deleting a ledger to force a retry can spend twice. No automatic voice auditions or paid tests are performed.

## Publication

Publication is a separate, explicitly authorized operation. It changes no existing video and has no delete/update-existing-video command. The only configured target is Salir AI (`UCYmgV_dqR4qtPJgf7h8ntdw`, `@salir-ai`) and the public GBB playlist (`PLfR0QpPVIIAI`). Supply `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN` through GBB's operator environment/SOPS, never a sibling checkout. OAuth sign-in/credential provisioning is an operator prerequisite, not part of rendering.

After human review, create `release.json` inside the run, using the exact hash from `review-cut.json`:

```json
{
  "approved": true,
  "media": "production/ask-me-every-time-music.mp4",
  "sha256": "REPLACE_WITH_EXACT_APPROVED_SHA256",
  "captions": "captions.srt",
  "title": "Grok Bot + Bitwarden: Approve each login request",
  "description": "Explain the lesson and clearly disclose simulated requests and notification delivery."
}
```

```bash
bun run video publish ask-every-time --run .output/tutorials/ask-premium --approve-external
bun run video status ask-every-time --run .output/tutorials/ask-premium
```

The publisher uploads once/private first. If processing or caption conversion is pending, repeat the same approved `publish` command to resume; it reuses the saved video ID. It confirms the named English caption track, playlist membership and public status before reporting `public_verified`. A failed caption conversion stops with `YOUTUBE_CAPTION_PROCESSING_FAILED`; inspect the remote caption track before resuming, rather than deleting the upload ledger. A status call makes no external publication writes. The operation has an exclusive local lock; after a crash, inspect the ledger and remote state before removing a stale lock. `upload_started` without an accepted ID is an uncertain outcome and deliberately blocks a duplicate upload. Reconcile that outcome manually. A public API status is not a check of viewer-device playback, copyright claims or actual audience understanding.

## Tests

```bash
bun run test:video
bun run format
bun run verify
bun run audit
```

The root verification gate discovers the tutorial tests automatically. They test portable staging, run ownership, environment restriction, provider payload/cache/concurrency behavior, asset hashes, source independence, and the complete publication state machine against an offline fake API. No keys, provider requests, real uploads or model downloads are required. The separate tool installation must also pass `bun run check:video-tools` and `bun audit --cwd tools/tutorials --audit-level=critical`. The launcher enforces this check before every stage. CI also checks source-policy lock binding without installing video tools. The exception is bound to the lockfile hash and complete installed package/version/license inventory; changed dependencies and unreviewed platform variants fail closed. The retained host qualification is Linux x64. Production dependency gates remain unchanged.

The migration smoke check uses real Chrome and the current local access-page implementation with fictional data, verifying notification routing, Allow/Deny and disconnect/refresh/JSONL download. Neither published film is modified by this setup migration.
