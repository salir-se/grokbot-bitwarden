# ADR-046: Static landing HTML with small browser enhancements

**Date**: 2026-12-06
**Status**: Proposed; owner approved implementation and staging qualification
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The owner requires 100 in every Lighthouse category for both desktop and mobile, verified across three consecutive clean runs with the existing settings. The landing is rendered at build time and has two interactive copy buttons. Its 207 KB production React client duplicates already-rendered content and source-specific prompt generation for those controls. Fonts and the original full-resolution logo dominate transferred bytes.

## Decision Drivers

- Preserve the approved artwork, typography, complete setup prompt and keyboard controls.
- Minimize initial transfer, layout shifts and browser execution.
- Keep source-specific copy text under one build-time authority.
- Retain the same mobile throttling, audit categories and security gates.

## Considered Options

1. Optimize assets while keeping hydration: smaller change, but measured mobile performance remained 99 after font preloading and a smaller logo.
2. Keep React for build-time HTML and use a small native copy handler: chosen after that measurement; the page needs no browser component state beyond copy feedback.
3. Replace the rendering framework: unnecessary scope and no measured benefit for this page.

## Decision

React remains the build-time renderer. The browser reads the exact server-rendered preview on explicit copy clicks and reports success or a fixed failure message, focusing the preview for manual copying when clipboard access fails. It receives no React hydration runtime, duplicate prompt or browser-side staging/source configuration. Existing links and visible instructions work without JavaScript.

The landing preloads the three existing, unchanged same-origin WOFF2 fonts with the matching anonymous CORS mode. It displays a losslessly encoded 256px WebP derivative of the full square artwork. The original PNG and font bytes/notices remain intact; the access page keeps its existing assets and independent runtime. Visual tests qualify the derived presentation.

## Consequences

The browser script becomes approximately 0.4 KB instead of 207 KB, and the displayed logo approximately 14 KB instead of 195 KB. Build-time React dependencies remain necessary. Adding substantial future browser state should prompt a fresh measured choice rather than silently restoring hydration.

## Validation

Existing real Chrome tests continue to compare exact copied prompts against build-specific content, test keyboard scrolling, accessible names, contrast and reviewed pixels. Clipboard denial has an explicit feedback/focus regression. Asset smoke tests retain original hashes, enforce a small client/logo budget and check early font discovery. Three consecutive desktop and mobile Lighthouse runs must each score 100 in every category using fresh profiles and unchanged scoring/throttling; retain all reports. These synthetic checks do not certify every physical device or future network condition.

The first live staging run after removing hydration scored mobile performance 99 with LCP 2.1 seconds and 136,048 font bytes, despite six local 100-score runs. The follow-up instances the landing-only Roboto Slab face at its existing CSS weight 550 and subsets the fixed English landing faces, reducing active font bytes to 67,308 while retaining original assets, hinting, names, licenses and access-page fonts. Existing desktop/mobile visual baselines pass without updates. The original live report remains retained; a later clean six-run staging sequence must still qualify the final build.
