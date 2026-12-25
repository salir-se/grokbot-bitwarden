# Testing Strategy

`grokbot-bitwarden` uses a full, layered test pyramid aligned with
[`09-test-plan.md`](../spec/09-test-plan.md). Every layer has a specific purpose — do not repeat the
same assertion at two layers. One test per feature is exempt from that rule and mandatory: its
[outcome test](#outcome-tests).

All TypeScript/Bun unit, contract, protocol, integration, and security suites run on **Bun test**
(`bun test`). All browser E2E suites run on **Flashwright** against the local `login-lab` test harness
(using the existing approved browser harness). The managed receiver itself executes in Chromium MV3 without Bun/Node globals; Bun test/build success alone is not browser protocol evidence.

---

## Execution lanes and timing evidence

Both Git hooks run the quick tests. They include all unit, contract and protocol suites, fast integration tests including SQLite migrations, and selected site and delivery checks. The real offline scans still run on staged files and outgoing history. Scanner fixture tests and browser journeys run during full qualification. See [suite selection](../../scripts/test-layers.ts) for the exact files.

Quick runs collect fresh coverage in `.output/test-performance/quick`. They fail on missing evidence, missing suites, skipped tests or coverage below either configured floor (85% lines and 85% functions). These percentages describe code instrumented by the selected tests. Full coverage is measured independently across all nine layers. Quick evidence never enters the full coverage join.

PRs with code changes and pushes run the quick checks in the static job. Scheduled CI at 02:17 UTC and manual CI also expand all nine layers. Each suite has one full execution home. A matrix failure leaves peer jobs running. The gate checks complete revision-bound inventories and merged coverage. Release builds and production delivery require full source verification. Staging uses the quick gate followed by deployment smoke tests.

| Command | Execution home |
| --- | --- |
| `bun run test:quick` | Fast checks and their own aggregate line and function coverage |
| `bun run test:unit` | Pure validation, routing, state machines and mocked internal ports |
| `bun run test:contract` | Wire/schema/golden compatibility without real storage |
| `bun run test:protocol` | Pinned protocol codec, encrypted fake peer and FUC behavior |
| `bun run test:integration` | Real SQLite/D1/Worker/process adapters, released AAC and Vaultwarden probes when provisioned |
| `bun run test:browser` | Real MV3/HTTPS forms, frames, shadow roots and native fill journeys |
| `bun run test:security` | Browser canary/isolation outcomes and actual offline secret scanners |
| `bun run test:chaos` | Forced worker/process restart, interrupted transport and recovery outcomes |
| `bun run test:load` | Local pairing regression using 100 concurrent bootstrap requests against an in-memory room. Checks per-client limits, distinct links, restart and retry timing. The recorded burst duration gives no deployment capacity or soak evidence. |
| `bun run test:tooling` | Actual build, release and workflow-tool qualification |
| `bun run test` | Complete serial run with explicitly enforced aggregate line/function coverage floors |
| `bun run test:mutations` | Nightly regression detection experiment with separate evidence and no coverage contribution |
| `bun run test:report` | Validate all lane artifacts and enforce combined coverage |

Every native JUnit case above **100 ms** appears in `.output/test-performance/<lane>/slow-tests.md`
and `report.json`; the joined `summary.md` includes every lane. The threshold triggers investigation
at all levels. Real browser and process tests retain explicit longer budgets. Fixed phase telemetry
records setup/cleanup separately when available and contains no page data, identifiers or credentials.
Raw application diagnostics and raw JUnit failure bodies never enter these artifacts. Use direct
`bun test <file>` for private debugging. Scoped commands accept `--randomize` and `--seed=<number>`.

### Nightly mutation testing

At 02:17 UTC the scheduled CI workflow asks whether unit tests catch deliberately introduced regressions. Run `bun run test:mutations` locally or replay a sample at its recorded revision with `bun run test:mutations 2026-12-16` (UTC date). Use a clean checkout with dependencies installed. The runner copies tracked working files into a temporary directory, runs each assigned unit file unchanged, then changes one source location at a time and starts a fresh Bun test process. It restores the source between trials and removes the copy afterward.

- **Audited regressions** replay the [34 reviewed faults](unit-test-audit-2026-12.md). Each requires an assertion failure in the expected scenario. A survivor fails nightly CI. When refactoring a target or renaming a test, update the [catalogue](../../scripts/mutations/catalog.ts) in the same change and confirm the scenario still catches the intended fault.
- **Rotating sample** changes six numeric boundaries each day in selected modules. Any assertion failure in the assigned unit file counts. Review survivors against the intended behaviour, including whether the change is equivalent or a different suite already exercises it. Add a behaviour test for a meaningful gap. This sample is advisory and varies by date.
- **Invalid evidence** fails the job and suppresses the affected score. Examples include a stale or ambiguous target, a failing baseline, a changed or skipped test inventory, a crash or a timeout. Fix the experiment before interpreting the score.

Each score is the percentage of that group's mutations detected by the assigned unit files. Neither score estimates detection across the entire repository. The job summary lists survivors and invalid trials with their source and test paths. The `mutation-evidence` artifact retains `report.json` and `summary.md` for 30 days. Local results go to `.output/mutations/`. Reports omit source snippets, raw test output and failure bodies. History shows up to seven previous scheduled measurements with the same audited catalogue hash. Missing history leaves the current measurement usable.

### Keeping suites cheap

Most behaviour is pinned by cheap unit and contract tests. Integration, browser and process suites keep only what needs real wiring: real storage, transport, crypto sessions, browsers or binaries. When a rule is pure logic (for example, which held credential field or name transform a metadata guard must refuse), cover its variants in the unit tests and keep one or two integration cases to prove the real state reaches it. Tests that check a limit (history caps, link limits) seed state just below the limit and cross it through the real request path, instead of making thousands of calls. After such a rewrite, change the limit in the source by hand and confirm the test fails.

The suite launcher points each suite's `TMPDIR` at a RAM-backed directory (`/dev/shm`) when the machine has one. Durable SQLite stores such as the key authority (rollback journal, default synchronous mode) sync commits to disk, and on disk those syncs were most of the integration lane's time. Production durability settings are unchanged. Set `GBB_TEST_TMPDIR` to choose another scratch location. Machines without `/dev/shm` keep their normal temporary directory.

The complete command runs the same layer entrypoints serially and uses the same CI evidence join, so local verification and independent jobs exercise identical assignments. The complete serial command and final CI join enforce the configured aggregate 85% floors explicitly.
The native configuration uses the correct plural `lines`/`functions` keys; the old singular keys were
ignored by pinned Bun. Direct `bun test --coverage` applies Bun's per-file floors. Orchestrated runs use
a temporary per-file floor of zero and require complete evidence before applying the aggregate floor.
Coverage accounts for actual repository `packages/` and `scripts/` source (including embedded SQL); temporary programs generated outside the checkout cannot inflate the totals. Line hits union by source location. A test-only, in-process inspector session provides stable function
byte ranges because native LCOV totals vary with instantiated code paths. Source hashes, exact native
function counts and hit bounds are validated before the join. The session opens no debugger port and
reports no source text, function names or runtime values. Real child-process qualification verifies the
collector against native LCOV, including nested functions and later-file teardown. Missing/failed or
revision/source-mismatched reports and malformed counts fail the gate. An unimplemented layer is a
visible coverage gap. See [the execution and coverage decision](../adr/0031-independent-test-pyramid-jobs-and-timing-evidence.md).

Controller timing rules use an injected monotonic clock, polling delay and renewal scheduler in tests;
production defaults remain unchanged. Broker cases share a relay lifecycle but retain fresh authority,
peer, ledger, artifact and Chromium profile. DOM/native cases have individual names, fresh targets or
contexts, counter deltas and explicit completion witnesses. Immutable compiled executables can be
reused within a test process; native fixture authorities and peers retain their original file-scoped lifecycle; each case uses a fresh context/target/grant, and destructive restore uses an independent fixture.

---

## Target revision and evidence boundary (2026-12-02)

The [extension profile](../spec/13-extension-autofill-profile.md) moves approved-item Noise decryption and transient memory into the restricted receiver. The host Fill Controller uses only opaque commands/grants/receipts; private CDP can control its worker and trusted metadata but never carries credential values or types passwords. Current secret-bearing stubs remain implementation debt. Historical test reports keep their original scope and do not validate this new target.

PR-08a first qualifies managed extension install/update/coexistence, private worker control, browser-safe codec interoperability, receiver identity/key bootstrap and MV3 suspension/restart with disposable items. PR-08/09 then implement the receiver/controller boundary; PR-11 must exercise the actual receiver. Unsupported stock capabilities fail closed, never fall back automatically to F1 or a full unlocked vault extension. Sample-only contracts can proceed while Gates A–C remain open.

## Test Pyramid

This table is the single definition of the test layers. The [test plan](../spec/09-test-plan.md) maps acceptance criteria, security gates and the definition of done onto them (§9.3–9.8):

| Level | Tooling | Scope | Reference |
| --- | --- | --- | --- |
| 1. Unit | `bun test` | `packages/common` (`SecretBytes`, `redactLeakedTokens`, ULIDs, `KeychainError`), `arktype` schemas (`'+': 'reject'`), routing algorithm, exhaustive state-machine transition tables, eTLD+1 / host-binding logic, error mapping, TTL/zeroize timers | `09-test-plan.md` §9.1 |
| 2. Contract | `bun test` + JSON Schema / `arktype` + golden files | Every tool input/output/error against [`06-tool-contracts.md`](../spec/06-tool-contracts.md); approval-note schema; additive-only regression check on `FillCredential` for 1Password (`09-test-plan.md` §9.6) | `09-test-plan.md` §9.1, §9.6 |
| 3. Protocol / FUC | `bun test` + Fake UserClient (FUC) | `Noise_NNpsk2` PSK handshake, `XChaCha20-Poly1305` request/response, replay/reordering (`T-SEC-04`), 24 h rekey, +90 s clock skew, malformed frames, unknown message types (`NFR-11`), scripted approve/deny/delay/locked/ambiguous (`T-APR-01..08`) | `09-test-plan.md` §9.1–9.4 |
| 4. Integration / Vaultwarden E2E | `bun test` + local `ap-relay` + `aac listen --provider example` / Vaultwarden container | Real tunnel end-to-end without a production vault (`T-CON-01..07`, `T-REQ-01..06`, `T-REV-01..05`, `T-NET-01..03`, `T-DAT-01..03`, `T-AUD-01..02`); real-client compatibility record for stock `aac` | `09-test-plan.md` §9.1, §9.4 |
| 5. Browser E2E | **Flashwright** + local HTTPS `login-lab` | Actual restricted receiver fill/cleanup and opaque controller/broker flows across `/simple`, `/two-step`, `/spa`, `/iframe-same`, `/iframe-cross`, `/redirect-offsite`, `/picker`, `/otp`, `/signup`, `/maxlen` (`T-FIL-01..11`), concurrent fill barriers, post-fill masking (`T-SEC-10`, `T-SEC-15`), decoy/GET/off-origin rejection (`T-SEC-16`) | `09-test-plan.md` §9.1–9.4 |
| 6. Security Canary | `bun test` + FUC + heap/artifact scanner + isolation harness | All release-blocking security gates **`T-SEC-01..19`** (canary leak scan across all artifacts, schema fuzz, token-in-chat redaction, receiver/controller, private extension channel and browser CDP isolation `T-SEC-05`/`05b`, host binding, approval policy `T-SEC-17`, local scrubber `T-SEC-18`, denial retry `T-SEC-19`) | `09-test-plan.md` §9.4, [Security Principles](./security-principles.md) |
| 7. Chaos | `bun test` + fault-injection proxy | Relay kill, peer drop, receiver/controller restart fencing and MV3 suspension (`T-EXP-04`), unreachable receiver on disconnect (`T-REV-05`), KMS failure, lost submit ack (`T-FIL-10`) | `09-test-plan.md` §9.1, §9.4 |
| 8. Load & Soak qualification (pending) | `k6` | `NFR-1/2/3/6/7` latency at p95 under 100+ concurrent connections (FUC with 200 ms think time), heartbeat `degraded` (≤100 s) and recovery (≤60 s), 24 h soak across a rekey boundary | `09-test-plan.md` §9.5 |

> **Release gate reminder (`SEC-2`):** Passing Fake UserClient or `--provider example` suites proves
> Grok Bot's protocol and fill logic, but does **not** satisfy the fresh-approval UserClient gate for
> real-vault activation (`09-test-plan.md` §9.8).

---

## Outcome Tests

A green pyramid proves what individual functions do. It does not prove the feature works end-to-end.
Defects hide in the seams: a background alarm that skips every job, a flag default that turns a handler
into a no-op, a fake that omits a constraint the real DB enforces, or a renamed log line that silently
blinds an alert.

These **8 Outcome Test Rules** apply to every feature, at every level:

1. **Name the outcome, and test it.** Every feature states the user-visible outcome ("when the user
   approves a correlated release in Bitwarden, the restricted receiver fills `login-lab`, reports bounded receipts and discards transient items without returning a credential byte to the host/model") and has one **outcome test** that fails unless that outcome
   occurs. It drives the real entrypoint (tool handler, HTTP/Worker route, Durable Object `fetch()` /
   `alarm()`, Cron `scheduled()`, CLI command) and asserts the real side effect, using fakes only at
   external vendors (KMS, Bitwarden UserClient via FUC). Name the file **`*.outcome.test.ts`**, or mark
   `// Outcome test:` in its header.
2. **A skip is not an outcome.** A test that asserts a skip, fallback, guard, or no-op (e.g.,
   `FEATURE_DISABLED`, `APPROVAL_POLICY_UNVERIFIED`, or `RATE_LIMITED`) documents a refusal. It never
   counts as the feature's outcome test, and a feature whose only tests assert refusals is untested.
   When a refusal test pins a temporary limitation (such as P2 write protocol `D-3` or `SEC-2` stock
   `aac` gating), link the tracking issue/decision that removes it.
3. **Test the flag state the environments have.** Controller and receiver code is not only tested at coded
   defaults (`credential_provider_bitwarden = false`), which turn the feature off. Every feature's
   outcome test runs with **release flags ON** (`credential_provider_bitwarden = true` and any phase
   flags active in staging/production). If a flag combination turns the feature into a no-op, fix it or
   document it explicitly. Outcome tests for paths not gated by any flag declare
   `// outcome-flags: <why no flag gates this path>` in their header.
4. **Fakes carry a contract.** A fake of another service, storage adapter, KMS wrapper, or the Fake
   UserClient (FUC) must offer what the real implementation offers and refuse what the real
   implementation refuses. Either run the fake and the real implementation through the same shared
   contract test suite, or pair the fake with at least one integration test through the real binding
   (real `ap-relay`, real `bun:sqlite`/D1 schema, real `aac` compatibility check).
5. **Background, Durable Object, and Cron handlers are a level.** Cloudflare Durable Object `alarm()`
   handlers (grant TTL expiry, heartbeat watchdog, denial-pause expiry), Cron `scheduled()` handlers
   (30-day terminal-grant and 90-day audit retention purges; revocation evidence is retained), and async notification workers have no browser
   to notice when they silently stop running. Each must have an outcome test that invokes the exported
   `scheduled()` / `alarm()` / queue handler directly and asserts both the persisted state change and
   the emitted structured log event.
6. **Round trip for data tools and migrations.** A database migration is applied to a fresh database
   and read back (`T-DAT-01`, `T-DAT-02`); a backup containing a subsequently disconnected session is
   restored and tested against the independent revocation record (`T-DAT-03`); an encrypted `sops`
   config is decrypted and validated by the startup schema. Asserting the bytes written is not enough.
7. **Ran once for real.** A feature with no UI (relay presence extension, TTL reaper, audit retention
   cron, receiver restart reconciler) is done only when it has run once in staging (or local-first full stack
   for pre-staging milestones) and the PR records the real execution evidence (structured log line,
   audit row, or command output). Asynchronous handlers also ship with alerts on **silence** (it never
   ran) and on **skips** (it ran and did nothing).
8. **An alert is tied to the line it reads.** Any operational monitor or alert matching a structured
   log message, metric name, or `ErrorCode` (e.g., disconnect cleanup deadline missed `FR-13`, heartbeat
   loss rate `NFR-9`, canary scrubber hit `SEC-12`, replay drop `T-SEC-04`) must have a unit test that
   imports or exercises the emitting code and fails if that log key or reason code is renamed or
   removed.

---

## Tests Are Atomic

A test owns its inputs and passes in any order — alone, in parallel, or after any other test in its
file. A test that passes only because an earlier test left behind a mock implementation, a module-level
cache entry, a fake clock, or a DB row is a record of one execution order, not a contract.

- **Reset implementations, not just call counts.** In `bun:test`, always restore spies and reset mock
  implementations in `afterEach` (`mock.restore()` / explicit factory resets) so a per-test override
  never leaks into the next test. Give every injected mock a safe default implementation rather than
  returning `undefined`.
- **Isolate module-level caches and singletons.** Heartbeat status caches (`NFR-3`), denial-rate sliding
  windows (`SEC-11`), and receiver transient grant memory and controller opaque operation maps (`FR-9`) must be instantiated per test or
  explicitly cleared and zeroized in `afterEach`.
- **Control time explicitly.** Any test covering grant TTL (300 s / 900 s), approval timeout
  (30..600 s), heartbeat keepalive (45 s), or denial-pause windows (600 s) must use an injectable clock
  or fake timers — never real wall-clock `setTimeout` sleeps.
- **Keep imports static.** Avoid dynamic `await import(...)` inside individual test bodies; module
  load cost belongs to file startup, not the first test's execution budget.
- **Prove order independence.** Verify new and modified test files pass both in isolation
  (`bun test <file>`) and under randomized execution order (`bun test --randomize` across multiple
  seeds in CI).

---

## Selecting unit tests

Start with a user journey or a contract that another component depends on. Name the plausible
mistake and its consequence. A fresh confirmation code accepted at the deadline would bind a
connection after consent expired. Replaying a code that already succeeded exercises a different
rule. Give each deadline case an unused code so that replay protection cannot mask the defect.

Use the following questions to compare candidates. Rate each dimension from 0 (absent) to
5 (strong evidence). Multiply the rating by the weight and divide by five, then add the results.
The [December audit](unit-test-audit-2026-12.md) shows examples and the limits of these judgments.

| Criterion | Weight | Evidence to look for |
|---|---:|---|
| Business value | 25 | A named owner, agent or operator can complete a task or receives an actionable refusal. |
| Risk reduction | 25 | The test protects a consequential boundary such as recipient, consent, expiry or revocation. |
| Regression detection | 20 | A plausible defect fails the specific assertion. Identify the extra protection over adjacent cases. |
| Behavioural independence | 15 | The expectation comes from a rule, known answer or external observation and survives internal refactoring. |
| Readability | 10 | The title and Given, When, Then and And comments explain the decision. A failure identifies the case. |
| Execution efficiency | 5 | The case runs deterministically in isolation with a controlled clock, bounded inputs and minimal setup. |

Use 90–100 as examples, retain 75–89, improve 50–74 and rewrite or consolidate 25–49.
Below 25, first demonstrate equivalent protection elsewhere before considering removal.
Keep critical security and protocol checks at every score. A low score may signal a poorly
expressed test of an essential guarantee. Line and function coverage retain their independent floors.

### Demonstrating additional protection

1. Choose the cheapest layer that can observe the real decision. Check both a valid action and
   a refusal, including the absence of unwanted release, storage, retry or disclosure.
2. Select distinct input classes. Use tables for boundaries and state transitions. Give each case
   independent state and check published values or reference vectors instead of production helpers.
3. For a critical change, run the focused file against the correct code and a single realistic
   mistake in a disposable copy. Reproduce a relevant historical defect when feasible. Confirm
   the intended assertion fails. A build error, missing fixture or timeout provides no such evidence.
4. Compare the same fault against the prior tests. Record which behaviour now fails, which cases
   overlap, and any untested risks. Treat equivalent changes and inconclusive runs separately.
   A small, selected sample cannot establish a suite-wide detection rate.
5. Run the file alone and with randomized peers. Preserve the existing hook budget by keeping
   experiments outside routine quick tests. Exercise real browser, transport and vault interactions
   in the relevant higher layers.

## Human Readability First

Every unit test divides itself with `Given / When / Then / And` comments that describe each step at a
high level:

```ts
// Given: an active Bitwarden grant bound to https://login-lab.test for user A
// When: user B attempts FillCredential with user A's grant ID
// Then: FillCredential rejects with GRANT_GONE and emits zero keystrokes
// And: the original grant remains intact and unexposed to user B
```

Validation rule: reading only the `Given / When / Then / And` comments must be enough to understand
**why the test exists, what scenario is tested, how it is exercised, and what outcome is expected**. If
it is not, improve the comments or split the test.

---

## Receiver outcome and failure evidence

- Canary values may exist only in the trusted UserClient/receiver and destination input path. Capture host/controller/backend/MCP/model outputs, logs/traces/stores/profile artifacts and model-visible screenshots, DOM, accessibility and event streams; assert no credential value crosses those boundaries. A fake or extension upload ID does not close this gate.
- Test capability/build/channel substitution, forged owner/browser/session epoch, cached/replayed/wrong-request approvals, delayed/reordered status, and final decisions stopping automatic polls/requests. Unverified approval returns `APPROVAL_POLICY_UNVERIFIED`; unsupported receiver capability returns `FEATURE_UNAVAILABLE`.
- Drive navigation/focus/revoke/TTL/conversation-end races before input and submit, duplicate operations/lost receipts, worker suspension/restart, submit-false residue and cleanup failure. Assert no repeat submission, no reconstructed persisted credential payload, and quarantine/discard before returning inspection when cleanup is unverified.
- Restore old metadata against an independently authoritative revocation record; unknown authority must fence use. Browser compatibility, real fresh approval and production load remain separate evidence requirements from passing local fixtures.

## Rules of Thumb

- **Prove a rule at the cheapest level that can.** Test `SecretBytes` zeroization, eTLD+1 matching,
  state-machine transitions, and `arktype` schema rejection at Level 1 (Unit), not by spinning up
  Flashwright. Reserve Flashwright for real browser form, frame, focus, masking, and redirect behavior.
- **Never wait under a shorter clock than the test's own budget.** When awaiting async events in
  integration or Flashwright tests, wait on explicit state transitions or DOM/network events — never
  hard-coded `sleep(500)` delays that flake on loaded CI runners.
- **Treat structured logs as primary verification, not noise.** Assert the allow-listed structured log
  fields and absence of canary secrets (`T-SEC-01`) with the same rigor as return values.
- **Never use real Bitwarden credentials in automated suites.** Every automated test uses synthetic
  canary credentials (`canary.user@example.test`, per-run `CNRY-<24 chars>`, fixed test TOTP
  `JBSWY3DPEHPK3PXP` per `09-test-plan.md` §9.2).

---

## Suite Health: Two Non-Negotiable Invariants

These invariants hold for every package at every level. A green `bun test` run that violates either one
is still a broken run.

### 1. A passing test prints nothing

Console output on a *passing* test is a defect: it buries real failures under noise and trains engineers
to ignore logs.

- Shared test setup buffers `console.*` and structured logger output per test, discards the buffer on
  pass, and flushes it to `stderr` only when a test fails — so every failing assertion arrives with the
  exact log lines that led to it.
- A test that explicitly spies on a logger or console keeps its spy intact.
- **Fix the cause, not the symptom.** Unexpected stderr/stdout during a passing test usually signals a
  real bug (an unhandled promise rejection, a leaked timer firing after teardown, a missing test env
  binding, or an uncaught warning). Fix the root cause — never delete a production structured log line
  that observability depends on.

### 2. No unit test takes longer than 300 ms

300 ms is the hard per-test budget for Level 1 (Unit) and Level 2 (Contract) tests. A slow unit test is
almost always a design signal, not an inherent cost:

| Symptom | Real cause | Fix |
| --- | --- | --- |
| 300 ms–1 s per DB test | Replaying all SQL migrations from scratch in `beforeEach` | Clone a pre-migrated in-memory or temporary `bun:sqlite` snapshot per test; clean up in `afterEach` |
| Seconds on TTL / retry / backoff tests | Real `setTimeout` waiting on wall-clock time | Inject a deterministic clock or use fake timers with zero base delay |
| Slow crypto / handshake unit tests | Re-running full key-derivation/scrypt or spawning child processes per case | Use fast unit fixtures for non-crypto logic; isolate real KDF/process tests to dedicated protocol/integration suites |
| Mega-suite over budget | Testing pure validation/routing rules through Flashwright or full HTTP boot | Push pure rules down to Level 1 (`bun test`), keep one Flashwright/integration test for the real wiring |

Raising a test timeout is not a fix — it hides the breach. Legitimately slower tests (integration,
Flashwright E2E, chaos, k6 soak) live in their dedicated layers/lanes with explicit budgets.

---

## External Calls and SQL Inspection

Every external communication — `fetch`, relay WebSocket frames, KMS encrypt/decrypt calls, and database
queries (`bun:sqlite` / Cloudflare D1) — is both a correctness and a latency/cost concern.

- **Assert external call count and shape.** Every test that crosses a network or service boundary
  asserts both *how many* calls were made and their exact payload shape. This catches refactors that
  double KMS round-trips, violate `NFR-3` (e.g., `GetCredentialProviderStatus` making a network hop to
  the UserClient when it must read cached state only), or send duplicate `credential-request` frames.
- **Inspect generated SQL.** Every repository/storage function backed by `bun:sqlite` or Cloudflare D1
  has at least one test that captures and inspects its executed SQL statements:
  - Query count (no N+1 loops on batch login requests or audit log queries).
  - No `SELECT *` (explicit column projection only — prevents accidental secret/key-column fetches).
  - Parameterized bindings only (no string interpolation).
  - Index usage verified via `EXPLAIN QUERY PLAN` on hot paths (connections by `user_id`, grants by
    `entry_id`/`expires_at`, audit log by `user_id` + `created_at`).

---

## Test Infrastructure Notes

- **Runner & browser harness:** All JS/TS tests use **`bun test`**. Browser E2E tests in
  `packages/e2e-tests` use **Flashwright** against the local `login-lab` HTTPS server.
- **Workspace quality gate (`bun run verify`):** Runs native Bun formatting and typechecking,
  quick tests with coverage, documentation/Mermaid validation, permissive license enforcement
  and SOPS checks. Use `bun run verify:full` for all nine layers and combined coverage.
  Run `bun run audit` for the separate dependency audit.
- **Artifacts directory (`.output/`):** All generated test artifacts — coverage reports, Flashwright
  traces/screenshots, canary leak capture dumps, and k6 load/soak summaries — are written strictly to
  the gitignored `.output/` directory so the repository stays clean.
- **Coverage and security gates:** Deployable services/workers enforce coverage thresholds in CI while
  `T-SEC-01..19` and `bun audit --audit-level=critical` act as hard release blockers
  ([ADR-0012](../adr/0012-github-actions-cicd-and-release-cycle.md)).


Compiled test executables live in scratch owned by the outer runner and are removed after the child
exits, including failed runs. Direct `bun test` calls use explicit per-file `afterAll` cleanup. Bun's
test runner skips process-exit listeners, so those listeners cannot own this cleanup.


## Opt-in Docker vault-to-browser qualification

Run `bun run test:docker-vault` after provisioning the exact local images in the [trusted-browser qualification decision](../adr/0041-trusted-agent-browser-docker-qualification.md). This starts a volatile Vaultwarden and separate owner/agent Chrome containers, runs the actual source controller and trusted receiver, and verifies submitted username/password/TOTP at an independent HTTPS fixture. The local MCP HTTP handler uses a fixture principal and private driver orchestration; this is not deployed Grok/Cloudflare transport qualification. Ordinary verification explicitly skips these two opt-in scenarios; the dedicated command enables both and fails on missing prerequisites. Component browser tests and deterministic refusal tests remain in the regular pyramid.

The runner honors `TMPDIR`, uses RAM-backed tmpfs for vault data, publishes only a random loopback vault port, exposes no TCP debugging endpoint, and cleans owned containers/scratch on normal completion, signals and bounded failure. Container metadata/daemon errors and credentials are not reported. Image unavailability requires explicit provisioning, not a fallback to a fake vault or personal browser.

## Hosted delivery tests: run the smallest relevant slice first

The owner requested isolated tests that can be repeated before a full website journey. The [staging transport proposal](../adr/0042-staging-hosted-owner-extension-transport.md) adds a trusted-agent-browser profile; these tests do not replace the protected native profile or its security canaries. Run the commands below from the repository root. Each suite remains assigned to its existing execution lane; this matrix is a debugging and evidence map, not another duplicate test runner.

| Slice | Independently runnable command | What a green result proves | Explicit fixture or limit |
| --- | --- | --- | --- |
| Protocol shape and metadata secrecy | `bun test packages/common/test/hosted-delivery.test.ts packages/mcp-plugin/test/hosted.protocol.test.ts packages/mcp-plugin/test/hosted-tools.test.ts` | Exact envelopes, role masks, handles, output filtering and fixed refusal behavior | No browser, real vault, public site or deployed service |
| Code-derived enrollment authority | `bun test packages/common/test/hosted-enrollment.test.ts packages/mcp-plugin/test/pairing-room.test.ts packages/mcp-plugin/test/pairing-hosted-bridge.test.ts` | Exact grant/receipt shape, fixed acceptance-derived expiry, serialized use, confirmation/storage overlap and reset/replacement refusal | Controlled clock/storage/sockets; not extension/host attestation or independent malicious-service protection |
| Saved URI matching and decrypted metadata | `bun test packages/common/test/bitwarden/uri-match.test.ts packages/common/test/bitwarden/unlock.test.ts packages/common/test/origin.test.ts` | Full-private-PSL domains, structured mode retention, Host ports, Never, unsupported modes and malformed rules | Synthetic personal items; another client's custom default setting is not imported |
| Extension installation artifact | `bun test packages/browser-receiver/test/hosted-artifact.test.ts` | Manifest permissions, bundled resources, license notices and receipt hashes | A build/receipt is not marketplace installation or signed attestation |
| Install-page instructions and ZIP publication | `bun test scripts/test/install-site.test.ts` | Prompt/content, staging packaging and public resource identity contracts | Does not prove Grok can operate Chrome's installation UI |
| Desktop/mobile connection design | `bun test packages/e2e-tests/test/install-layout.browser.test.ts` | Reviewed hero/setup/access images, geometry, overflow, approval placement, keyboard scrolling and full prompt copy in pinned Docker Chrome | Access uses a deterministic connected/pending DOM fixture; no real authentication, QR redemption or physical-phone claim |
| Actual Chrome load and popup lifecycle | `bun test packages/browser-receiver/test/hosted-extension.browser.test.ts` | Actual extension worker/popup origin checks and restart behavior | Disposable Chromium profile, no physical user or marketplace |
| Discovery with fake browser APIs | `bun test packages/browser-receiver/test/hosted-browser.test.ts packages/browser-receiver/test/discovery.test.ts` | Opaque handles, strict selection and browser-metadata invalidation | Injected browser/DOM ports; no actual browser layout evidence |
| Sign-in forms from real websites | `bun run test:forms` | Every labelled field gets its role and every decoy stays without one, in real Chrome at the original address with the network cut off | [Saved forms](../../packages/browser-receiver/test/login-forms/README.md) from the day each page was read; no live website, fill or sign-in |
| Real page layouts, forms and frames | `bun test packages/browser-receiver/test/discovery.browser.outcome.test.ts packages/browser-receiver/test/extension-fields.browser.test.ts` | Named HTTPS fixtures, field/visibility/form checks, frame/shadow boundaries and explicit refusals | Local `login-lab`, not an external site's authentication service |
| Pairing and receiver transport state | `bun test packages/browser-receiver/test/hosted-pairing.test.ts packages/browser-receiver/test/hosted-channel.test.ts` | Code-derived one-use grant, automatic exact-key acknowledgement, receiver epoch and source lifecycle contracts | Controlled channel and host ports, not deployed routing |
| Owner approvals and local matching | `bun test packages/mcp-plugin/test/hosted-owner.test.ts packages/mcp-plugin/test/owner-delivery.test.ts packages/mcp-plugin/test/unlock-controller.test.ts` | Saved-URI policy and role eligibility, explicit local choice, fresh consent, signed delivery and async cancellation | Scripted owner gestures and injected vault boundaries |
| Room/Hub and MCP bridge | `bun test packages/mcp-plugin/test/hosted-delivery.test.ts packages/mcp-plugin/test/pairing-hosted-bridge.test.ts` | Real exported handlers with controlled sockets/storage; reservations and bounded metadata | In-process adapters, not production Cloudflare or Grok identity |
| Actual hosted extension over a WebSocket | `bun test packages/browser-receiver/test/hosted-transport.browser.test.ts` | Shipped extension, actual Chrome input and signed ciphertext over a local network fixture | Fixture control-plane authority/source, not the live owner Worker |
| Receipts, replay and lifecycle | `bun test packages/browser-receiver/test/trusted-extension-fill.test.ts packages/mcp-plugin/test/owner-delivery.test.ts packages/mcp-plugin/test/hosted-delivery.test.ts` | One-shot consumption, expiry, generation/target mismatch, lost input acknowledgement and refusal states | Run the relevant named case; `filled` still does not mean signed in |
| Owner phone layout and recovery | `bun test packages/mcp-plugin/test/pairing-page.browser.test.ts packages/mcp-plugin/test/notifications.browser.test.ts` | Real Chrome entry/CSP, mobile viewport, shared two-tab status/reset, pagehide/reload, native notification display records in foreground/background and denied-permission refusal, synthetic click routing | Mocked vault and push arrival/click focus; getNotifications does not prove OS presentation, physical phone push or provider delivery |
| Shared same-connection card in real Chrome | `bun test packages/mcp-plugin/test/pairing-page.browser.test.ts --test-name-pattern 'two real tabs'` | Actual app/controller/KDF assets, real two-tab DOM and loopback WebSockets, passive zero vault calls/derivations/unlock reports, both disconnect directions and stale-frame fencing | Stand-in room and synthetic vault responses; not real server aggregation or physical QR admission |
| Composed real-vault actor journey | `bun run test:docker-vault` | Real disposable Vaultwarden, two Docker Chrome profiles, actual selected input and independent fixture acceptance | Private driver/fixture principal; does not activate hosted production |
| Composed hosted network journey | `bun run test:docker-hosted` | Actual owner page, local Worker/DO, public MCP and hosted receiver transport with Docker Chrome and a real disposable vault | Fixed vault upstream adapted locally, scripted approvals, local HTTPS verifier; not deployed staging or Grok |
| Local OpenID Connect qualification | `bun run test:docker-oidc` | Composed hosted journey plus a real Keycloak realm, separate OTP challenge, code exchange and signed identity check | Disposable test realm and relying party, scripted owner, no external accounts |
| Deployed staging transport | `GBB_HOSTED_SERVICE_URL=https://gbb.salir.one GBB_VERIFY_SHA=FULL_DEPLOYED_40_HEX_SHA bun run test:docker-hosted` | Deployed owner/Worker/MCP/receiver transport and downloaded ZIP/receipt identity at the required SHA | Real local Vaultwarden is adapted only in the owner browser; does not prove Bitwarden Cloud, physical phone push or Grok installation |
| Physical phone and Grok acceptance | Follow the acceptance sequence below | Only the device/browser effects actually observed | Desktop mobile viewport and scripted decisions are not human/device evidence |

Replace `FULL_DEPLOYED_40_HEX_SHA` with the exact deployed forty-character source SHA; do not infer it from the current checkout or use an unverified latest-build label. With no service URL the hosted command starts local Wrangler. With the service URL it checks the actual deployed extension ZIP/receipt and uses the deployed control plane while adapting the vault upstream only inside the disposable owner browser.

For one failing case, copy its exact test title from runner output and use `bun test FILE --test-name-pattern "exact test title"`; then rerun the file before composing the full journey. Avoid expanding the scope to a real account or public website while diagnosing a deterministic local layout or codec failure.

A successful fixture-page test establishes that its HTML and our field/input code work together. If the fixture accepts a login, its backend is still a fixture. A real Vaultwarden test adds actual encrypted vault sync/decryption; it does not add Bitwarden Cloud, custom-server product configuration or a real public website. A local Worker test adds actual Worker/DO routes; it is still not the deployed staging environment. Report these layers separately.

The Docker commands require the exact preprovisioned images in [the Docker qualification decision](../adr/0041-trusted-agent-browser-docker-qualification.md). They enable the opt-in scenario and fail when Docker, an image, the browser or vault is unavailable. A direct `bun test` on an opt-in journey may skip; record it as not executed. The runner must not pull images silently, fall back to a fake vault/personal profile, or clean resources it does not own. `TMPDIR` and bounded cleanup rules apply on success and failure. Chrome's `HOME` is explicitly set to the caller-owned mounted scratch so numeric CI users need no matching account or writable home in the image; that home follows the same cleanup lifetime.

### Current local implementation evidence

The new one-code composed hosted journey has run locally with the actual Worker/DO, mobile-sized owner browser, actual extension, disposable real Vaultwarden and independent username/password/eight-digit-TOTP fixture verifier. It performs no owner Approve browser click or extension Confirm call after the six-digit acceptance. Unit/contract regressions separately exercise one-use enrollment and asynchronous persistence races. The two-tab Chrome case uses a stand-in room/backend, and the URI suites use synthetic records; report those limits rather than promoting all tests to real-server evidence. Owner-only chooser labels distinguish equal titles with usernames, while numeric selections and metadata-only MCP outputs retain their exclusion checks.

These implementation/local results are **not deployment evidence for the new revision**. Record a fresh site/companion/receiver artifact identity and deployed journey after publication. Physical phone, actual Grok installation, Bitwarden Cloud and public third-party authentication remain separate unqualified checks. Product docs intentionally avoid freezing runner counts or durations.

### Optional stable-mounted receiver development session

`bun run dev:receiver` keeps one owned Docker Chrome session and a stable mounted build under `.output/receiver-dev/extension` while receiver/common source changes rebuild and reload it. Enter requests another rebuild; `q`, `stop`, EOF or a signal ends the session. Reload preserves the running browser/target for the hot loop, but obtains a new worker identity and requires a fresh six-digit code ceremony to enroll it again. Shutdown removes the owned browser/container and temporary Chrome profile; it retains the compiled extension directory only. It does not start a vault, supply an owner approval or qualify a completed fill. Use disposable fixtures, not a personal Chrome profile or real vault, while inspecting this development surface.

The supervisor contract can be tested independently with `bun test scripts/test/dev-hosted-extension.test.ts`; its real browser/Docker reload check is `GBB_DOCKER_DEV_SESSION=1 bun test scripts/test/dev-hosted-extension.browser.integration.test.ts` with the required Docker image provisioned. The ordinary temporary qualification runners keep their existing cleanup behavior and do not become persistent sessions.

### Staging and physical-device acceptance sequence

1. Record the deployed source SHA, both page footer stamps, extension ZIP hash and resource receipt. A receipt proves byte identity, not trusted signing or browser policy approval. Use the actual staging install prompt and download link; test-managed unpacked loading is distinct from Chrome Web Store publication or Grok's installation UI.
2. Use a disposable vault account and a fixture page reachable from the agent browser. Record whether the vault, website backend and upstream relay are real or adapted. Qualify public websites separately with authorized accounts; do not infer them from local `login-lab` success.
3. Complete browser admission, local Bitwarden unlock and the single six-digit owner/Grok confirmation. Within 120 seconds of acceptance, deliver the one-use invitation to our extension and observe automatic receipt/key acknowledgement. Verify retry keeps its original deadline; expired, consumed and replacement enrollment requires a fresh code, with no second human fingerprint action.
4. Exercise one matching login, multiple local matches (including equal-title owner-only username labels), each requested field mode, explicit Deny and an active legacy decision allowance. Check a matching second Default/Base URI, URI-free refusal, Host ports, Never, unsupported full-URL modes and missing selected-item TOTP without combining entries. Every actual fill must still require local Allow fill. Inspect only bounded MCP results for credential absence; keep any fixture-side secret comparison private and return boolean/fixed outcomes.
5. Re-discover and commit actual field handles after readiness. Repeat with a replaced input, changed form/action, expired selection, unsupported frame, duplicate operation and lost receipt. Verify refusal or input uncertainty without automatic replay.
6. Lock, background/close, refresh and disconnect the owner page before matching completes and before encryption completes. Verify stale authority cannot send a delivery. Reopen using the original code/deadlines where still valid; public fingerprint continuity must not restore keys or local consent.
7. On a real phone or installed Home Screen app, explicitly enable notifications, send a pending hosted request, observe actual OS receipt, tap it and verify focus on the correct current row. A synthetic push event, desktop viewport or provider HTTP acceptance alone does not establish phone receipt/opening. Record cookie/admission and browser-versus-installed-app recovery separately.
8. Record each pass, refusal, blocked step and unexecuted case with its environment/revision. Successful input, form submission and authenticated website state are separate observations. Keep screenshots/transcripts free of credentials, private session URLs and pairing material; retain bounded sanitized failure phases rather than raw provider or browser diagnostics.

The terminal owner history remains bounded and may contain only validated fixed outcomes and role metadata. Keep `input_unknown` distinct from a before-input refusal: the browser may already have acted, so a lost receipt never licenses automatic replay. Retaining a terminal status does not retain local item choice, signing keys or vault material.

### Hosted allowance and account regression slices

- Strict metadata: `bun test packages/common/test/hosted-accounts.test.ts`.
- Source and server boundaries: `bun test packages/mcp-plugin/test/hosted-owner.test.ts packages/mcp-plugin/test/hosted-delivery.test.ts packages/mcp-plugin/test/hosted-tools.test.ts`.
- Versioned distribution: `bun test sites/gbb/package-receiver.integration.test.ts packages/browser-receiver/test/hosted-artifact.test.ts`.
- The local hosted test reads only the training table in the disposable Wrangler database. It checks private confirmation, decline, replaced fields and duplicate contributions. Deployed smoke runs never opt in. [SQLite tests](../../packages/mcp-plugin/test/field-learning.integration.test.ts) exercise retention, including a restart with no active sessions.
- [Journey 25](../analysis/public-release-journeys.md#what-recovery-covers) runs within `bun run test:docker-hosted`. The simulated agent recovers an unknown Member ID through two distinct owner decisions on the access page. Check for no input on decline or replacement, consumption before submission and a protected invoice response changing from 401 to 200 only after the agent submits.
- Composed real Docker Chrome/Vaultwarden: `bun run test:docker-hosted` verifies two eligible accounts, selected-item TOTP, manual and one-hour automatic consent, read-only activity, independent form acceptance and Stop restoring a prompt. The simulated Grok Bot client checks that a denied request cannot fill even with a late selection, then uses separate approvals and fresh handles across username and password pages. Distinct POST counters verify both steps. A local application redirects to a separate identity provider and receives the browser back via GET. Both origin changes fence the previous domain. No OAuth or OpenID Connect token exchange is exercised. Set `GBB_HOSTED_SERVICE_URL=https://gbb.salir.one` and `GBB_VERIFY_SHA` for exact deployed-source verification. Fixture results do not prove physical phone push presentation or actual Grok update behavior.

- With no deployed override, the local client leaves a passkey offer untouched, verifies owner lease suspension and recovery when Chrome freezes and resumes the owner page, and tests a second-factor picker and an eight-box authenticator challenge. It also drops a successful receiver acknowledgement after real input, clears the destination and checks that retries cannot insert again. Exercise component failures separately with `bun test packages/browser-receiver/test/segmented.browser.test.ts`. The [unpacked extension update](../../packages/browser-receiver/test/hosted-update.browser.test.ts) tests two local builds and re-enrollment with a simulated owner grant.
- CI also runs the local hosted journey with a real [Keycloak provider and application](../../packages/login-lab/README.md) using `bun scripts/ci/provision-keycloak.ts` and `bun run test:docker-oidc`. This checks ambiguous automatic selection, disconnect during approval and a separate authenticator challenge. Require an initial application rejection, a successful code exchange and an independent authenticated request. A deployed URL, skipped OIDC test or result for the wrong provider version fails this command. Repeat on the previous stable release with `bun scripts/ci/provision-keycloak.ts --previous` and `bun run test:docker-oidc-previous`.

### Identity provider compatibility

The recurring E2E job checks two pinned [Dex versions](../../scripts/docker-dex.ts) with `bun scripts/docker-dex.ts --provision` followed by `bun run test:docker-dex`. It loads digest-verified [Okta and Auth0 widgets](../../scripts/widget-smoke.ts) on loopback with `bun run smoke:widgets`. Keep widget detection, Dex input and Keycloak session verification separate when reporting outcomes.

Run `bun test packages/browser-receiver/test/technology.browser.test.ts packages/browser-receiver/test/passkey-request.browser.test.ts packages/browser-receiver/test/transform.browser.test.ts` for [versioned controls](../analysis/auth-technology-fixtures.md) and a real local WebAuthn request refused by a test-only proxy. Run `bun run smoke:identity` for a discovery-only survey of public entry pages in the pinned Docker Chrome image. This optional network check never runs in normal CI. The [journey review](../analysis/public-release-journeys.md) describes how to interpret it.

### Native Web Push transport options

`packages/mcp-plugin/test/push.outcome.test.ts` runs the actual encrypted sender under the local Workers runtime with the deployment compatibility settings. An owned loopback provider adapts only the network destination; native request-option parsing, success/rejection/expiry statuses and a redirect destination trap remain real. It rejects every redirect without forwarding the signed request. This closes the mock-only request-options gap; public-provider acceptance and device presentation still require their separate staging checks.
