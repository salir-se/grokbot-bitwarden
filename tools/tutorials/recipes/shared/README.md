# Shared staged-run recipes

The launcher overlays this directory into an owned output run, then overlays one film directory. Relative imports intentionally target that prepared flat layout, not the tracked archive. Every operational script requires the run/repository environment and the matching `gbb-video-run.json` ownership marker. Source audio, timing, capture and media output stay in the run.

`align.mjs` invokes offline-only Whisper over fresh measured WAVs (or validates a matching existing word cache), then `align-plan.py` aligns the fixed approved caption phrases and consequential gestures to those new spans. It regenerates browser idle holds while retaining the original actual navigation motion. Approximate ASR timing is not pronunciation review, forced phonetic alignment or human listening. An absent model fails locally; models must be provisioned separately.

`assemble.py` validates scene/WAV hashes, places complete natural-speed PCM clips at actual Argo marks, assembles the relevant film, emits captions and a narration-only track, and decodes the final media. It reports review gates as pending rather than inheriting historical review results. Existing movies and their source directories are never modified. The first film retains selectable captions; the second burns its one caption layer during capture and exports sidecars without an embedded duplicate track.

The local fixture servers are for synthetic tutorials only and bind loopback. `GBB_VIDEO_CHROME` may select an explicitly provisioned browser; otherwise use the pinned Playwright-managed browser. The optional `GBB_TUTORIAL_PORT` and `GBB_TUTORIAL_BASE_URL` must agree when overriding the default film ports.
