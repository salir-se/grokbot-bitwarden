# Salir instrumental v1

Reusable original Salir music for Grok Bot Bitwarden tutorials. The composition is Salir’s existing **score v3**: 69.5 seconds, 48 kHz stereo, 124 BPM. This package introduces no new composition.

- `salir-instrumental-v1.flac` — clean lossless master. Its decoded PCM matches the regenerated WAV exactly.
- `salir-instrumental-v1-preview.mp3` — compact listening preview at the original master level.
- `render-score.py` — unchanged original NumPy generator.
- `provenance.json` — source commit, file hashes, owner authorization and tool versions.
- `mix-settings.json` — quiet narration-bed defaults; measure and review each new mix.

Salir’s `design/video/README.md` describes this music as original NumPy synthesis with no third-party rights. The generator uses oscillators and generated noise, with no sampled audio. On 2026-12-07, the project owner selected this instrumental and asked that it be saved for reuse. This records project provenance and owner authorization; it does not assert an external stock-music or CC0 license. Retain the Salir attribution and provenance when reusing it. Publication remains a separate action.

To regenerate, run `python3 /absolute/path/to/render-score.py` with NumPy available, from an owned output directory such as the tutorial run’s ignored `source/` directory. It writes `score.wav` in that current directory. Convert that WAV with FFmpeg FLAC for a lossless master. Do not extract music from a mixed video. No paid music provider is used.

The first-video review mix is recorded under `.output/tutorials/skill-install-v1.4.1/ask-premium-v12-music/`. It preserves the original video and subtitle packets, keeps narration gain and speed at 1, and crossfades and ducks this score quietly. Listening and typical-device checks remain pending; level measurements do not certify musical fit or intelligibility.
