# Page fonts

Self-hosted Latin subsets of Roboto Slab (display, variable 100–900) and Roboto Condensed (text, 400/700), under Apache-2.0. Original source URLs, source hashes, output hashes and complete licenses are preserved in `fonts.json`. Copyright 2018 The Roboto Slab Project Authors; Copyright Google Inc. and the Roboto Project Authors as recorded in the source font metadata and licenses. No runtime font service is used.

Converted with FontTools 4.61.1 (`pyftsubset --flavor=woff2 --unicodes=U+0000-024F,U+2000-206F,U+20AC --layout-features='*' --name-IDs='*'`). Font names and license metadata remain embedded. Other characters use the configured local fallbacks. Application builds use the committed bytes without downloading or converting fonts.

The install build writes these assets and license notices under `/fonts/`; the companion serves the same fonts and notices under `/pair/fonts/`. Focused tests verify font signatures, hashes, local-only loading, notices and browser font readiness.
