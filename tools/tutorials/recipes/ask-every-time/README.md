# Ask me every time recipe

This portable source recipe preserves the approved first film: conceptual branding, an actual recorded public setup guide, then the real GBB access UI wired to fictional requests and simulated notification delivery. It demonstrates individual Allow fill and Deny decisions, with three earned bronze checkpoints. It never opens a real vault, delivers credentials, proves physical push receipt or claims a website sign-in.

Use the repository's tutorial launcher to prepare a new run. The prepared run must contain `gbb-video-run.json`, runtime-only node_modules, and the staged `assets/` directory. Every command requires `GBB_TUTORIAL_RUN_DIR` and `GBB_TUTORIAL_REPO_ROOT`; source recipes refuse direct execution in the tracked tree.

Command order: narrate → align → serve → record → assemble → optional mix → review. Narration uses `scenes.json` and the selected local or approved premium profile. `align.mjs` runs source-hash-bound **offline** Whisper and regenerates captions, gesture cues and the public-browser idle holds from the new WAVs. It requires a previously cached `Xenova/whisper-base.en` model; it does not download one. Captures use demo ID `premium-app`, loopback port 43991 by default, and the Playwright-managed browser unless `GBB_VIDEO_CHROME` is set.

Assembly writes `production/ask-me-every-time.mp4`, narration-only WAV/MP3, captions and fresh mechanical evidence inside the run. First-film captions are a single selectable subtitle track. `mix.py` optionally creates a separate `production/ask-me-every-time-music.mp4`, preserving video/subtitle packets and narration speed/gain while adding the owner-approved original Salir instrumental from `docs/tutorials/assets/audio/salir-instrumental-v1/`. Mixing additionally requires NumPy and FFmpeg; the clean master and provenance remain in the durable music asset directory.

No archived review-completion scripts or historical pass claims are executed. Actual listening, full normal-speed playback, independent media review and publication approval remain separate gates for each new export. Existing published movies are never inputs or overwritten by this recipe.
