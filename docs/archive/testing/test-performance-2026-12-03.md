# Recorded optimization evidence (2026-12-03)

> **Historical — not maintained.** Moved from `docs/testing/test-performance-2026-12-03.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

These observations came from the original shared working checkout and include unrelated unpublished suites. They are historical before/after evidence for the refactors, not a claim that this isolated PR contains all 792 tests. The isolated PR is validated separately on current main; its own complete timing/coverage artifacts are produced by every CI test job. Host contention and cohort limits below apply.

# Test performance: before / after

Pinned Bun 1.4.5; source revision `b927fd0d10e37c8e692a99654cbb95c81b910efb` plus the preserved working-tree changes. This measurement was captured before commit, push or live GitHub execution.

The complete serial measurement is retained in `after-full.json`. Afterward, formatting a concurrently edited build script changed its source hash; the affected tooling lane and final coverage join were rerun. Per-lane and final slow inventories use the latest accepted evidence; the full wall time remains the actually measured complete run.

## Measurement limits

Baseline: 675 pass; 3 skip; 0 fail; Ran 678 tests across 88 files. [364.45s] The baseline console capture contains 673 timed passing records (two passing timings and three skipped timings were not retained); its 109 recorded results above 100ms are listed below. The final JUnit-based capture retains all 792 cases, including zero-duration/skipped/failing cases. This closes the baseline reporting gap rather than hiding it.

The shared host was not controlled: baseline sampled load was 32.70, while later samples were approximately 6–10. Other chats also added tests and code to this checkout during the work. Complete-run timings are observations, not an isolated causal benchmark or a prediction of GitHub wall time. Named scenarios and new regression tests change the result count. Scoped comparisons retain the relevant behavior/security outcomes; DOM/native cases were split, so compare complete fixture totals rather than one old case against one new case.

## Complete local run

| Measure | Before | After |
| --- | ---: | ---: |
| Test-command wall time | 364.55s | 277.44s |
| Total cases | 678 | 792 |
| Pass / skip / fail | 675 / 3 / 0 | 792 / 0 / 0 |
| Recorded cases strictly above 100ms | 109 | 161 |

Final complete `bun run verify`: exit 0. Real isolated Vaultwarden health probes and the digest-verified released AAC v0.11.0 peer were enabled. The owned container/volume and temporary compiled caches were removed. This is local fixture evidence, not proof of a real owner approving credential release in a production vault.

Final exact source-bound union: 91.78% lines and 92.73% functions; aggregate floors are 85% each. The old singular native threshold keys were ignored by pinned Bun; they are now corrected and explicitly enforced by the final join. The baseline native percentage display and final exact union have different aggregation methods, so they are not a coverage before/after comparison.

## Scoped comparisons

| Behavior / complete fixture | Before (ms) | After (ms) | Change |
| --- | ---: | ---: | ---: |
| Controller: delayed encrypted discovery | 1235.74 | 117.27 | -90.5% |
| Controller: frozen wall-clock timeout | 5099.18 | 143.38 | -97.2% |
| Controller: renewal/cancellation race | 2100.17 | 52.98 | -97.5% |
| Worker: reject invalid/reused output | 1489.95 | 1.62 | -99.9% |
| Broker fill: all cases + shared relay setup/cleanup | 43884.31 | 20999.26 | -52.1% |
| Native fill: all cases + shared setup/cleanup | 68497.50 | 69177.27 | +1.0% |
| DOM behavior: all cases + shared setup/cleanup | 16673.85 | 17237.96 | +3.4% |

Broker per-case setup remains inside the test duration; shared relay startup/cleanup is added exactly once. DOM shared browser startup/cleanup is added once. Build phases are reported independently below; phase values can overlap per-case duration and must not all be added to wall time. No production timeout or security approval boundary was shortened.

An intermediate full run had one T-SEC-06 host-mismatch E2E failure (6,140.238ms), followed by an isolated pass. A separate earlier attempt inherited staging and was correctly denied by the authority. The environment isolation defect is now regression-tested; the final complete run passed, and the intermittent security failure remains part of the evidence. See `verification-notes.json` and `intermediate-profile-and-canary-failure/`.

## Six findings addressed

1. Separate all eight pyramid types into parallel CI jobs; keep build/tool qualification separate. Local commands use the same inventory and required coverage join. Missing load/soak suites are explicitly unimplemented.
2. Replace controller one-second, five-second and renewal waits with injected monotonic time and awaited renewal completion; retain the frozen-wall-clock and cancellation races.
3. Start the immutable broker relay once; retain fresh authorities, keys, ledgers, receivers, targets and Chrome profiles for each security case.
4. Split DOM, managed disclosure/refusal and native fill matrices into named cases. Keep independent contexts/grants/targets and isolate destructive journal recovery. Reuse immutable compiled binaries only, with guaranteed cleanup.
5. Replace fixed browser sleeps with observed admission, dispatch counts, tab removal, frame completion and pending-request drain barriers; missing readiness fails the test.
6. Reject invalid/reused Worker artifact output before invoking Wrangler; assert no build subprocess and unchanged existing artifacts.

## Lanes (serial local observations; independent parallel CI jobs)

| Lane | Status | Cases | Above 100ms | Wall time |
| --- | --- | ---: | ---: | ---: |
| unit | executed | 268 | 1 | 1.35s |
| contract | executed | 26 | 1 | 0.30s |
| protocol | executed | 100 | 0 | 0.77s |
| integration | executed | 189 | 45 | 23.33s |
| browser | executed | 72 | 72 | 89.10s |
| security | executed | 31 | 26 | 98.60s |
| chaos | executed | 8 | 8 | 35.15s |
| load | unimplemented | 0 | 0 | 0.00s |
| tooling | executed | 98 | 8 | 28.16s |

Load/soak has no implemented suite. Its empty report is an explicit coverage gap, not passing workload evidence. Security assertions remain required in their appropriate layers; matrix fail-fast is disabled. CI provisions Chrome and Vaultwarden only where needed, retains failed-lane evidence, and requires the complete inventory and exact line/function union before the existing required gate can pass.

## Setup/build phase measurements

| Fixed phase | Total ms |
| --- | ---: |
| broker.cleanup | 1442.11 |
| broker.relay.cleanup | 182.69 |
| broker.relay.setup | 1785.01 |
| broker.setup | 9546.01 |
| compiled.authority.build | 521.73 |
| compiled.controller.build | 889.49 |
| dom.cleanup | 53.64 |
| dom.setup | 355.31 |
| native-fill.cleanup | 595.87 |
| native-fill.setup | 5552.15 |

## Investigation of remaining costs

Each slow result is retained below; the file identifies its fixture boundary. Real security scanners/history hooks, browser/receiver failure deadlines, process recovery and actual Worker/package builds remain real integration/security qualification. These are isolated from unit checks, rather than replaced with mocks. Authority and repository cases retain real SQLite/cryptography; Workerd/HTTP cases retain the local adapter boundary. The 1,024-entry request-guard boundary remains a unit performance subject. Individual baseline-relative changes on this shared host are not all attributable to refactoring.

The final complete inventory is authoritative; one intermediate security failure is retained as a reliability follow-up, not silently counted as a passing attempt.

The largest remaining suites and named cases should guide the next focused optimization. DOM/native scenario splitting improves diagnosis and isolation; it does not by itself promise a lower total time. The complete inventories below report all final results strictly greater than 100ms, without suppressing expected slow security cases.

## Before: all recorded results above 100ms

| Time ms | Status | File | Test |
| ---: | --- | --- | --- |
| 68497.500 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local roles fill genuine HTTPS native, AJAX and multi-step forms without a credential-bearing host API |
| 53644.240 | pass | scripts/test/secret-scanners.outcome.test.ts | both real hook scanners reject indexed and outgoing historical credentials without printing them |
| 33149.850 | pass | scripts/test/secret-scanners.outcome.test.ts | installed hooks keep malformed source private, preserve partial staging and stop after scanner failure |
| 19335.440 | pass | scripts/test/release-assembly.test.ts | assembleRelease builds multi-arch ELF binaries, deterministic ZIPs, inventories, checksums, and provenance offline |
| 16673.850 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only input rejects unsafe forms and confirms owned DOM cleanup |
| 14906.080 | pass | scripts/test/worker-artifacts.integration.test.ts | builds real Workers, validates their manifest and dry-runs the exact no-bundle promotion configs |
| 12384.830 | pass | packages/fill-executor/test/native-journey.integration.test.ts | compiled local processes exchange only opaque metadata through approval, denial, cancellation, lease expiry and browser recovery |
| 8675.880 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-EXP-04: forced MV3 service worker suspension/restart fences old epoch and grants without reconstructing secrets from storage |
| 7943.490 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | an undrainable observation causes verified target discard before credential input |
| 6835.090 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > T-SEC-06: prompt-injection host-mismatch trap rejects with HOST_MISMATCH before any peer request is sent |
| 6305.520 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | unconfirmed target destruction stays quarantined even when caller claims clean fields |
| 5562.530 | pass | packages/fill-executor/test/browser-host.outcome.test.ts | the sealed browser host returns the receiver's bounded bootstrap failure before its transport deadline |
| 5506.240 | pass | packages/browser-receiver/test/browser.integration.test.ts | the private driver receives the receiver's bounded bootstrap failure |
| 5099.180 | pass | packages/fill-executor/test/controller.integration.test.ts | a nonresponding discovery peer cannot exceed its original five-second polling ceiling with a frozen wall clock |
| 5043.400 | pass | packages/fill-executor/test/native-discovery.integration.test.ts | compiled local roles discover, select and fill the correct same-host item through an explicit fixture decision |
| 4383.170 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-SEC-10/T-SEC-15: unconfirmed cleanup or active fill keeps target quarantined and observations withheld |
| 3968.250 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill-enabled approval requests use the live management target origin before any peer dispatch |
| 3926.660 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-FIL-10: lost fill acknowledgment reports SUBMISSION_UNKNOWN and consumes grant without replay |
| 3803.150 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > T-SEC-01: canary password and TOTP seed/code never leak across tool outputs, IPC receipts, logs, SQLite DBs, or transcripts |
| 3737.590 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | cancellation independently destroys only the affected target while a dispatched fill reply is outstanding |
| 3710.170 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | release waits for briefly delayed tab removal after an early close acknowledgment |
| 3701.310 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill drains an existing raw observation before input while independent targets remain available |
| 3523.390 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | a verified no-effect operation retains its clean target for the exact authorized predecessor retry |
| 3503.020 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > SEC-2: stock/cached/unverified approval profile rejects fail-closed with APPROVAL_POLICY_UNVERIFIED without releasing secrets |
| 3444.770 | pass | packages/browser-receiver/test/browser.integration.test.ts | real MV3 receiver exchanges opaque grants through workerd and fences an actual worker restart |
| 3441.060 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | real DOM screenshot accessibility and console observations stay withheld after input echoes survive field cleanup |
| 3429.220 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | the broker binds and fills the actual same-origin child document rather than its empty parent |
| 3365.360 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | replaying an old continuation release cannot unlock or reset a later prepared operation |
| 3289.370 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > SEC-11: five consecutive UserClient denials trigger RATE_LIMITED denial-pause and bounded resume |
| 2100.170 | pass | packages/fill-executor/test/controller.integration.test.ts | does not forward an in-flight lease after uncertain cancellation fences the connection |
| 2047.460 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata cannot disclose any currently held credential through another item, context or cached poll |
| 1489.950 | pass | scripts/test/worker-artifacts.integration.test.ts | refuses an invalid source identity or nonempty artifact directory before replacing artifacts |
| 1235.740 | pass | packages/fill-executor/test/controller.integration.test.ts | a valid encrypted discovery reply delayed one second still fits the original search deadline |
| 1131.130 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reserves bounded pending and hourly request capacity before protocol dispatch |
| 758.950 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | management creates a fresh network-fenced HTTPS target with actual Chrome document identity |
| 720.430 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > does not count non-denial failures and resumes an elapsed pause exactly once |
| 601.710 | pass | packages/fill-executor/test/cli.integration.test.ts | compiled controller starts, reports diagnostic status and shuts down without source files or system Bun |
| 589.560 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > blocks denied retries and pauses only after five distinct explicit denials |
| 580.580 | pass | packages/fill-executor/test/browser-host.outcome.test.ts | actual private Chromium host separates enrollment management from its authenticated command socket |
| 538.990 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusals remain terminal and never become a granted credential |
| 475.680 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > rejects wrong receiver artifact, wrong epoch, and wrong owner/context fail-closed |
| 473.550 | pass | scripts/test/release-assembly.test.ts | buildController and buildReceiver preserve default signatures and deterministic receipt hashes |
| 467.550 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > releases abandoned operation locks when an independently authorized epoch rotates or the connection revokes |
| 433.810 | pass | packages/key-authority/test/daemon.outcome.test.ts | actual compiled daemon separates management pipes from its bounded controller socket |
| 414.480 | pass | packages/browser-receiver/test/discovery.browser.outcome.test.ts | the receiver-only discovery module executes in MV3 with private mappings and no Bun or Node globals |
| 403.340 | pass | scripts/test/release-assembly.test.ts | buildAuthority embeds all three SQL migrations and runs standalone without system Bun |
| 400.510 | pass | packages/browser-receiver/test/hpke.browser.integration.test.ts | executes the selected HPKE suite with a nonexportable key in an actual MV3 worker |
| 391.110 | pass | packages/fill-executor/test/controller.integration.test.ts | pending selected-account retries deduplicate only the exact opaque selection |
| 374.130 | pass | scripts/test/release-workflow.test.ts | the actual workflow verifier accepts exact inputs and rejects altered tool material before identity |
| 351.770 | pass | packages/ap-relay/test/request-guard.test.ts | request guard: deduplication, idempotency, and bounded history > caps req history at 1,024 entries without pruning active killSwitch, quietHours, or backoff |
| 330.070 | pass | packages/fill-executor/test/controller.integration.test.ts | does not promote mutable database approval or expiry beyond the receiver-owned grant witness |
| 311.570 | pass | packages/fill-executor/test/controller.integration.test.ts | local controller discovery publishes only metadata and requests the opaque selected item |
| 283.380 | pass | scripts/test/scan-secrets.test.ts | push ranges include merge-only content and messages while deletion and malformed refs are safe |
| 278.150 | pass | packages/fill-executor/test/controller.integration.test.ts | an explicit managed denial arriving before the initial request reply still blocks automatic retry |
| 270.050 | pass | packages/key-authority/test/discovery-policy.test.ts | rolling quota is atomic, retry-idempotent and independent of receiver context or restart |
| 263.990 | pass | scripts/test/release-workflow.test.ts | the actual workflow CLI adapter preserves proposal-only arguments and privately rejects failures |
| 263.430 | pass | scripts/test/scan-secrets.test.ts | Git fixtures never inherit the caller's absolute index during hooks |
| 248.940 | pass | packages/ap-relay/test/relay.outcome.test.ts | enforces five authenticated sockets per fingerprint in real Durable Objects and permits reconnect |
| 239.920 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires a bounded approval TTL and never extends it during later fill steps |
| 235.410 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > claims one browser fill before effects and atomically records its bounded terminal receipt |
| 226.540 | pass | packages/key-authority/test/discovery-policy.test.ts | discovery shares the authority total row cap without blocking exact retries or owner opt-out |
| 217.560 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > purges bounded expired metadata and notifications without deleting active grants or revocation evidence |
| 217.060 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps terminal grant decisions immutable and isolates every authenticated scope field |
| 216.590 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires independent recovery authority for every live approval and submit-step transition |
| 215.560 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > fences stale receiver metadata and preserves uncertain submission across epoch rotation |
| 211.030 | pass | scripts/test/scan-secrets.test.ts | precise public-vector allowances retain path, rule and candidate boundaries |
| 210.020 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > polling stops immediately on final decision (approval, denial, revocation, timeout) |
| 205.930 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | the actual sealed receiver searches encrypted metadata then releases only the opaque selected item |
| 196.770 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | owner opt-out after encrypted release arrival withholds the credential grant and erases old references |
| 195.760 | pass | packages/fill-executor/test/controller.integration.test.ts | discovery publication rechecks expiry after its final authority await |
| 188.710 | pass | packages/fill-executor/test/controller.integration.test.ts | continues a clean username step with the same item and original deadline before password completion |
| 185.470 | pass | packages/key-authority/test/daemon.outcome.test.ts | CLI refuses missing management pipes, remote profiles and unsupported arguments privately |
| 176.360 | pass | scripts/test/secret-scanners.outcome.test.ts | application hook checks discard both diagnostic streams and reject arbitrary check names |
| 175.910 | pass | packages/fill-executor/test/controller.integration.test.ts | fills the canonical default login and returns only the existing public success fields |
| 175.590 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > activates receiver metadata atomically without fabricating encrypted host keys |
| 171.300 | pass | packages/key-authority/test/daemon.outcome.test.ts | actual source daemon separates management pipes from its bounded controller socket |
| 168.540 | pass | scripts/test/scan-secrets.test.ts | missing tools, scanner failures, malformed reports and escaped report paths fail closed |
| 161.330 | pass | packages/fill-executor/test/controller.integration.test.ts | cancels a long fill without waiting behind its execution and preserves submission uncertainty |
| 160.510 | pass | packages/fill-executor/test/controller.integration.test.ts | reuses an existing pending handle when an opaque request acknowledgment is retried |
| 160.120 | pass | packages/fill-executor/test/controller.integration.test.ts | cancellation preserves possible submission while discarding other approved items in that context |
| 157.680 | pass | packages/fill-executor/test/controller.integration.test.ts | fences orphaned approved outbox items and preserves uncertain submit intent without restoring credentials |
| 154.360 | pass | packages/ap-relay/test/presence.outcome.test.ts | real relay scopes canonical presence to a signed mTLS controller binding and rejects tenant substitution |
| 151.420 | pass | scripts/test/release-policy.test.ts | the public history gate rejects shallow or overridden history and writes only a validated candidate |
| 149.250 | pass | scripts/test/scan-secrets.test.ts | pre-commit scans only modified index blobs, treating renames as additions and excluding deletion |
| 147.860 | pass | packages/fill-executor/test/controller.integration.test.ts | deduplicates pending retries and requires separate owner management authorization after denial |
| 147.450 | pass | packages/fill-executor/test/controller.integration.test.ts | rejects an encrypted old approval after restoring the same Noise keys into a fresh receiver epoch |
| 145.740 | pass | packages/fill-executor/test/controller.integration.test.ts | does not strand terminal denial behind another granted notification whose live authority is unknown |
| 143.320 | pass | packages/fill-executor/test/controller.integration.test.ts | expires grants at their original deadline and acknowledges owner-bound outbox receipts |
| 143.070 | pass | packages/fill-executor/test/controller.integration.test.ts | an application snapshot from before fill cannot erase the independent possible-submission witness |
| 141.640 | pass | packages/fill-executor/test/controller.integration.test.ts | a failed terminal grant CAS cannot turn a completed operation into a reusable granted projection |
| 140.550 | pass | packages/key-authority/test/discovery-policy.test.ts | a connection provision paused for encryption cannot overtake the last discovery row allocation |
| 136.210 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > rolls back a grant decision if its notification cannot be persisted |
| 134.760 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps provider preferences and audit rows private to their owner |
| 126.100 | pass | packages/fill-executor/test/controller.integration.test.ts | delivers terminal owner notifications while another pending context loses live authority |
| 123.490 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reconnects under the same label without reviving a revoked identity or deleting retained grants |
| 122.530 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > refuses state jumps that would discard a live connection's keys |
| 121.290 | pass | packages/mcp-plugin/test/auth.contract.test.ts | MCP OAuth protected-resource & auth contract (GCI-02 / AC-25.2) > verifies valid RS256 Bearer JWTs and rejects tampered, expired, wrong-issuer, wrong-audience, and nbf tokens |
| 119.620 | pass | packages/fill-executor/test/controller.integration.test.ts | rechecks the original grant expiry after a delayed ready receiver receipt |
| 119.360 | pass | packages/fill-executor/test/controller.integration.test.ts | executes one receiver-only operation with an independent permit and deduplicates its receipt |
| 117.070 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > delivers current owner-bound state and acknowledges a notification only once |
| 116.800 | pass | packages/ap-relay/test/relay.outcome.test.ts | routes the complete maximum payload through real Worker and cross-fingerprint bindings |
| 116.540 | pass | packages/fill-executor/test/controller.integration.test.ts | rechecks the connection fence after an awaited authority result before projecting a live grant |
| 113.210 | pass | packages/fill-executor/test/controller.integration.test.ts | withholds a granted projection when its receiver receipt returns after shutdown fencing |
| 108.560 | pass | packages/fill-executor/test/controller.integration.test.ts | accepts canonical login fill arguments before checking managed fill availability |
| 108.340 | pass | scripts/test/secret-scanners.outcome.test.ts | staged formatting keeps configured ignores and cannot follow working-tree symlink escapes |
| 107.540 | pass | packages/fill-executor/test/controller.integration.test.ts | expiry cannot erase a durable possible-submission outcome |
| 106.130 | pass | packages/fill-executor/test/controller.integration.test.ts | orchestrates randomized authority bootstrap and independent opaque grants with a real metadata journal |
| 104.770 | pass | packages/fill-executor/test/controller.integration.test.ts | durably cancels a context before an uncertain remote cancel and refuses its late approval |
| 103.270 | pass | scripts/test/scan-secrets.test.ts | symlink target text is scanned without reading its external target or changing the index |

## After: every result above 100ms

| Time ms | Status | File | Test |
| ---: | --- | --- | --- |
| 32648.557 | pass | scripts/test/secret-scanners.outcome.test.ts | both real hook scanners reject indexed and outgoing historical credentials without printing them |
| 21610.608 | pass | scripts/test/secret-scanners.outcome.test.ts | installed hooks keep malformed source private, preserve partial staging and stop after scanner failure |
| 14823.696 | pass | scripts/test/release-assembly.test.ts | assembleRelease builds multi-arch ELF binaries, deterministic ZIPs, inventories, checksums, and provenance offline |
| 10994.419 | pass | packages/fill-executor/test/native-journey.integration.test.ts | compiled local processes exchange only opaque metadata through approval, denial, cancellation, lease expiry and browser recovery |
| 9731.654 | pass | scripts/test/worker-artifacts.integration.test.ts | builds real Workers, validates their manifest and dry-runs the exact no-bundle promotion configs |
| 7793.291 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-EXP-04: forced MV3 service worker suspension/restart fences old epoch and grants without reconstructing secrets from storage |
| 6674.866 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe cross-frame before approval or input through standalone roles |
| 6619.536 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe closed-shadow before approval or input through standalone roles |
| 6258.913 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > T-SEC-06: prompt-injection host-mismatch trap rejects with HOST_MISMATCH before any peer request is sent |
| 5567.655 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | an undrainable observation causes verified target discard before credential input |
| 5446.314 | pass | packages/fill-executor/test/browser-host.outcome.test.ts | the sealed browser host returns the receiver's bounded bootstrap failure before its transport deadline |
| 5381.312 | pass | packages/browser-receiver/test/browser.integration.test.ts | the private driver receives the receiver's bounded bootstrap failure |
| 5372.922 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-focus before approval or input through standalone roles |
| 5144.571 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-hidden before approval or input through standalone roles |
| 5139.309 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-transform before approval or input through standalone roles |
| 5138.346 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-offscreen before approval or input through standalone roles |
| 5135.050 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-wide before approval or input through standalone roles |
| 5133.580 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-covered before approval or input through standalone roles |
| 5117.810 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-cross-overlay before approval or input through standalone roles |
| 5110.028 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-covered before approval or input through standalone roles |
| 4775.581 | pass | packages/fill-executor/test/native-discovery.integration.test.ts | compiled local roles discover, select and fill the correct same-host item through an explicit fixture decision |
| 4083.278 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-SEC-10/T-SEC-15: unconfirmed cleanup or active fill keeps target quarantined and observations withheld |
| 3654.340 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > restoring an application snapshot preserves independent lost-receipt uncertainty |
| 3492.884 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > T-SEC-01: canary password and TOTP seed/code never leak across tool outputs, IPC receipts, logs, SQLite DBs, or transcripts |
| 3104.400 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | unconfirmed target destruction stays quarantined even when caller claims clean fields |
| 3091.007 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > SEC-11: five consecutive UserClient denials trigger RATE_LIMITED denial-pause and bounded resume |
| 3065.427 | pass | packages/browser-receiver/test/browser.integration.test.ts | real MV3 receiver exchanges opaque grants through workerd and fences an actual worker restart |
| 3021.115 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > T-FIL-10: lost fill acknowledgment reports SUBMISSION_UNKNOWN and consumes grant without replay |
| 2699.741 | pass | packages/e2e-tests/test/security-canary.e2e.test.ts | PR-11 Canary & Security Regression E2E Suite > SEC-2: stock/cached/unverified approval profile rejects fail-closed with APPROVAL_POLICY_UNVERIFIED without releasing secrets |
| 1720.489 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > withholds submission acknowledgment for /serialize-only |
| 1703.950 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /cross-frame without input or submission |
| 1690.994 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > blocks a changed destination during /submit-mutate |
| 1681.784 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > withholds submission acknowledgment for /prevent |
| 1603.431 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /closed-shadow |
| 1404.779 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | cancellation independently destroys only the affected target while a dispatched fill reply is outstanding |
| 1288.808 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | replaying an old continuation release cannot unlock or reset a later prepared operation |
| 1259.523 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill drains an existing raw observation before input while independent targets remain available |
| 1202.785 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | the broker binds and fills the actual same-origin child document rather than its empty parent |
| 1176.380 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | a verified no-effect operation retains its clean target for the exact authorized predecessor retry |
| 1168.891 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | release waits for briefly delayed tab removal after an early close acknowledgment |
| 1144.182 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | real DOM screenshot accessibility and console observations stay withheld after input echoes survive field cleanup |
| 1114.793 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill-enabled approval requests use the live management target origin before any peer dispatch |
| 1108.112 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reserves bounded pending and hourly request capacity before protocol dispatch |
| 843.413 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > does not count non-denial failures and resumes an elapsed pause exactly once |
| 696.968 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > blocks denied retries and pauses only after five distinct explicit denials |
| 599.365 | pass | packages/fill-executor/test/browser-host-fill.outcome.test.ts | management creates a fresh network-fenced HTTPS target with actual Chrome document identity |
| 533.171 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills spa through standalone roles without a credential-bearing host API |
| 509.761 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills standard through standalone roles without a credential-bearing host API |
| 507.859 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills username through standalone roles without a credential-bearing host API |
| 500.335 | pass | packages/fill-executor/test/cli.integration.test.ts | compiled controller starts, reports diagnostic status and shuts down without source files or system Bun |
| 487.534 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > releases abandoned operation locks when an independently authorized epoch rotates or the connection revokes |
| 477.702 | pass | packages/fill-executor/test/browser-host.outcome.test.ts | actual private Chromium host separates enrollment management from its authenticated command socket |
| 453.751 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills /same-frame-listener-delay after its actual content listener is ready |
| 441.236 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills /listener-delay after its actual content listener is ready |
| 420.716 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-focus |
| 400.987 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow-frame through standalone roles without a credential-bearing host API |
| 387.743 | pass | scripts/test/release-assembly.test.ts | buildController and buildReceiver preserve default signatures and deterministic receipt hashes |
| 386.085 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow through standalone roles without a credential-bearing host API |
| 384.424 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills same-frame-shadow through standalone roles without a credential-bearing host API |
| 378.343 | pass | packages/key-authority/test/daemon.outcome.test.ts | actual compiled daemon separates management pipes from its bounded controller socket |
| 374.227 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > rejects wrong receiver artifact, wrong epoch, and wrong owner/context fail-closed |
| 370.990 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow-nested through standalone roles without a credential-bearing host API |
| 370.330 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills ajax through standalone roles without a credential-bearing host API |
| 370.169 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills same-frame through standalone roles without a credential-bearing host API |
| 352.470 | pass | packages/browser-receiver/test/discovery.browser.outcome.test.ts | the receiver-only discovery module executes in MV3 with private mappings and no Bun or Node globals |
| 348.194 | pass | packages/browser-receiver/test/hpke.browser.integration.test.ts | executes the selected HPKE suite with a nonexportable key in an actual MV3 worker |
| 333.746 | pass | scripts/test/release-assembly.test.ts | buildAuthority embeds all three SQL migrations and runs standalone without system Bun |
| 333.555 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills attribute through standalone roles without a credential-bearing host API |
| 332.722 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > acknowledges the actual request from /spa |
| 322.765 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > rejects an altered authority permit before any receiver input |
| 315.082 | pass | packages/ap-relay/test/request-guard.test.ts | request guard: deduplication, idempotency, and bounded history > caps req history at 1,024 entries without pruning active killSwitch, quietHours, or backoff |
| 313.457 | pass | scripts/test/release-workflow.test.ts | the actual workflow verifier accepts exact inputs and rejects altered tool material before identity |
| 295.518 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills the actual same-origin child document and submits exactly once |
| 295.462 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > cleanup racing a pending effect prevents the second input |
| 287.441 | pass | scripts/test/scan-secrets.test.ts | push ranges include merge-only content and messages while deletion and malformed refs are safe |
| 278.217 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > claims one browser fill before effects and atomically records its bounded terminal receipt |
| 274.224 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > blocks a changed destination during /formdata-mutate |
| 261.262 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > fences stale receiver metadata and preserves uncertain submission across epoch rotation |
| 256.885 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow |
| 254.900 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > the original preparation deadline fences late input |
| 251.179 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow-frame |
| 250.795 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > native submission serializes the approved fields before cleanup |
| 239.893 | pass | scripts/test/release-workflow.test.ts | the actual workflow CLI adapter preserves proposal-only arguments and privately rejects failures |
| 232.284 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > purges bounded expired metadata and notifications without deleting active grants or revocation evidence |
| 230.425 | pass | scripts/test/scan-secrets.test.ts | Git fixtures never inherit the caller's absolute index during hooks |
| 228.222 | pass | packages/ap-relay/test/relay.outcome.test.ts | enforces five authenticated sockets per fingerprint in real Durable Objects and permits reconnect |
| 228.120 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | the actual sealed receiver searches encrypted metadata then releases only the opaque selected item |
| 226.308 | pass | packages/fill-executor/test/controller.integration.test.ts | pending selected-account retries deduplicate only the exact opaque selection |
| 225.917 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submitted username step permits only the password continuation |
| 222.074 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through sanitized cannot expose a currently held credential |
| 221.236 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through cached cannot expose a currently held credential |
| 217.739 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires a bounded approval TTL and never extends it during later fill steps |
| 217.489 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > clears shadow inputs and copied attributes without submitting |
| 216.707 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through other-context cannot expose a currently held credential |
| 214.937 | pass | packages/key-authority/test/discovery-policy.test.ts | rolling quota is atomic, retry-idempotent and independent of receiver context or restart |
| 212.470 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > per-effect revocation stops the next input |
| 210.878 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > activates receiver metadata atomically without fabricating encrypted host keys |
| 208.926 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > navigation prevents input through an old document identity |
| 208.598 | pass | scripts/test/scan-secrets.test.ts | precise public-vector allowances retain path, rule and candidate boundaries |
| 207.280 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through password cannot expose a currently held credential |
| 207.142 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires independent recovery authority for every live approval and submit-step transition |
| 206.052 | pass | packages/fill-executor/test/controller.integration.test.ts | local controller discovery publishes only metadata and requests the opaque selected item |
| 205.745 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > installed rules block page worker and popup escape paths |
| 205.652 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through username cannot expose a currently held credential |
| 202.682 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through staged cannot expose a currently held credential |
| 196.661 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > changing the form during input stops submission and clears the first field |
| 196.187 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps terminal grant decisions immutable and isolates every authenticated scope field |
| 195.009 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > acknowledges the actual request from /ajax |
| 194.804 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through host cannot expose a currently held credential |
| 185.590 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /same-frame-shadow |
| 185.203 | pass | packages/fill-executor/test/controller.integration.test.ts | does not promote mutable database approval or expiry beyond the receiver-owned grant witness |
| 181.838 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-ambiguous |
| 180.513 | pass | packages/key-authority/test/discovery-policy.test.ts | discovery shares the authority total row cap without blocking exact retries or owner opt-out |
| 179.275 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > cancellation confirms owned field cleanup |
| 178.939 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow-nested |
| 173.282 | pass | packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts | PR-11 Lifecycle, Epoch Fencing & Recovery E2E Suite > polling stops immediately on final decision (approval, denial, revocation, timeout) |
| 173.025 | pass | scripts/test/scan-secrets.test.ts | missing tools, scanner failures, malformed reports and escaped report paths fail closed |
| 170.742 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > an unsubmitted username cannot authorize a password continuation |
| 170.563 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > password-only input is cleared without a further continuation |
| 169.986 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-transform |
| 166.646 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-cross-overlay |
| 165.541 | pass | packages/ap-relay/test/presence.outcome.test.ts | real relay scopes canonical presence to a signed mTLS controller binding and rejects tenant substitution |
| 164.778 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-offscreen |
| 163.361 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | owner opt-out after encrypted release arrival withholds the credential grant and erases old references |
| 161.154 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > clears input properties and copied attributes without submitting |
| 161.128 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-covered |
| 158.972 | pass | scripts/test/secret-scanners.outcome.test.ts | application hook checks discard both diagnostic streams and reject arbitrary check names |
| 158.941 | pass | packages/fill-executor/test/controller.integration.test.ts | an explicit managed denial arriving before the initial request reply still blocks automatic retry |
| 158.729 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-ambiguous before approval or input through standalone roles |
| 157.699 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-hidden |
| 154.441 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-hidden |
| 154.168 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /override without input or submission |
| 153.264 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /readonly without input or submission |
| 153.045 | pass | packages/key-authority/test/daemon.outcome.test.ts | CLI refuses missing management pipes, remote profiles and unsupported arguments privately |
| 149.388 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-covered |
| 148.528 | pass | packages/fill-executor/test/controller.integration.test.ts | discovery publication rechecks expiry after its final authority await |
| 148.314 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /hidden without input or submission |
| 147.673 | pass | scripts/test/scan-secrets.test.ts | pre-commit scans only modified index blobs, treating renames as additions and excluding deletion |
| 144.925 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /opacity without input or submission |
| 143.376 | pass | packages/fill-executor/test/controller.integration.test.ts | a nonresponding discovery peer cannot exceed its original five-second polling ceiling with a frozen wall clock |
| 140.072 | pass | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-hidden before approval or input through standalone roles |
| 135.910 | pass | scripts/test/release-policy.test.ts | the public history gate rejects shallow or overridden history and writes only a validated candidate |
| 133.743 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-wide |
| 133.519 | pass | packages/key-authority/test/daemon.outcome.test.ts | actual source daemon separates management pipes from its bounded controller socket |
| 133.429 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > delivers current owner-bound state and acknowledges a notification only once |
| 132.931 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps provider preferences and audit rows private to their owner |
| 132.219 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reconnects under the same label without reviving a revoked identity or deleting retained grants |
| 130.008 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusal wrong-origin remains terminal and never becomes a granted credential |
| 129.870 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > rolls back a grant decision if its notification cannot be persisted |
| 127.217 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /get without input or submission |
| 126.304 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusal locked remains terminal and never becomes a granted credential |
| 125.940 | pass | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusal deny remains terminal and never becomes a granted credential |
| 117.271 | pass | packages/fill-executor/test/controller.integration.test.ts | a valid encrypted discovery reply delayed one second still fits the original search deadline |
| 117.014 | pass | packages/fill-executor/test/browser-host.test.ts | pending management target creation reserves its exact context and bounded capacity before Chrome responds |
| 115.933 | pass | packages/mcp-plugin/test/auth.contract.test.ts | MCP OAuth protected-resource & auth contract (GCI-02 / AC-25.2) > verifies valid RS256 Bearer JWTs and rejects tampered, expired, wrong-issuer, wrong-audience, and nbf tokens |
| 114.494 | pass | scripts/test/function-coverage.test.ts | pinned Bun reports stable nested function identities across independent test subsets |
| 113.178 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /text-password without input or submission |
| 112.326 | pass | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > refuses state jumps that would discard a live connection's keys |
| 111.789 | pass | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /cross-action without input or submission |
| 109.183 | pass | scripts/test/scan-secrets.test.ts | symlink target text is scanned without reading its external target or changing the index |
| 102.448 | pass | packages/fill-executor/test/controller.integration.test.ts | continues a clean username step with the same item and original deadline before password completion |


# Isolated PR qualification on current main

The isolated branch starts at main `097c0e6` and contains only this task. Its complete local run passed **648 tests, zero skips/failures**, in **226.41 seconds**, with the pinned released AAC peer and an owned disposable Vaultwarden health fixture enabled. All normal formatting, types, documentation/Mermaid, dependency audit, license and SOPS checks passed. This is a separate cohort from the historical shared-checkout comparisons above. Coverage applies the configured aggregate 85% line/function floors. The load/soak suite remains explicitly unimplemented.

The following complete slow inventory comes from this isolated run:

# Combined test pyramid evidence

Lines: 91.88%; functions: 92.97%. Required floors: 85% / 85%.

Unimplemented layers: load. Missing layers provide no workload evidence.

Every test above 100 ms (147):

| Layer | File | Test | Status | ms |
| --- | --- | --- | --- | ---: |
| security | scripts/test/secret-scanners.outcome.test.ts | both real hook scanners reject indexed and outgoing historical credentials without printing them | pass | 33235.920 |
| security | scripts/test/secret-scanners.outcome.test.ts | installed hooks keep malformed source private, preserve partial staging and stop after scanner failure | pass | 21344.934 |
| chaos | packages/fill-executor/test/native-journey.integration.test.ts | compiled local processes exchange only opaque metadata through approval, denial, cancellation, lease expiry and browser recovery | pass | 10907.435 |
| tooling | scripts/test/worker-artifacts.integration.test.ts | builds real Workers, validates their manifest and dry-runs the exact no-bundle promotion configs | pass | 9858.254 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe cross-frame before approval or input through standalone roles | pass | 6645.540 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe closed-shadow before approval or input through standalone roles | pass | 6603.780 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | an undrainable observation causes verified target discard before credential input | pass | 5563.478 |
| security | packages/fill-executor/test/browser-host.outcome.test.ts | the sealed browser host returns the receiver's bounded bootstrap failure before its transport deadline | pass | 5440.066 |
| chaos | packages/browser-receiver/test/browser.integration.test.ts | the private driver receives the receiver's bounded bootstrap failure | pass | 5366.814 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-focus before approval or input through standalone roles | pass | 5358.773 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-offscreen before approval or input through standalone roles | pass | 5157.031 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-hidden before approval or input through standalone roles | pass | 5148.055 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-hidden before approval or input through standalone roles | pass | 5130.110 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-covered before approval or input through standalone roles | pass | 5128.346 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-transform before approval or input through standalone roles | pass | 5126.892 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-wide before approval or input through standalone roles | pass | 5124.376 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe open-shadow-covered before approval or input through standalone roles | pass | 5124.095 |
| browser | packages/fill-executor/test/native-discovery.integration.test.ts | compiled local roles discover, select and fill the correct same-host item through an explicit fixture decision | pass | 4707.075 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > restoring an application snapshot preserves independent lost-receipt uncertainty | pass | 3686.451 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | unconfirmed target destruction stays quarantined even when caller claims clean fields | pass | 3122.774 |
| chaos | packages/browser-receiver/test/browser.integration.test.ts | real MV3 receiver exchanges opaque grants through workerd and fences an actual worker restart | pass | 2678.577 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > withholds submission acknowledgment for /serialize-only | pass | 1714.064 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > blocks a changed destination during /submit-mutate | pass | 1711.567 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > withholds submission acknowledgment for /prevent | pass | 1693.915 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /cross-frame without input or submission | pass | 1675.356 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /closed-shadow | pass | 1619.643 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | a verified no-effect operation retains its clean target for the exact authorized predecessor retry | pass | 1394.157 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | cancellation independently destroys only the affected target while a dispatched fill reply is outstanding | pass | 1361.700 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | real DOM screenshot accessibility and console observations stay withheld after input echoes survive field cleanup | pass | 1291.750 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill drains an existing raw observation before input while independent targets remain available | pass | 1266.479 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | replaying an old continuation release cannot unlock or reset a later prepared operation | pass | 1232.665 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | fill-enabled approval requests use the live management target origin before any peer dispatch | pass | 1210.427 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reserves bounded pending and hourly request capacity before protocol dispatch | pass | 1197.893 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | release waits for briefly delayed tab removal after an early close acknowledgment | pass | 1155.228 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | the broker binds and fills the actual same-origin child document rather than its empty parent | pass | 1130.707 |
| security | packages/fill-executor/test/browser-host-fill.outcome.test.ts | management creates a fresh network-fenced HTTPS target with actual Chrome document identity | pass | 759.946 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > does not count non-denial failures and resumes an elapsed pause exactly once | pass | 711.028 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > blocks denied retries and pauses only after five distinct explicit denials | pass | 571.619 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills standard through standalone roles without a credential-bearing host API | pass | 568.392 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills spa through standalone roles without a credential-bearing host API | pass | 544.803 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills username through standalone roles without a credential-bearing host API | pass | 534.737 |
| security | packages/fill-executor/test/browser-host.outcome.test.ts | actual private Chromium host separates enrollment management from its authenticated command socket | pass | 507.924 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills /same-frame-listener-delay after its actual content listener is ready | pass | 459.365 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills /listener-delay after its actual content listener is ready | pass | 456.945 |
| integration | packages/fill-executor/test/cli.integration.test.ts | compiled controller starts, reports diagnostic status and shuts down without source files or system Bun | pass | 444.941 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > releases abandoned operation locks when an independently authorized epoch rotates or the connection revokes | pass | 420.060 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-focus | pass | 419.331 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills same-frame through standalone roles without a credential-bearing host API | pass | 389.942 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills same-frame-shadow through standalone roles without a credential-bearing host API | pass | 382.295 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow-nested through standalone roles without a credential-bearing host API | pass | 377.025 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow-frame through standalone roles without a credential-bearing host API | pass | 365.669 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills ajax through standalone roles without a credential-bearing host API | pass | 365.442 |
| browser | packages/browser-receiver/test/hpke.browser.integration.test.ts | executes the selected HPKE suite with a nonexportable key in an actual MV3 worker | pass | 365.420 |
| browser | packages/browser-receiver/test/discovery.browser.outcome.test.ts | the receiver-only discovery module executes in MV3 with private mappings and no Bun or Node globals | pass | 357.518 |
| integration | packages/key-authority/test/daemon.outcome.test.ts | actual compiled daemon separates management pipes from its bounded controller socket | pass | 355.434 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills open-shadow through standalone roles without a credential-bearing host API | pass | 351.935 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > fills attribute through standalone roles without a credential-bearing host API | pass | 336.449 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > acknowledges the actual request from /spa | pass | 324.746 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > rejects an altered authority permit before any receiver input | pass | 317.478 |
| tooling | scripts/test/release-workflow.test.ts | the actual workflow verifier accepts exact inputs and rejects altered tool material before identity | pass | 308.044 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > cleanup racing a pending effect prevents the second input | pass | 298.803 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > the original preparation deadline fences late input | pass | 288.278 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > fills the actual same-origin child document and submits exactly once | pass | 283.861 |
| security | scripts/test/scan-secrets.test.ts | push ranges include merge-only content and messages while deletion and malformed refs are safe | pass | 271.648 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow-frame | pass | 256.509 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > blocks a changed destination during /formdata-mutate | pass | 249.352 |
| tooling | scripts/test/release-workflow.test.ts | the actual workflow CLI adapter preserves proposal-only arguments and privately rejects failures | pass | 246.673 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > purges bounded expired metadata and notifications without deleting active grants or revocation evidence | pass | 246.602 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > claims one browser fill before effects and atomically records its bounded terminal receipt | pass | 242.892 |
| security | scripts/test/scan-secrets.test.ts | Git fixtures never inherit the caller's absolute index during hooks | pass | 240.983 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow | pass | 239.461 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /same-frame-shadow | pass | 233.969 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submitted username step permits only the password continuation | pass | 226.006 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > native submission serializes the approved fields before cleanup | pass | 222.617 |
| integration | packages/fill-executor/test/controller.integration.test.ts | pending selected-account retries deduplicate only the exact opaque selection | pass | 219.425 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires a bounded approval TTL and never extends it during later fill steps | pass | 215.600 |
| integration | packages/fill-executor/test/controller.integration.test.ts | local controller discovery publishes only metadata and requests the opaque selected item | pass | 214.915 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > submits the actual scoped form in /open-shadow-nested | pass | 214.097 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > fences stale receiver metadata and preserves uncertain submission across epoch rotation | pass | 213.047 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > acknowledges the actual request from /ajax | pass | 209.867 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps terminal grant decisions immutable and isolates every authenticated scope field | pass | 207.084 |
| security | scripts/test/scan-secrets.test.ts | precise public-vector allowances retain path, rule and candidate boundaries | pass | 198.434 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > requires independent recovery authority for every live approval and submit-step transition | pass | 198.257 |
| integration | packages/ap-relay/test/relay.outcome.test.ts | enforces five authenticated sockets per fingerprint in real Durable Objects and permits reconnect | pass | 196.220 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > cancellation confirms owned field cleanup | pass | 196.093 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | the actual sealed receiver searches encrypted metadata then releases only the opaque selected item | pass | 195.028 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > navigation prevents input through an old document identity | pass | 186.451 |
| integration | packages/key-authority/test/discovery-policy.test.ts | rolling quota is atomic, retry-idempotent and independent of receiver context or restart | pass | 186.425 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > installed rules block page worker and popup escape paths | pass | 183.330 |
| integration | packages/fill-executor/test/controller.integration.test.ts | does not promote mutable database approval or expiry beyond the receiver-owned grant witness | pass | 181.820 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > activates receiver metadata atomically without fabricating encrypted host keys | pass | 181.179 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > clears shadow inputs and copied attributes without submitting | pass | 179.579 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > changing the form during input stops submission and clears the first field | pass | 175.696 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > clears input properties and copied attributes without submitting | pass | 172.354 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > an unsubmitted username cannot authorize a password continuation | pass | 171.700 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through password cannot expose a currently held credential | pass | 169.844 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > password-only input is cleared without a further continuation | pass | 168.922 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through username cannot expose a currently held credential | pass | 166.972 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > per-effect revocation stops the next input | pass | 166.057 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-covered | pass | 160.759 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-cross-overlay before approval or input through standalone roles | pass | 158.292 |
| security | scripts/test/scan-secrets.test.ts | missing tools, scanner failures, malformed reports and escaped report paths fail closed | pass | 156.307 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through other-context cannot expose a currently held credential | pass | 155.332 |
| integration | packages/fill-executor/test/controller.integration.test.ts | an explicit managed denial arriving before the initial request reply still blocks automatic retry | pass | 154.787 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through sanitized cannot expose a currently held credential | pass | 154.100 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through host cannot expose a currently held credential | pass | 153.989 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-cross-overlay | pass | 153.425 |
| integration | packages/key-authority/test/discovery-policy.test.ts | discovery shares the authority total row cap without blocking exact retries or owner opt-out | pass | 152.964 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /override without input or submission | pass | 152.749 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-offscreen | pass | 151.706 |
| integration | packages/ap-relay/test/presence.outcome.test.ts | real relay scopes canonical presence to a signed mTLS controller binding and rejects tenant substitution | pass | 151.328 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through cached cannot expose a currently held credential | pass | 150.523 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-transform | pass | 148.993 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-ambiguous | pass | 148.519 |
| security | scripts/test/scan-secrets.test.ts | pre-commit scans only modified index blobs, treating renames as additions and excluding deletion | pass | 148.142 |
| integration | packages/key-authority/test/daemon.outcome.test.ts | CLI refuses missing management pipes, remote profiles and unsupported arguments privately | pass | 143.994 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | metadata disclosure through staged cannot expose a currently held credential | pass | 143.303 |
| security | scripts/test/secret-scanners.outcome.test.ts | application hook checks discard both diagnostic streams and reject arbitrary check names | pass | 142.079 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > keeps provider preferences and audit rows private to their owner | pass | 141.088 |
| tooling | scripts/test/release-policy.test.ts | the public history gate rejects shallow or overridden history and writes only a validated candidate | pass | 140.783 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > reconnects under the same label without reviving a revoked identity or deleting retained grants | pass | 140.693 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > rolls back a grant decision if its notification cannot be persisted | pass | 139.078 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /same-frame-hidden | pass | 138.026 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /hidden without input or submission | pass | 137.652 |
| integration | packages/fill-executor/test/controller.integration.test.ts | discovery publication rechecks expiry after its final authority await | pass | 137.018 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-hidden | pass | 136.263 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > delivers current owner-bound state and acknowledges a notification only once | pass | 134.882 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /opacity without input or submission | pass | 134.025 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /get without input or submission | pass | 133.607 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /readonly without input or submission | pass | 132.576 |
| integration | packages/key-authority/test/daemon.outcome.test.ts | actual source daemon separates management pipes from its bounded controller socket | pass | 130.155 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe form /text-password without input or submission | pass | 128.827 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-covered | pass | 126.537 |
| browser | packages/browser-receiver/test/dom.browser.integration.test.ts | real HTTPS receiver-only DOM scenarios > refuses unsafe frame or shadow target /open-shadow-wide | pass | 123.739 |
| security | scripts/test/secret-scanners.outcome.test.ts | staged formatting keeps configured ignores and cannot follow working-tree symlink escapes | pass | 122.558 |
| integration | packages/fill-executor/test/controller.integration.test.ts | a nonresponding discovery peer cannot exceed its original five-second polling ceiling with a frozen wall clock | pass | 118.467 |
| integration | packages/fill-executor/test/controller.integration.test.ts | a valid encrypted discovery reply delayed one second still fits the original search deadline | pass | 117.818 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | owner opt-out after encrypted release arrival withholds the credential grant and erases old references | pass | 117.497 |
| integration | packages/common/test/repository/d1.integration.test.ts | D1 shared repository contract > refuses state jumps that would discard a live connection's keys | pass | 115.894 |
| integration | packages/fill-executor/test/browser-host.test.ts | pending management target creation reserves its exact context and bounded capacity before Chrome responds | pass | 114.871 |
| tooling | scripts/test/function-coverage.test.ts | pinned Bun reports stable nested function identities across independent test subsets | pass | 114.734 |
| browser | packages/fill-executor/test/native-fill.integration.test.ts | compiled local receiver-only fill journeys > refuses unsafe same-frame-ambiguous before approval or input through standalone roles | pass | 111.803 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusal deny remains terminal and never becomes a granted credential | pass | 108.114 |
| integration | packages/fill-executor/test/controller.integration.test.ts | continues a clean username step with the same item and original deadline before password completion | pass | 108.005 |
| integration | packages/ap-relay/test/relay.outcome.test.ts | actual Wrangler/workerd relay outcome > authenticates stock-URL peers and forwards opaque bytes across fingerprint objects | pass | 104.340 |
| security | scripts/test/scan-secrets.test.ts | symlink target text is scanned without reading its external target or changing the index | pass | 103.433 |
| integration | packages/browser-receiver/test/managed-receiver.integration.test.ts | encrypted selected-release refusal locked remains terminal and never becomes a granted credential | pass | 100.854 |
