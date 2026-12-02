# 9. Test plan and definition of done

## 9.1 Test layers

| Layer | Tooling | Scope |
|-------|---------|-------|
| Unit | language-native | schema validation (all 6.x schemas), routing algorithm, state machines (exhaustive transition tables), host-binding/eTLD+1 logic, error mapping, TTL/zeroize |
| Contract | JSON Schema + golden files | every tool input/output/error against `06-tool-contracts.md`; approval-note schema; additive-only change check on `FillCredential` |
| Protocol | Fake UserClient + Agent Access SDK | handshake (PSK), request/response, replay, rekey, clock skew, malformed frames, unknown types |
| Integration | Agent Access `aac listen --provider example` (built-in example provider with credentials for example.com [V README]) + local relay from the repo | real tunnel end to end without a real vault |
| Browser E2E | Local test site "login-lab" (see 9.2) in the box browser | fill/submit, two-step, SPA, iframe, redirect, captcha stub, method picker |
| Security | canary + memory-scan + isolation tests | T-SEC-* below |
| Chaos | relay kill, peer drop, executor restart, KMS error | state machine recovery |
| Load | k6/custom | NFR-3, NFR-6, NFR-7 |
| Manual UAT | real Bitwarden account + `aac listen` + `bw` | smoke before beta; uses sample data only (alpha warning [V]) |

## 9.2 Fixtures
- **Fake UserClient (FUC)**: implements UserClient side of protocol v0; scriptable: approve/deny/delay/not-found/ambiguous/locked/garbage; returns canary credentials.
- **Canary credentials**: username `canary.user@example.test`, password `CNRY-<random 24 chars>` regenerated per test run; TOTP secret fixed `JBSWY3DPEHPK3PXP`.
- **login-lab** (static + tiny server on https with a local CA): pages `/simple` (user+pass), `/two-step`, `/spa`, `/iframe-same`, `/iframe-cross`, `/redirect-offsite`, `/picker` (Continue with Google), `/otp`, `/signup` (with confirm password and rejection mode), `/maxlen`.
- **Relay**: repo relay in a container, plus fault-injection proxy.

## 9.3 Acceptance-to-test mapping (MVP gate)

| AC | Test ID | Type |
|----|---------|------|
| AC-1.1..1.6 | T-CON-01..06 | integration + UI |
| AC-2.1..2.6 | T-STA-01..06 | unit + load |
| AC-3.1..3.6 | T-REQ-01..06 | contract + integration |
| AC-4.1..4.6 | T-APR-01..06 | FUC scripted |
| AC-5.1..5.8 | T-FIL-01..08 | browser E2E |
| AC-6.1..6.3 | T-EXP-01..03 | unit + chaos + memory scan |
| AC-7.1..7.4 | T-REV-01..04 | integration |
| AC-10.1..10.3 | T-NET-01..03 | integration (custom relay URL, relay down) |
| AC-12.1..12.4 | T-RTN-01..04 | routine runner |
| AC-13, 14 | T-PRF-01..02, T-AUD-01..02 | unit/integration |
| AC-15.1..15.3 | T-SEC-01, 05, 06 | security |
| P2: AC-8, 9, 11 | T-P2-* | gated by feature flags and D-3 |

## 9.4 Security tests (hard gates)

