# ADR-031: Independent test pyramid jobs and complete timing evidence

**Date**: 2026-12-03
**Status**: Accepted, owner selected the independent test-layer jobs
**Technology Radar**: ADOPT
**Supersedes**: Only the single test-step execution arrangement in [ADR-012](0012-github-actions-cicd-and-release-cycle.md)
**Superseded by**: None

## Context and Problem Statement

The unit/security command also ran real browsers, Worker processes, offline scanners and standalone
builds. The reviewed GitHub run took 208.66 seconds; its 56 results above 100 ms accounted for 196.03
seconds. The current checkout contains additional security and release suites, so its local baseline
is recorded separately. A slow result is an investigation trigger, not permission to remove security
coverage or shorten production deadlines.

The owner requested one independently optimizable CI job for each test-pyramid layer. Required
browser, authority, protocol and offline scanner proof must remain required. A passing partial
coverage report cannot stand in for the existing complete 85% line/function floor.

## Decision Drivers

- **Early feedback**: Unit and contract checks finish without waiting for browser or scanner startup.
- **Complete execution**: Assign every discovered suite exactly once; reject omitted evidence.
- **Security preservation**: Keep real tools, browser isolation, refusal, replay and recovery cases.
- **Deterministic time**: Advance clocks for timing rules while retaining real timeout qualification.
- **Honest measurements**: Report every result above 100 ms and record fixture setup/cleanup separately.
- **State isolation**: Keep broker authorities/profiles fresh; preserve independent contexts and grants inside owned DOM/native fixtures.
- **Coverage continuity**: Enforce the configured floors after combining independent lane evidence.

## Considered Options

### Option 1: Independent pyramid jobs with a required evidence join (Chosen)

- **Pros**: Isolates performance and failures by test type; avoids repeating the complete suite for coverage.
- **Cons**: Adds artifact exchange and a coverage join; each runner has tool/dependency setup cost.

### Option 2: Parallelize every file in one Bun process tree

- **Pros**: Less workflow configuration and one native coverage result.
- **Cons**: Mixes fixture-heavy security work with unit checks and makes shared-host timings harder to interpret.

### Option 3: Run fast jobs plus a second complete coverage suite

- **Pros**: Keeps the original native coverage calculation unchanged.
- **Cons**: Repeats expensive browser and scanner proof and retains the complete suite as the critical path.

## Decision

Run independent unit, contract, protocol/FUC, integration/Vaultwarden, browser, security canary,
chaos and load/soak jobs, plus a separate build/release-tool qualification job. Disable matrix
fail-fast. Provision Chrome only for browser-dependent jobs and Vaultwarden for server probes.
CI selects its own mise profile, and suite processes explicitly use the test configuration so an operator's default staging or production profile cannot redirect local qualification.
The existing required code-check name joins static checks and every test job, then checks complete,
revision-bound inventories and merged coverage. An absent load suite is explicitly **unimplemented**;
its job supplies no load, latency or soak evidence.

`bun run test` executes the same lane entrypoints serially and uses the same final join as CI. It remains a complete serial run with explicitly enforced aggregate 85% line/function
floors. Scoped commands produce partial LCOV and precise function evidence. The final join unions
executable line hits and function byte ranges, bound to each source file's SHA-256. Only actual repository source is counted; generated programs outside the checkout cannot inflate the totals. Pinned Bun's LCOV
contains lane-dependent function totals without identities, so summing or taking their maximum is
unsound. A test-only in-process `node:inspector` session captures stable function spans and hit flags;
it opens no debugger listener and never collects source text, function names or runtime values.
Qualification checks independent subsets, later-file teardown and native LCOV function cardinality.

The old singular coverage keys (`line`, `function`) were ignored by pinned Bun. The repository now
uses Bun's actual `lines` and `functions` keys. Direct native coverage commands apply Bun's per-file
floors. The orchestrator uses a temporary native per-file floor of zero because lane coverage is
partial; the complete-run and required final CI join explicitly apply the configured aggregate floors
(at least 85%) to complete source-bound evidence. Missing function spans, inconsistent native counts,
changed source hashes, failed suites and incomplete inventories fail the gate.

Timing reports use native JUnit case attributes, never application diagnostics. Raw JUnit failure
bodies remain in owned scratch space and are deleted. Artifacts contain names, file paths, status,
durations, fixed phase names and coverage only. New tests are automatically included by discovery.

## Consequences

### Positive Consequences

- Each layer can be optimized and rerun independently while required security proof remains blocking.
- Clock-controlled controller tests avoid paying production polling and renewal delays.
- Named browser cases reveal expensive refusal windows; shared relays and binaries reduce repeated setup.

### Negative Consequences

- Nine runners have higher aggregate setup cost than one runner; elapsed improvement depends on available CI capacity.
- Precise function metadata adds a small profiling/serialization cost and must remain qualified against pinned Bun.
- Shared infrastructure needs explicit cleanup and randomized-order validation of fresh per-case state. Compiled caches use runner-owned scratch or explicit test teardown because Bun test skips process-exit listeners.

### Neutral Consequences

- Real deadline, browser-layout, canary, authority and upstream-peer tests retain their real execution costs.
- This decision does not implement the absent load/soak suite or close real-vault production gates.

## Implementation Requirements

### Immediate Tasks

- [x] Partition discovered suites into independent jobs and retain all required security checks.
- [x] Retain every result above 100 ms, including failed cases, and fixture phase timings.
- [x] Reject incomplete coverage evidence and preserve the configured line/function floors.
- [x] Keep broker authorities/keys/profiles fresh and native/DOM contexts, targets and grants independent; isolate destructive recovery.

### Future Considerations

- Implement and qualify load/soak scenarios before claiming production latency or sustained-load evidence.
- Requalify function-span capture when Bun changes its inspector or native coverage format.

## Related Decisions

- [Repeatable CI and existing required checks](0012-github-actions-cicd-and-release-cycle.md).
- [Offline secret scanners remain actual tool qualification](0019-offline-secret-scanners-in-git-hooks.md).
- [Receiver enrollment and independent live authority remain isolated](0020-independent-receiver-enrollment-and-live-leases.md).
- [Fenced browser fill and independent effect witnesses retain their security outcomes](0023-local-receiver-fill-and-independent-effect-witness.md).

## References

- [Testing strategy and layer responsibilities](../architecture/testing-strategy.md).
- [Test plan and security acceptance obligations](../spec/09-test-plan.md).
- [Reviewed CI job](https://github.com/salir-se/grokbot-bitwarden/actions/runs/47159516255/job/144442869780).

- [Pinned Bun coverage configuration parser](https://github.com/oven-sh/bun/blob/bun-v1.4.5/src/bunfig/bunfig.rs).
- [Pinned Bun LCOV function totals](https://github.com/oven-sh/bun/blob/bun-v1.4.5/src/sourcemap_jsc/CodeCoverage.rs).
- [Pinned Bun inspector function-range support](https://github.com/oven-sh/bun/blob/bun-v1.4.5/src/js/node/inspector.ts).
