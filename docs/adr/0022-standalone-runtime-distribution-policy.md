# ADR-022: Standalone runtime distribution policy

**Date**: 2026-12-02
**Status**: Proposed — owner selected narrow runtime qualification; redistribution qualification pending
**Technology Radar**: ASSESS for standalone runtime redistribution
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The first release is intended to include standalone Linux x64 and arm64 executables. Bun is the adopted implementation/build/test toolchain. A standalone executable embeds its runtime, so the license of the application or npm wrapper alone does not establish the terms of the complete artifact.

The project's [permissive application dependency rule](../../AGENTS.md) and [accepted workspace decision](0010-polyglot-monorepo-structure.md) exclude copyleft dependencies. Investigation of pinned Bun 1.4.5 found native LGPL components inside its runtime. The current npm license gate does not inspect that closure. The [evidence report](../analysis/standalone-bun-runtime-distribution.md) records exact source/runtime identities, the inspection performed and its limits.

On 2026-12-02 the owner selected qualification of a narrow Bun-runtime exception. This authorizes preparing the pinned runtime's inventory, notices, corresponding-source/relink materials and artifact evidence. It does not authorize publication before qualification is complete. Source implementation, local compilation and functional verification can continue.

## Decision Drivers

- **Honest artifact claims**: A passing npm gate cannot stand in for a complete executable inventory.
- **Policy continuity**: An existing development-tool exception does not silently exempt a bundled runtime.
- **Standalone usability**: A system-runtime launcher does not satisfy the existing no-system-Bun acceptance.
- **Reproducible review**: Architecture, source, runtime, notices and build/test evidence must identify the actual shipped artifact.
- **Bounded change**: Qualify the current runtime before proposing a broad port or a new packaging stack.
- **Publication control**: The owner must see a concrete scope and evidence before accepting a distribution exception.

## Considered Options

### Option 1: Narrow Bun-runtime exception after qualification (owner-selected direction)

- **Pros**: Preserves the implementation and standalone experience; keeps the npm dependency policy intact.
- **Cons**: Requires qualified notices/source/relink materials for the selected exception; qualification is incomplete.

### Option 2: Strictly permissive closure with a separate runtime/distribution redesign

- **Pros**: Preserves the existing distribution constraint without a copyleft-runtime exception.
- **Cons**: Requires a new architecture plan and implementation. An external-runtime package changes standalone acceptance; its trade-off cannot be hidden behind a launcher.

### Option 3: Hold binary publication during qualification (current reversible baseline)

- **Pros**: Keeps source delivery and local testing moving without making unsupported licensing claims.
- **Cons**: Delays the first binary release and does not resolve the final distribution choice.

## Decision

We will qualify the owner-selected exception for the native components actually embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables. The exception is conditional on complete artifact inventories, applicable texts/notices, corresponding-source and modification/relink materials, retention and bound build/test evidence. Binary publication remains pending until these conditions are satisfied.

The exception does not extend to application/npm dependencies, browser receiver contents, unrelated runtimes, or an unreviewed Bun upgrade. The application license checker and accepted architecture records stay unchanged. External marketplace terms still need separate eligibility review; the owner decision cannot waive a platform's distribution restrictions. This document introduces no feature flag, release bypass or runtime port.

## Consequences

### Positive Consequences

- Artifact review separates application dependencies, the embedded native runtime, browser-only output and external development tools.
- Source implementation and local standalone tests remain useful evidence while the distribution work proceeds.

### Negative Consequences

- Binary publication depends on completing the selected runtime qualification.
- Complete inventories, notices and source/relink evidence require work beyond the npm license gate.

### Neutral Consequences

- The receiver ZIP does not embed Bun merely because Bun builds it; it needs its own JavaScript inventory.
- No production activation, hosted Grok Bot qualification or real-vault approval claim changes.

## Implementation Requirements

### Immediate Tasks

- [x] Record the owner's selection of a narrow Bun-runtime exception, conditional on qualification (2026-12-02).
- [ ] Inventory each actual target executable and receiver ZIP using the [minimum release record](../analysis/standalone-bun-runtime-distribution.md#minimum-release-inventory).
- [ ] Qualify applicable third-party texts/notices and corresponding source/material availability.
- [ ] Demonstrate the required replacement-runtime/rebuild procedure; do not treat an upstream summary as proof of this project's complete package.

The [local x64 source/replacement proof](../analysis/bun-1.4.5-runtime-relink-evidence.md) now demonstrates a real native-library modification, runtime relink and standalone application repack. It uses a different system-library profile from the official runtime; correspondence and material delivery for the actual shipping package remain unfinished.

### Future Considerations

- [ ] Bind the complete inventory, notice/source materials and test evidence to artifact checksums/provenance.
- [ ] Requalify the embedded runtime closure when Bun or a target variant changes.
- [ ] Enable binary publication only after the selected policy and artifact evidence are satisfied.

## Related Decisions

- The [accepted Bun workspace decision](0010-polyglot-monorepo-structure.md) establishes the toolchain and permissive dependency constraint; this proposal records a newly identified artifact gap without editing it.
- The [accepted release-cycle decision](0012-github-actions-cicd-and-release-cycle.md) establishes release evidence; the complete runtime inventory remains part of that unfinished work.
- The [offline-scanner proposal](0019-offline-secret-scanners-in-git-hooks.md) restricts TruffleHog's exception to an external development tool; it does not authorize bundling a different copyleft runtime.

## References

- [Pinned Bun 1.4.5 license inventory](https://github.com/oven-sh/bun/blob/a7733435cf40429e3b35c36072769df2052b80f1/LICENSE.md)
- [Bun standalone executable contents](https://bun.sh/docs/compiler/executables)
- [Verified source/runtime evidence and outstanding qualification](../analysis/standalone-bun-runtime-distribution.md)

---

This proposal records the owner-selected runtime qualification and the evidence still required before publication.
