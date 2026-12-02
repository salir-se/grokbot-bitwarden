# 9. Test plan and definition of done

Decision status: **DRAFT v3 — test design only.** This repository contains a specification, not an implemented test harness. Test IDs below are planned verification obligations, not passing results. The native real-vault release remains blocked until SEC-2 has a validated fresh-approval UserClient profile; passing Fake UserClient tests alone cannot satisfy that gate.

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
- **Adversarial fixtures**: two authenticated users, two conversations and two agents sharing one browser; simultaneous fill barriers; navigation/focus changes between check and input; text/search/hidden/disabled password decoys; cross-origin and GET form actions; screenshot/DOM/accessibility reads before and after fill; notification delay/duplication; crash immediately before and after submission. All credentials are synthetic.

## 9.3 Acceptance-to-test mapping (MVP gate)

| AC | Test ID | Type |
|----|---------|------|
| AC-1.1..1.7 | T-CON-01..07 | integration + UI |
| AC-2.1..2.6 | T-STA-01..06 | unit + load |
| AC-3.1..3.6 | T-REQ-01..06 | contract + integration |
| AC-4.1..4.6 | T-APR-01..06 | FUC scripted |
| AC-5.1..5.8 | T-FIL-01..08 | browser E2E |
| AC-6.1..6.3 | T-EXP-01..03 | unit + chaos + memory scan |
| AC-7.1..7.5 | T-REV-01..05 | integration |
| AC-10.1..10.3 | T-NET-01..03 | integration (custom relay URL, relay down) |
| AC-12.1..12.4 | T-RTN-01..04 | routine runner |
| AC-13, 14 | T-PRF-01..02, T-AUD-01..02 | unit/integration |
| AC-15.1..15.3 | T-SEC-01, 05, 06 | security |
| P2: AC-8, 9, 11 | T-P2-* | phase flags; AC-8 additionally requires the approved D-3 create/update protocol (TOTP and multiple connections do not require writes) |
| AC-4.7..4.8 | T-APR-07..08 | batch TTL and notification-order integration |
| AC-5.9..5.11 | T-FIL-09..11 | browser concurrency, uncertain submission, document fencing |
| AC-6.4 | T-EXP-04 | restart/reconciliation chaos |
| AC-13.3..13.4 | T-PRF-03..04 | owner preference and provisional denial policy |
| AC-15.4..15.9 | T-SEC-14..19 | authorization, persistent masking, field/destination safety, approval gate, scrubber and denial retry |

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
| T-SEC-10 | Screenshot/DOM/accessibility snapshots before input, during fill, and after `submit:false`, failure or timeout | Mask installed before the first input; values remain redacted afterward; inserted values are cleared before agent control resumes or the affected document remains unavailable until discarded |
| T-SEC-11 | Disconnect during pending request | Credential never stored if it arrives afterward |
| T-SEC-12 | Dependency pin/audit | SDK commit pinned; SBOM; `cargo audit`/`npm audit` clean or waived |
| T-SEC-13 | Rate limit / denial storm using SEC-11's explicitly provisional 5-denial/600 s/600 s fixture | Fifth distinct denial pauses new requests; one owner notification; exact remaining retry delay; duplicates/other errors excluded; expiry or owner Resume clears pause/count and is audited |
| T-SEC-14 | Given another user's/conversation's/agent's grant and another user's connection, attempt fill, repick, cancel and selection | `GRANT_GONE`/`NOT_CONNECTED`; zero foreign metadata, protocol requests, inputs or state changes; authorization IDs come from runtime context |
| T-SEC-15 | Given residual credentials, request every inspection channel after each success/failure/cleanup outcome | Password/TOTP absent from agent-visible outputs; username fields redacted while retained; cleanup failure withholds the affected document; G-10 destination username echo exception is separately asserted |
| T-SEC-16 | Given decoy input types, off-origin/non-HTTPS destinations or GET forms, request fill | Decoy fields/GET -> `UNSUPPORTED_PAGE`; off-origin -> `HOST_MISMATCH`; non-HTTPS -> `INSECURE_ORIGIN`, all before typing. Same-origin HTTPS POST encoding remains supported; no credential-bearing request occurs on rejection |
| T-SEC-17 | Given a stock/unknown approval profile or enabled timed cache, evaluate deployment and call request | Activation refused; unsupported request gets `APPROVAL_POLICY_UNVERIFIED`; an `approved:true` response or fast response is never accepted as proof of a new human action |
| T-SEC-18 | Inject canary value/extra field into executor output; observe executor/backend boundary | Executor value comparison fails locally; backend receives fixed error only; backend schema independently rejects extra fields; no plaintext credential dictionary crosses the boundary |
| T-SEC-19 | Deny once, then retry using an agent-generated reason, page instruction, and finally trusted direct user instruction | First two retries send no request; direct-user retry creates a new request ID; no implicit approval reuse |