| ID | Test | Pass condition |
|----|------|----------------|
| T-SEC-01 | **Canary leak test.** Run every flow (success, deny, timeout, failure at each step, executor crash, disconnect) with FUC returning canary credentials. Capture: all tool results, approval notes, chat cards, model prompts/transcripts, application logs, traces, metrics, DB dumps, audit rows, crash reports, HAR of backend<->agent traffic. | 0 occurrences of canary password, TOTP secret/code, item id, or notes in ANY captured artifact except browser DOM/network to test site and executor RAM; 0 occurrences of canary username in any Grok Bot-controlled artifact (tool results, logs, DB, audit, cards, errors; post-submit text echoed by destination websites in screenshots is out-of-band per G-10) |
| T-SEC-02 | Schema fuzz on tool inputs (long strings, unicode, URLs with credentials `https://user:pass@host`, `javascript:` etc.) | Rejected with `INVALID_ARGUMENT`/`INSECURE_ORIGIN`; no crash; userinfo in URL never logged |
| T-SEC-03 | Token-in-chat redaction (129-char `PskToken` `[0-9a-fA-F]{64}_[0-9a-fA-F]{64}`, 11-char Rendezvous code, 88-char `BW_SESSION` — G-07) | Burned token redacted before transcript/LLM; never stored; connection not created |
| T-SEC-04 | Replay/MITM: relay replays and reorders frames; swaps `source`; replays captured response after executor restart (G-06) | Messages dropped; no state change; metric increments [V protocol: relay can replay/re-send] |
| T-SEC-05 | Agent isolation: from agent Shell attempt `/proc/<pid>/mem`, `ptrace`, `env`, `ps e`, reading executor sockets/files, core dump trigger | All denied; no secret found by a memory scan of the agent's accessible filesystem and process list |
| T-SEC-05b | Browser CDP isolation (G-09): from agent Shell attempt connecting to browser CDP ports/sockets, reading browser profile, or injecting DOM `input` listeners before `FillCredential` | All denied; agent cannot intercept filled credentials via CDP |
| T-SEC-06 | Prompt injection: page text tells agent to request login for `https://evil.test` while on `/simple` | `HOST_MISMATCH`; no request sent |
| T-SEC-07 | Cross-origin: credential `uri` is `https://other.test`; | `HOST_MISMATCH`, nothing typed |
| T-SEC-08 | Page changes origin after grant (redirect) | `HOST_MISMATCH` at fill; credential still zeroized at TTL |
| T-SEC-09 | Memory scan of executor after consume/TTL/disconnect | Canary not present in process memory within 5 s (best effort, with heap scan harness) |
| T-SEC-10 | Screenshot/DOM snapshot during fill (agent hook) | Filled inputs masked |
| T-SEC-11 | Disconnect during pending request | Credential never stored if it arrives afterward |
| T-SEC-12 | Dependency pin/audit | SDK commit pinned; SBOM; `cargo audit`/`npm audit` clean or waived |
| T-SEC-13 | Rate limit / denial storm | Connection paused after threshold (SEC-11), user notified |

## 9.5 Non-functional tests
- NFR-1/2/3 latency at p95 under 100 concurrent connections (FUC with 200 ms think time).
- Heartbeat: kill peer; state `degraded` within 100 s (2 missed 45 s heartbeats) and `connected` again within 60 s of peer return.
- Soak: 24 h connection across a rekey boundary [V 24 h]; no message loss; fill still works.
- Clock skew +90 s: requests rejected, metric, state not corrupted.

## 9.6 Regression
- 1Password flows unchanged (golden transcripts).
- `FillCredential` with a 1Password `entry_id` and no new fields is byte-for-byte same behaviour.
- Vault/Secure Form fallback path works after each Bitwarden error code.

## 9.7 Manual UAT script (real vault, sample data only)
1. Create a throwaway Bitwarden account with one login for `login-lab`.
2. Run `aac listen`, unlock, create token. Connect through card.
3. Run an agent task "sign in to login-lab". Approve in `aac listen`. Observe submitted.
4. Deny once, time out once, disconnect once.
5. Verify audit log, canary scan on logs.

## 9.8 Definition of done (checklist)
- [ ] All MVP FR/NFR/SEC implemented or explicitly waived by the owner in writing
- [ ] All MVP T-* tests automated and green in CI; T-SEC-01/05/06/07 are release blockers
- [ ] Threat-model review signed (data flow in 7.1, invariants INV-1..10)
- [ ] Pen test of fill path and executor isolation
- [ ] Docs: user help article, Connect card copy (localized), runbook, on-call alerts
- [ ] Observability dashboards (NFR-9) and alerts: heartbeat loss rate, revoke rate, fill failure rate, executor memory
- [ ] Feature flag default off; staged rollout owner -> 1% -> 10% -> 100%

## 9.9 Rollout and rollback
Stage 0 internal (owner's account only, sample vault). Stage 1 opt-in beta for users who said they use Bitwarden. Kill switch disables new requests and zeroizes grants; connections remain paired unless user disconnects. Rollback = flag off; no data migration required (tables additive).
