# ADR-052: Keep GBB tutorial production in the GBB repository

**Date**: 2026-12-08
**Status**: Accepted; owner approved the migration and isolated video-tool license exception on 2026-12-08
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The published GBB films were assembled from ignored local runs. Production scripts imported helpers and dependencies by absolute paths into a separate Salir checkout. The latest soundtrack assets were uncommitted. Another GBB maintainer could not recover the setup from a normal checkout, and a public YouTube URL did not provide the editable production source.

The owner directed GBB-specific video setup into this repository, preserving both films, the selected Jacob L narrator and original Salir instrumental. Moving the setup must not publish, spend on speech generation, copy operator secrets, alter existing videos or weaken application distribution rules.

## Decision Drivers

- GBB maintainers need versioned, reviewable source independent of sibling checkouts.
- Approved narration, concept art, meaningful progress checkpoints and truthful demonstration labels must survive migration.
- Repeatable local review should reuse installed tools and hash-bound caches.
- Premium requests must not be blindly repeated after uncertain acceptance.
- Public publication requires exact-media approval, the correct channel and observed processing/caption/playlist state.
- Development media dependencies must remain separate from application and extension artifacts.

## Considered Options

### Keep scripts in ignored runs or Salir

- **Pros**: No immediate migration.
- **Cons**: GBB source cannot reconstruct its own content; host paths and uncommitted files remain required.

### Version GBB-specific production under tools/tutorials (Chosen)

- **Pros**: Source, immutable assets, independent tool lockfile and tests travel with GBB; generated media stays outside Git.
- **Cons**: Maintainers install a separate media toolchain and cache model weights. Tool licensing requires the explicit scoped decision and retained qualification below.

### Create a general shared video platform

- **Pros**: Could support multiple products.
- **Cons**: Adds a new cross-product dependency and publication surface beyond these two films.

## Decision

Keep developer-only recipes and approved source assets under `tools/tutorials/`, reusable music under `docs/tutorials/assets/audio/`, and the portable Bun entrypoint under `scripts/`. Stage each run into a new owned directory under `.output/tutorials/`. Resolve GBB source from the current checkout and installed dependencies from the isolated tool directory; never import a local Salir checkout.

Local narration and recording use a restricted environment. Premium narration requires an explicit opt-in and keeps a per-clip durable request reservation and verified audio cache. Alignment is offline and tied to the actual WAV hash. Source scenarios retain their existing product-truth and simulation boundaries; migration does not qualify a real push, live vault or completed sign-in.

Publication uses GBB-local OAuth environment inputs, a hash-bound owner-approved release manifest and a resumable operation ledger. It initially uploads privately, waits for processing and the named English caption track, confirms membership in the owner-selected playlist and verifies public status. It offers no operation for deleting or changing existing videos. A crashed publication lock or uncertain upload is reconciled before another attempt.

The application dependency-license allowlist and its checker remain unchanged. On 2026-12-08 the owner approved the isolated video-tool exception. It covers only the private development toolchain under `tools/tutorials`, using the exact lockfile hash and package/version/license entries in [the scoped policy](../../tools/tutorials/license-policy.json). The qualified installed inventory is recorded separately in [dependency licenses](../../tools/tutorials/dependency-licenses.json). GSAP/custom, LGPL libvips, BlueOak and dual MIT/CC0 declarations are not exceptions for application, product CLI, Worker, npm or extension artifacts. These tools must not be imported, bundled or redistributed with those artifacts.

`bun run check:video-tools` first applies the unchanged strict license scanner, then accepts only the exact owner-reviewed isolated exceptions. A lockfile change, changed package version/license or a newly unreviewed host variant requires qualification again; the production gate still rejects these licenses. The retained inventory qualifies Linux x64 and does not claim another platform was tested.

## Consequences

### Positive

- A GBB checkout contains both films' narration, fixtures, demos, source assets and runnable production commands.
- Existing approved media and uploads remain untouched.
- Recording cannot inherit infrastructure credentials; paid/provider operations are explicit and retry-aware.

### Negative

- FFmpeg, Node, Python/NumPy, Chromium and offline model weights remain operator toolchain prerequisites.
- The tool lockfile, source notices and published-reference records require maintenance independently of application dependencies.

### Neutral

- Mechanical checks never certify perceptual clarity, musical fit or human learning. Each new cut still needs listening and visual review.
- GBB records Salir provenance without moving unrelated Salir tutorial work.

## Implementation Requirements

- Version both portable recipes, source assets and music provenance.
- Keep generated outputs and plaintext secrets outside Git.
- Test prepared-run ownership, provider serialization, retry safety and publication against offline services.
- Qualify fixtures and media operations locally before a draft PR; preserve unresolved license/review limits explicitly.

## Related Decisions

- [Local-first development](0011-local-first-single-laptop-runtime.md) separates local disposable qualification from hosted production.
- [Offline scanners in Git hooks](0019-offline-secret-scanners-in-git-hooks.md) requires secret-safe commits and does not provide a general media-tool license exception.

## References

- [Production commands](../../tools/tutorials/README.md)
- [GBB tutorial index](../tutorials/README.md)
- [Editorial workflow](../../.agents/skills/living-tutorial-workflow/SKILL.md)