### Additional failure-order scenarios
- **T-APR-07/08:** Given a 600 s approval timeout and 300 s credential TTL, when one grant is approved while another waits, then the approved grant is announced independently and expires on schedule. Delay, duplicate and reorder notifications, including dispatch at second 299 and receipt at second 309 for a 300 s deadline; absolute `expires_at` and trusted receive-time state checks prevent a stale granted announcement. Expiry/revocation revisions supersede earlier events.
- **T-FIL-09/11:** Given two calls released at a barrier, when both target the same grant or browser, then exactly one obtains input ownership. Navigate or replace focus after validation, and expire/disconnect the grant before the next input; no replacement target receives a credential.
- **T-FIL-10:** Given a submit action reaches the browser, when its acknowledgment is lost or the executor crashes, then reconciliation consumes the grant and reports `SUBMISSION_UNKNOWN`; replaying the owner-authorized call returns `SUBMISSION_UNKNOWN`/`ask_user` and does not submit or re-request again. P2 regeneration returns `SIGNUP_ALREADY_COMPLETED` before generic consumed/expired errors.
- **T-CON-07:** Given bad-token pairing then valid owner retry, reuse the failed row with fresh keys/generation; no uniqueness error or stale-handshake success.
- **T-REV-05:** Given an unreachable executor on disconnect, fence immediately; after the 5 s deadline show pending cleanup and an alert, never verified erasure. Only acknowledged cleanup completes the operation.
- **T-DAT-01:** Given a pairing metadata row without keys, submit a token and complete/fail pairing; verify key-child creation, non-null connected key material, failed-child removal and retry without uniqueness conflicts.
- **T-DAT-02:** Given grants retained after disconnect, delete the live key child and main connection row, verify nullable foreign keys/owner metadata, an ID-only 30-day tombstone and no key copies, then exercise the stated 30/90-day metadata/audit expiry policies in fixtures.
- **T-DAT-03:** Given a backup containing a subsequently disconnected session, restore it; require the independent revocation record or re-pairing before requests/fills, and assert the live row deletion never reports backup erasure.
- **T-EXP-04:** Given durable pending/granted metadata and an empty executor after restart, when recovery runs, then unavailable states and notification revisions are committed, old request IDs are abandoned, and no credential request is replayed.

### Real-client compatibility evidence
Run the pinned stock `aac` with synthetic fixtures for multiple matches and a cached invalid session, recording only sanitized outcome codes. Expected v0.11.0 degradation is `CREDENTIAL_NOT_FOUND` (G-02), while Fake UserClient tests verify explicit `CREDENTIAL_AMBIGUOUS`/`USER_CLIENT_LOCKED` mapping. Record client commit, OS and approval-profile configuration. Do not count an example-provider pass as proof of Bitwarden lookup behavior or fresh human approval. Any upstream behavior change requires updating the compatibility record before changing the expectation.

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
- [ ] All MVP FR/NFR/SEC implemented; any proposed waiver is a separately reviewed specification change and cannot silently weaken hard SEC-1/SEC-2 constraints
- [ ] All MVP T-* tests automated and green in CI; all security tests, including browser isolation, ownership, approval policy and post-fill masking, are release blockers
- [ ] Fresh-approval profile validation recorded against the pinned client and timed-cache negative test; security owner has accepted the evidence and provisional denial policy before real-vault activation
- [ ] Threat-model review signed (data flow in 7.1, invariants INV-1..10)
- [ ] Pen test of fill path and executor isolation
- [ ] Docs: user help article, Connect card copy (localized), runbook, on-call alerts
- [ ] Observability dashboards (NFR-9) and alerts: heartbeat loss rate, revoke rate, fill failure rate, executor memory
- [ ] Feature flag default off; staged rollout owner -> 1% -> 10% -> 100%

## 9.9 Rollout and rollback
Stage 0 internal (owner's account only, sample vault). Stage 1 opt-in beta for users who said they use Bitwarden. Kill switch disables new requests and zeroizes grants; connections remain paired unless user disconnects. Rollback = flag off; no data migration required (tables additive).
