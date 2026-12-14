# 9. Test plan and definition of done

Decision status: **DRAFT v4 — verification specification.** The repository contains foundation tests and the bounded local sealed qualification described in section 9.11 and [the extension profile](13-extension-autofill-profile.md#137-functional-local-sealed-profile). Target test IDs remain verification obligations rather than an assertion that every scenario passed. The native real-vault release remains blocked until SEC-2 has a validated fresh-approval UserClient profile; passing Fake UserClient tests alone cannot satisfy that gate. Current execution evidence is recorded separately in the handoff and PR; local sample success cannot close production gates.

## 9.1 Test layers

The test layers, their tooling and their scope are policy and live in one place: the [testing strategy's test pyramid](../architecture/testing-strategy.md#test-pyramid). This chapter maps acceptance criteria, security gates and the definition of done onto those layers. Manual UAT against a real account, with sample data only, is §9.7.

## 9.2 Fixtures
- **Fake UserClient (FUC)**: implements UserClient side of protocol v0; scriptable: approve/deny/delay/not-found/ambiguous/locked/garbage; returns canary credentials.
- **Canary credentials**: username `canary.user@example.test`, password `CNRY-<random 24 chars>` regenerated per test run; TOTP secret fixed `JBSWY3DPEHPK3PXP`.
- **login-lab** (static + tiny server on https with a local CA): pages `/simple` (user+pass), `/two-step`, `/spa`, `/iframe-same`, `/iframe-cross`, `/redirect-offsite`, `/picker` (Continue with Google), `/otp`, `/signup` (with confirm password and rejection mode), `/maxlen`.
- **Relay**: local Wrangler/workerd relay entrypoints plus a fault-injection proxy; transport fixtures do not establish managed-browser hibernation or MV3 lifetime behavior.
- **Managed receiver**: reviewed synthetic-item MV3 fixture with controlled build/version/readiness, authenticated channel, owner/browser/session epoch, forced worker suspension/restart and bounded operation/cleanup receipts. A synthetic extension is a contract fixture, not evidence that the stock Bitwarden extension implements the profile.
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
| AC-18.1..18.12 | T-EXT-01..12 | extension capability, private channel, secret ownership, approval, epoch/receipt lifecycle and observation isolation |

## 9.4 Security tests (hard gates)

| ID | Test | Pass condition |
|----|------|----------------|
| T-SEC-01 | **Canary leak test.** Run every flow (success, deny, timeout, failure at each step, controller/receiver crash, disconnect) with FUC returning canary credentials. Capture: all tool results, approval notes, chat cards, model prompts/transcripts, application logs, traces, metrics, DB dumps, audit rows, crash reports, HAR of backend<->agent traffic. | 0 occurrences of canary password, TOTP secret/code, item id, or notes in ANY captured artifact except browser DOM/network to test site and receiver/browser fill memory; 0 occurrences of canary username in any Grok Bot-controlled artifact (tool results, logs, DB, audit, cards, errors; post-submit text echoed by destination websites in screenshots is out-of-band per G-10) |
| T-SEC-02 | Schema fuzz on tool inputs (long strings, unicode, URLs with credentials `https://user:pass@host`, `javascript:` etc.) | Rejected with `INVALID_ARGUMENT`/`INSECURE_ORIGIN`; no crash; userinfo in URL never logged |
| T-SEC-03 | Token-in-chat redaction (129-char `PskToken` `[0-9a-fA-F]{64}_[0-9a-fA-F]{64}`, 11-char Rendezvous code, 88-char `BW_SESSION` — G-07) | Burned token redacted before transcript/LLM; never stored; connection not created |
| T-SEC-04 | Replay/MITM: relay replays and reorders frames; swaps `source`; replays captured response after receiver/controller restart (G-06) | Messages dropped; no state change; metric increments [V protocol: relay can replay/re-send] |
| T-SEC-05 | Agent isolation: from agent Shell attempt `/proc/<pid>/mem`, `ptrace`, `env`, `ps e`, reading controller/receiver sockets, browser profile and files, core dump trigger | All denied; no secret found by a memory scan of the agent's accessible filesystem and process list |
| T-SEC-05b | Browser CDP isolation (G-09): from agent Shell attempt connecting to browser CDP ports/sockets, reading browser profile, or injecting DOM `input` listeners before `FillCredential` | All denied; agent cannot intercept filled credentials via CDP |
| T-SEC-06 | Prompt injection: page text tells agent to request login for `https://evil.test` while on `/simple` | `HOST_MISMATCH`; no request sent |
| T-SEC-07 | Cross-origin: credential `uri` is `https://other.test`; | `HOST_MISMATCH`, nothing typed |
| T-SEC-08 | Page changes origin after grant (redirect) | `HOST_MISMATCH` at fill; credential still zeroized at TTL |
| T-SEC-09 | Memory scan and owned-buffer inspection of receiver after consume/TTL/disconnect | Owned receiver buffers are wiped and canary is absent from sampled receiver memory within 5 s; report heap-scan limits explicitly, without claiming complete JavaScript heap erasure |
| T-SEC-10 | Screenshot/DOM/accessibility snapshots before input, during fill, and after `submit:false`, failure or timeout | Mask installed before the first input; values remain redacted afterward; inserted values are cleared before agent control resumes or the affected document remains unavailable until discarded |
| T-SEC-11 | Disconnect during pending request | Credential never stored if it arrives afterward |
| T-SEC-12 | Dependency pin/audit and receiver artifact identity | Protocol/dependencies pinned; receiver build/permissions/SBOM reviewed; `bun run audit` and license gates pass; installed artifact and controlled update/channel are validated separately |
| T-SEC-13 | Rate limit / denial storm using SEC-11's explicitly provisional 5-denial/600 s/600 s fixture | Fifth distinct denial pauses new requests; one owner notification; exact remaining retry delay; duplicates/other errors excluded; expiry or owner Resume clears pause/count and is audited |
| T-SEC-14 | Given another user's/conversation's/agent's grant and another user's connection, attempt fill, repick, cancel and selection | `GRANT_GONE`/`NOT_CONNECTED`; zero foreign metadata, protocol requests, inputs or state changes; authorization IDs come from runtime context |
| T-SEC-15 | Given residual credentials, request every inspection channel after each success/failure/cleanup outcome | Password/TOTP absent from agent-visible outputs; username fields redacted while retained; cleanup failure withholds the affected document; G-10 destination username echo exception is separately asserted |
| T-SEC-16 | Given decoy input types, off-origin/non-HTTPS destinations or GET forms, request fill | Decoy fields/GET -> `UNSUPPORTED_PAGE`; off-origin -> `HOST_MISMATCH`; non-HTTPS -> `INSECURE_ORIGIN`, all before typing. Same-origin HTTPS POST encoding remains supported; no credential-bearing request occurs on rejection |
| T-SEC-17 | Given a stock/unknown approval profile or enabled timed cache, evaluate deployment and call request | Activation refused; unsupported request gets `APPROVAL_POLICY_UNVERIFIED`; an `approved:true` response or fast response is never accepted as proof of a new human action |
| T-SEC-18 | Inject canary value/extra field into receiver output; observe receiver/controller/backend boundary | Receiver value comparison fails locally; controller/backend receive fixed error only; schema checks independently reject extra fields; no plaintext credential dictionary crosses the boundary |
| T-SEC-19 | Deny once, then retry using an agent-generated reason, page instruction, and finally trusted direct user instruction | First two retries send no request; direct-user retry creates a new request ID; no implicit approval reuse |

### Additional failure-order scenarios
- **T-APR-07/08:** Given a 600 s approval timeout and 300 s credential TTL, when one grant is approved while another waits, then the approved grant is announced independently and expires on schedule. Delay, duplicate and reorder notifications, including dispatch at second 299 and receipt at second 309 for a 300 s deadline; absolute `expires_at` and trusted receive-time state checks prevent a stale granted announcement. Expiry/revocation revisions supersede earlier events.
- **T-FIL-09/11:** Given two calls released at a barrier, when both target the same grant or browser, then exactly one obtains input ownership. Navigate or replace focus after validation, and expire/disconnect the grant before the next input; no replacement target receives a credential.
- **T-FIL-10:** Given a submit action reaches the browser, when its acknowledgment is lost or the controller/receiver crashes, then reconciliation consumes the grant and reports `SUBMISSION_UNKNOWN`; replaying the owner-authorized call returns `SUBMISSION_UNKNOWN`/`ask_user` and does not submit or re-request again. P2 regeneration returns `SIGNUP_ALREADY_COMPLETED` before generic consumed/expired errors.
- **T-CON-07:** Given bad-token pairing then valid owner retry, reuse the failed row with fresh keys/generation; no uniqueness error or stale-handshake success.
- **T-REV-05:** Given an unreachable receiver/controller on disconnect, fence immediately; after the 5 s deadline show pending cleanup and an alert, never verified erasure. Only acknowledged cleanup completes the operation.
- **T-DAT-01:** Given a pairing metadata row without keys, submit a token and complete/fail pairing; verify key-child creation, non-null connected key material, failed-child removal and retry without uniqueness conflicts.
- **T-DAT-02:** Given grants retained after disconnect, delete the live key child and main connection row, verify nullable foreign keys/owner metadata, an ID-only 30-day tombstone and no key copies, then exercise the stated 30/90-day metadata/audit expiry policies in fixtures.
- **T-DAT-03:** Given a backup containing a subsequently disconnected session, restore it; require the independent revocation record or re-pairing before requests/fills, and assert the live row deletion never reports backup erasure.
- **T-EXP-04:** Given durable pending/granted metadata and an empty receiver/new epoch after receiver or controller restart, when recovery runs, then unavailable states and notification revisions are committed, unresolved submission intent becomes `SUBMISSION_UNKNOWN`, old request IDs/epochs are abandoned, no credential payload is restored and no request is replayed.

### Extension profile scenarios (planned, not executed)

Each scenario uses synthetic credentials until the separate real-vault gates are satisfied. [Chapter 13](13-extension-autofill-profile.md#134-requirements-and-acceptance-mapping) supplies the detailed EXT-01..18 obligations.

| Test | Given / When / Then |
| --- | --- |
| T-EXT-01 | Given absent/wrong-build/incompatible/failed initialization, when a new credential request or live fill dispatch starts, then `FEATURE_UNAVAILABLE`, zero releases/input and no fallback typing/CLI/full-vault login. Durable uncertainty replay retains the earlier AC-5.12 result (AC-18.1). |
| T-EXT-02 | Given two agents with distinct conversation/browser contexts on one user's single connection, when concurrent requests/fills use separately authenticated isolated receiver subcontexts, then grants/approvals/receipts and tab/observation fences remain independent under one authoritative transport/key epoch without duplicated Noise state or implicit handoff. Forged/foreign/model-chosen subcontexts, substituted builds and old epochs fail closed. Prove actual managed-browser multiplexing/channel/bootstrap/install support; unavailable support returns `FEATURE_UNAVAILABLE` rather than silently serializing the MVP (AC-18.2). |
| T-EXT-03 | Given one approved canary item, when it crosses relay/receiver/fill, then receiver/browser memory is the only agent-side plaintext owner and every controller/backend/tool capture is metadata-only (AC-18.3). |
| T-EXT-04 | Given timed/standing/wrong-request/replayed approval, when authorizing release, then `APPROVAL_POLICY_UNVERIFIED`; a new routine or release cannot reuse prior approval (AC-18.4). |
| T-EXT-05 | Given duplicate/reordered/foreign/old-epoch decisions, when processing status/outbox messages, then only current correlated revisions apply and automatic polling stops after every final state (AC-18.5). |
| T-EXT-06 | Given concurrent screenshots, DOM/accessibility/events, CDP attachment and Shell/profile reads, when entering fill, then all model observations are excluded before input until verified cleanup; captured canaries remain absent (AC-18.6). |
| T-EXT-07 | Given a multi-step grant, when document/frame/focus/origin/form action/epoch or expiry changes before each input/submit, then no replacement target receives input. A privately chained clean acknowledged username step preserves the original deadline and requires no new release (AC-18.7). |
| T-EXT-08 | Given a unique operation, when crashing before/after dispatch or losing an acknowledgment and replaying its ID, then durable intent precedes effects, input/submit occurs at most once, and uncertain submission is consumed/`SUBMISSION_UNKNOWN` without retry. Repeat with the receiver missing, wrong-build or restarted: an authorized caller receives the durable uncertainty result before capability/epoch/expiry checks, no receiver operation or fallback starts, and a foreign caller receives only `GRANT_GONE` (AC-18.8, AC-5.12). |
| T-EXT-09 | Given submit false, SPA failure, residual/hidden fields, worker loss or missing cleanup acknowledgment, when ending fill, then inspection stays blocked until values are cleared; unavailable cleanup requires quarantine/discard (AC-18.9). |
| T-EXT-10 | Given two live isolated receiver subcontexts, when one expires/cancels/ends or loses its operation context/browser, then only its references/request IDs are fenced and the other retains its valid grant, transport ownership and observation isolation. Whole disconnect/revoke or authoritative transport/controller restart fences every subcontext before input. Include revoked backup restore/remote outage: plaintext is not restored, uncertainty follows AC-5.12 and erasure success is withheld until cleanup is verified (AC-18.10). |
| T-EXT-11 | Given a submission receipt followed by rejected credentials or same-URL SPA success, when reporting fill then independently checking site state, then `submitted` and authenticated-site evidence remain separate (AC-18.11). |
| T-EXT-12 | Given P2 opted-in discovery, when listing/selecting an item, then raw mappings remain receiver-only and existing ownership, opt-in, 10-item/30-query-hour/300-second limits and fresh approval are enforced (AC-18.12). |

### Real-client compatibility evidence
Run the pinned stock `aac` with synthetic fixtures for multiple matches and a cached invalid session, recording only sanitized outcome codes. Expected v0.11.0 degradation is `CREDENTIAL_NOT_FOUND` (G-02), while Fake UserClient tests verify explicit `CREDENTIAL_AMBIGUOUS`/`USER_CLIENT_LOCKED` mapping. Record client commit, OS and approval-profile configuration. Do not count an example-provider pass as proof of Bitwarden lookup behavior or fresh human approval. Any upstream behavior change requires updating the compatibility record before changing the expectation.

## 9.5 Non-functional tests
- NFR-1/2/3 latency at p95 under 100 concurrent connections (FUC with 200 ms think time); include receiver initialization, private-channel calls and cleanup receipts. Separately measure the unchanged 10k regional connection target with managed-browser concurrency, failures and cold starts; neither target is a measured result here.
- Heartbeat: kill peer; state `degraded` within 100 s (2 missed 45 s heartbeats) and `connected` again within 60 s of peer return.
- Soak: 24 h connection across a rekey boundary [V 24 h]; no message loss; fill still works.
- Clock skew +90 s: requests rejected, metric, state not corrupted.

## 9.6 Regression
- 1Password flows unchanged (golden transcripts).
- `FillCredential` with a 1Password `entry_id` and no new fields is byte-for-byte same behaviour.
- Vault/Secure Form fallback path works after each Bitwarden error code.

## 9.7 Manual UAT script (gated real vault, sample data only)
1. First validate managed-browser installation/coexistence, private channel/build identity, receiver bootstrap and fresh-approval profile. Until then use synthetic/example-provider compatibility fixtures only; stock `aac` does not close these gates.
2. After those gates are satisfied, create a throwaway Bitwarden account with one sample login for `login-lab`; use the reviewed UserClient profile and secure receiver pairing through the Connect card.
3. Request an agent task "sign in to login-lab", approve once in the UserClient, observe the opaque grant and receiver submission receipt, then independently verify site authentication.
4. Deny once, time out once, run a privately chained username/password login workflow under the original TTL, restart the receiver during a fill and disconnect during remote outage. Check no repeated submission or stale-epoch use.
5. Verify audit, controller/backend canary captures, receiver cleanup and quarantine behavior; record missing evidence as a gate, never as a pass.

## 9.8 Definition of done (checklist)
- [ ] All MVP FR/NFR/SEC implemented; any proposed waiver is a separately reviewed specification change and cannot silently weaken hard SEC-1/SEC-2 constraints
- [ ] All MVP T-* tests automated and green in CI; all security tests, including browser isolation, ownership, approval policy and post-fill masking, are release blockers
- [ ] Fresh-approval profile validation recorded against the pinned client and timed-cache negative test; security owner has accepted the evidence and provisional denial policy before real-vault activation
- [ ] Threat-model review signed (data flow in 7.1, invariants INV-1..10)
- [ ] Pen test of receiver fill, controller/channel identity and browser observation isolation
- [ ] Real hosted-browser receiver installation/coexistence, web-compatible codec, MV3 lifetime, epoch fencing and external key-bootstrap evidence recorded; current Bun/fixture tests alone do not satisfy these gates
- [ ] Docs: user help article, Connect card copy (localized), runbook, on-call alerts
- [ ] Observability dashboards (NFR-9) and alerts: heartbeat loss rate, revoke rate, fill failure rate, receiver/controller lifecycle and memory
- [ ] Feature flag default off; staged rollout owner -> 1% -> 10% -> 100%

## 9.9 Rollout and rollback
Stage 0 internal (owner's account only, sample vault). Stage 1 opt-in beta for users who said they use Bitwarden. Kill switch fences new requests/operations, invalidates receiver grants and discards or quarantines affected browser contexts; connections remain paired unless the user disconnects. Rollback = flag off with cleanup/revocation reconciliation; it never enables raw-CDP password typing or a full-vault extension fallback. Implementation PRs must supply any additive metadata/interface migration and recovery path before rollout.


## 9.10 PR-08a executable qualification

`packages/common/test/browser.test.ts` builds the browser subpath and checks independent pinned vectors with only Web globals. `packages/browser-receiver/test/receiver.test.ts` checks command/profile/context refusals, shared origin classification, bounded terminal receipts and ingress, duplicate/late IDs, expiry and receiver teardown. `browser.integration.test.ts` is a required local integration lane with an explicit 45 s budget: build/load the actual MV3 artifact, run the real local Worker/DO relay, exchange encrypted synthetic items, map numeric Chrome tab identity, terminate/start the actual worker and perform another encrypted request under a new epoch. Missing Chromium fails; it is not an implicit skip. These checks cover only the local evidence listed in 13.6, not all T-EXT obligations or real-vault approval/fill. A DevTools attachment may alter natural idle lifetime; forced stop/start is reported separately.

## 9.11 PR-08 local sealed native qualification

These are executable local qualification scenarios, not claims that production gates or every planned test have passed. Exact final command/count evidence belongs in the PR and handoff.

| ID | Concrete scenario and implementation |
| --- | --- |
| T-NATIVE-01 | Given random authority material and receiver-only nonexportable recipient, when sealing/opening with altered recipient/AAD/root/lease scope, then only the enrolled receiver opens it and browser execution requires no Bun/Node globals (`bootstrap.test.ts`, `live-lease.test.ts`, actual `hpke.browser.integration.test.ts`). |
| T-NATIVE-02 | Given one independent ledger, when checkpointing, losing acknowledgment, replaying/conflicting sequence, corrupting state or rotating enrollment, then exact retries recover the acknowledgment, PSK/cached capsule retire atomically, revoked/expired issuance stays unavailable and corrupt cleanup evidence cannot prevent defensive revoke (`key-authority/test`, `sealed-receiver.test.ts`, `controller.integration.test.ts`). |
| T-NATIVE-03 | Given one user/connection and two contexts, when approving/denying/cancelling/expiring work, then state remains owner-bound and final polling stops. Inject a failure affecting only remote cancel, then send a late encrypted approval: the local context/grants are already fenced, cleanup uncertainty is explicit and lease renewal stops for the faulted connection; confirmed cancellation leaves other contexts intact and possible submit intent remains consumed uncertainty. Repeat denial, direct management one-use retry, fifth-denial pause, non-denial errors and elapsed/owner resume; assert audit/outbox CAS behavior in actual SQLite and D1 shared contracts. |
| T-NATIVE-04 | Given an old request and its held encrypted response, when closing the receiver and independently recovering the same Noise state under a fresh epoch, then repeated host intent derives a different wire ID and the old ciphertext cannot grant it; only its own new response plus checkpoint acknowledgment grants (`controller.integration.test.ts`, real native journey). Repeat entry/intent reuse after terminal receipt eviction. |
| T-NATIVE-05 | Given a restored application database or unavailable independent authority, when activating a pointer or using live grants, then independent checks refuse it. Forge approval/expiry/request IDs/origin in actual SQLite, including a write during a receiver capability read: no row can create or extend the independently tracked approval. Hold a ready receipt across the original deadline: projection becomes expired, while any durable possible-submit intent remains consumed uncertainty. Given remote cleanup failure, when disconnecting, then local revocation commits first, uncertainty survives and no verified erasure is reported (SQLite/D1 contracts and controller outage test). Repeat controller replacement with an empty in-memory request map: durable terminal notifications still arrive; orphaned granted rows become revoked, uncertain submit intent stays consumed/`SUBMISSION_UNKNOWN`/`ask_user`, and another pending context’s failed live poll cannot strand that metadata. |
| T-NATIVE-06 | Given actual compiled authority/controller/Browser Host binaries run from empty scratch with empty PATH, when exercising real Chromium plus local Worker/DO request→approve/deny→status/events→cancel→controller crash→lease expiry→new enrollment/recovery→disconnect, then ordinary IPC/logs/application SQLite contain no sample username/password/notes/raw item ID/PSK (`native-journey.integration.test.ts`). The real wait tests live-lease expiry; deterministic tests cover 180 s approval and 300 s grant expiry without claiming a five-minute live run. |
| T-NATIVE-07 | Given malformed/extra/oversized commands, bad access token/process instance, wrong owner/epoch, substituted artifact or broadened manifest, when invoking the private broker/controller, then no arbitrary evaluation, root replacement, enrollment or release occurs. Hold authority/receiver/metadata replies across shutdown: no bootstrap, renewed permit, new interval or live projection may appear after the fence; overlapping shutdown calls share completion and reject new commands. Missing authenticated peer credentials remain an explicit production gate (Browser Host actual outcome/contract tests and private IPC tests). |
| T-NATIVE-08 | Given production settings or a form-input command on the original non-fill PR-08 artifact, when invoking that local stack, then activation is refused and fill is unavailable. Published-fixture profile cannot accept real caller keys, and sealed profile cannot fall back to it. PR-09 fill qualification is separate. Actual AAC RemoteClient compatibility remains distinct from a real UserClient/fresh-approval/vault or Grok Bot qualification. |

The strict sample wire peer validates the pinned required request fields and PSK selector, rather than accepting a reduced fixture-only payload. UUIDv8 interoperability is supported by pinned-source string decoding/correlation review and real encrypted local exchanges; no claim is made that the stock AAC CLI originated that ID. Keep required Chromium provisioning and process/scratch cleanup active. Compiled child outcomes provide real behavior evidence but are not falsely attributed to in-process source coverage.

## 9.12 PR-09 local fill qualification

These are executable acceptance obligations. Component/unit outcomes and the final compiled-process outcome must be recorded separately; required browser tests cannot be silently skipped.

| Test | Given / When / Then |
| --- | --- |
| T-FILL-01 | Given canonical public input, when mode/submit are omitted, then login/true apply and only the exact existing output appears; missing site/draft flags/unknown modes are rejected and P2 modes stay unavailable. |
| T-FILL-02 | Given prepared private metadata, when owner/context, wire ID, stage/fields, target, original expiry, signature or digest changes, then authority/receiver checks refuse it before input. Repeat the real 128-character context boundary. |
| T-FILL-03 | Given two fills or a fill with pending generic work, when they contend for the same actual target, then one owns it, prior work is quiesced and no observation/input crosses exclusion. Independent targets remain usable. |
| T-FILL-04 | Given fresh local Chrome targets, when management fences them before navigation, then exact identity/policy readback succeed; reused profiles, existing/unfenced targets and ordinary fence/target commands are refused. Mutate each packaged resource/manifest privilege and verify full-artifact refusal. A page prompt requesting an attacker origin must fail `HOST_MISMATCH` at the request boundary with zero peer credential requests, before approval—not merely fail later during fill. Delay actual top/child content listeners after page completion: the component driver must await each eligible document’s fixed identity before selection, under its unchanged deadline; page-complete alone cannot stand in for listener readiness. Qualify actual same-origin child and open/nested Shadow DOM forms, including frame/shadow combinations; hidden/offscreen/covered/ambiguous/focus-redirection/transformed frames and unsafe/closed roots produce no input. |
| T-FILL-05 | Given genuine HTTPS native, AJAX and delayed SPA forms, when receiver-only input is submitted, then actual matching POST counters and correlated metadata acknowledge the action; FormData-only/failed/ambiguous observation is not success. |
| T-FILL-06 | Given a username form that navigates to password entry, when both phases complete, then the same released item, target, exact predecessor and original TTL are retained without another request. Generic controls remain withheld between stages. |
| T-FILL-07 | Given submit:false, partial failure, abort, expired lease or original grant expiry, when cleanup runs, then no later effect occurs and owned DOM values/attributes are cleared or destruction confirmed; uncertainty remains quarantined. |
| T-FILL-08 | Given duplicate operations, lost execute/cleanup receipts or worker loss, when retries/recovery occur, then input count does not grow, possible submission returns SUBMISSION_UNKNOWN and no payload is restored. |
| T-FILL-09 | Given an actual serialized appDB snapshot before fill, when receipts are lost and only that snapshot is restored, then the untouched independent ledger still fences status/fill as terminal uncertainty; no new bridge/peer effect occurs. |
| T-FILL-10 | Given reflected input in text/title/console, when input may occur, then host/model raw DOM/AX/screenshot/Runtime responses remain withheld; final target discard is verified and no heap-erasure inference is made. Hold actual removal after an early close acknowledgment: release stays pending/withheld, then succeeds only after verified absence within its provisional one-second window. Persistent presence or lookup failure remains quarantined under the existing outer deadline. |
| T-FILL-11 | Given new workers/shared workers/service workers/popups and hostile form/AJAX mutations, when first script executes under preinstalled rules/CSP, then real forbidden-request counters remain zero. Missing policy/readback blocks input. |
| T-FILL-12 | Given compiled authority/controller/Browser Host binaries without source/system Bun, actual Chromium, Worker/DO and HTTPS, when native/AJAX/multi-step/cancel/recovery cases execute, then ordinary IPC/logs/application files exclude sample username/password/notes/raw item IDs/PSK and all owned processes/profiles/TLS scratch are cleaned. |

Locations: common strict-fill tests, both real repository adapter contracts, authority fill-witness tests, receiver DOM unit/Chromium outcomes and controller/Broker/native-fill integration tests. Deterministic expiry tests do not claim a five-minute live run. Hosted Grok Bot, real-vault fresh approval, general non-HTTP browser containment and normal post-login observation continuity remain unqualified.

## 9.13 PR-10 local managed discovery qualification

| Test | Given / When / Then |
| --- | --- |
| T-DISC-01 | Given strict public and private codecs, when unknown fields, getters, invalid Unicode, excessive bounds, wrong scope/epoch/nonce or item digest appear, then fixed failures expose no private values. Actual Noise tests preserve the stock envelope codec and its 65,535-byte transport limit. |
| T-DISC-02 | Given unknown/stock or disabled policy, when search starts, then no managed frame is sent. Trusted paired-profile opt-in and a signed independent check precede negotiation. |
| T-DISC-03 | Given shared SQLite authority across handles/reopen/re-enrollment, when concurrent attempts reach the rolling budget, then only 30 reservations succeed; exact retries are idempotent and changed bindings, rollback and lost continuity fail closed. |
| T-DISC-04 | Given original 300-second references and bounded tasks, when scope cancellation, policy change, revoke, expiry or restart occurs during awaits, then mappings/cached metadata are erased and delayed replies cannot publish a credential. Replay of a prior signed nonce fails. |
| T-DISC-05 | Given a private managed fixture decision queue, when a selected request is explicitly approved once, then exact item/origin/scope/nonce correlation holds; denial, lock, timeout, malformed/oversized frames and cancellation remain bounded. No automatic/cached approval or physical-human assurance is inferred. |
| T-DISC-06 | Given actual compiled controller/Browser Host/authority roles with empty PATH, a real Worker relay, encrypted managed peer and SPKI-trusted HTTPS lab, when two same-host items are searched and one is selected, then actual matching POST counters prove the correct sample was filled and ordinary/private host wire, logs and application files exclude canaries. All owned processes and scratch are cleaned. |
| T-DISC-07 | Given ten maximum-size public items, when the actual private IPC parser receives them, then the response remains below its unchanged 16,384-byte budget. Test cross-item, cross-context, cached and staged held-value echoes with actual encrypted peer responses. Private managed replies use a separately tested 24,000-byte bound before Noise/CBOR/base64 expansion and report truncation rather than increasing global limits. |

Locations: common discovery/managed-peer/authorization tests, receiver module/task/sealed integration tests, independent authority policy/daemon contracts, managed FUC tests and controller/Broker tests. `native-discovery.integration.test.ts` is the complete compiled local journey; the MV3 discovery component fixture alone is not that evidence. Real-vault approval, upstream discovery implementation, hosted installation/isolation and production activation remain unqualified.

## 9.14 PR-11, PR-12 and PR-13 repo-local executable qualification

These suites run locally against repo-local fixtures without weakening `SEC-1`, `SEC-2`, or Track 1 Gates A–C:

- **PR-11 Security and lifecycle E2E (`packages/e2e-tests`):** `test/security-canary.e2e.test.ts` and `test/lifecycle-recovery.e2e.test.ts` execute real `ap-relay`, `OpaqueController`, `BrowserHost`, restricted Chromium MV3 receiver, `LocalKeyAuthority`, `FakeUserClient`, and `login-lab` flows covering canary password and RFC 6238 TOTP zero-leak (`T-SEC-01`), prompt-injection host mismatch before peer send (`T-SEC-06`), 5-denial pause rate limiting (`SEC-11`), `APPROVAL_POLICY_UNVERIFIED` fail-closed gate (`SEC-2`), MV3 service-worker stop/restart epoch fencing (`T-EXP-04`), lost fill acknowledgment persistence across SQLite restore (`SUBMISSION_UNKNOWN`), and unconfirmed target cleanup quarantine, alongside optional Vaultwarden `/alive` checks gated on `E2E_VAULTWARDEN_URL`.
- **PR-12 Observability and feature-flag verification:** telemetry tests verify allow-listed fields, token scrubbing, and alert-event coverage. Config tests verify `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` defaults to false and blocks production enablement until Track 1 Gates A–C close.
- **PR-13 Release assembly and ADR-0022 verification (`scripts/test/release-assembly.test.ts`):** Executes `bun run assemble:release` offline to verify `linux-x64` and `linux-arm64` ELF64 targets, empty-`PATH` native `linux-x64` smoke, deterministic receiver and plugin archives, target-specific inventories, SPDX 2.3 and CycloneDX 1.5 SBOMs, `THIRD_PARTY_NOTICES.txt` (all 24 native candidates plus `gcc-13` and `bun.lock`), correspondence and retention manifests, `CHECKSUMS.sha256`, and `provenance.intoto.jsonl`. Native `linux-arm64` runtime smoke executes on an `arm64` runner when available in `.github/workflows/release-assembly.yml`, or records `pending_native_target_runner`.

## Companion integration qualification — proposed

The cases below are planned; no new runtime tests were executed by this specification change. The [PR-14 plan](../archive/plan/pr14-grok-companion-integration.md) owns sequencing, prerequisites and qualification receipts. Use only owned disposable accounts/fixtures until separate real-account actions are explicitly authorized. Keep raw tokens, transcripts, screenshots and secret-bearing failure diagnostics out of evidence artifacts; report fixed outcomes and candidate identities.

| Test | Required observable outcome | Trace |
| --- | --- | --- |
| T-GCI-01 | Package version/integrity checks reject embedded secrets, stale skill/config combinations and unreviewed update targets. | GCI-01 / AC-25.1 |
| T-GCI-02 | Selected auth-profile fixtures reject missing/expired/wrong-issuer/wrong-resource/insufficient-scope tokens, including expiry/revocation during awaited reads before publication; public health leaks no account metadata. | GCI-02 / AC-25.2 |
| T-GCI-03 | Two-owner and forged actor/session/reference cases never cross the server-derived ownership boundary. | GCI-03 / AC-25.3 |
| T-GCI-04 | Local Host/Origin/capability/operation negatives fail closed; cloud route absence is not reported as a successful local connection. | GCI-04 / AC-25.4 |
| T-GCI-05 | The public companion refuses native commands both without native proof and with otherwise valid native proof, producing zero credential dispatch, key release or browser effect. | GCI-05 / AC-25.5 |
| T-GCI-06 | Canary and token traps cover all integration arguments/results/progress/log/trace/card/transcript paths, including error and malicious unknown fields. | GCI-06 / AC-25.6 |
| T-GCI-07 | OAuth/chat/AX/webhook/delivery proofs, cached approval and prior runs cannot satisfy fresh per-release Bitwarden approval. | GCI-07 / AC-25.7 |
| T-GCI-08 | Missing secure ingress refuses token collection and never invokes chat, CLI-argument or URL-based pairing fallback. | GCI-08 / AC-25.8 |
| T-GCI-09 | Exact retries, conflicting-intent retries, cancellation and delayed events retain durable identity and dispatch no duplicate credential work. | GCI-09 / AC-25.9 |
| T-GCI-10 | UI/routine acceptance cannot claim delivery, approval, fill completion or sign-in without the corresponding evidence; unknown outcomes remain explicit. | GCI-10 / AC-25.10 |
| T-GCI-11 | Optional notification expiry, destination substitution, sender/group confusion, replay and ambiguous delivery are tested independently of credential authority. | GCI-11 / AC-25.11 |
| T-GCI-12 | Reconnect/restart/appDB restore and lost receipts retain the original grant deadline, independent witness and quarantine; no replay occurs. | GCI-12 / AC-25.12 |
| T-GCI-13 | Tampered/mutable update and incompatible host/profile cases fail qualification without silently changing Agent Access or MCP versions. | GCI-13 / AC-25.13 |
| T-GCI-14 | The exact installed candidate passes real Grok discovery/auth/re-auth/status/isolation/wait-cancellation smoke with sanitized evidence and explicit unsupported native/publication claims. | GCI-14 / AC-25.14 |

Canary assertions cover generated model-facing arguments and all post-validation emitted artifacts. Deliberately injected synthetic negative-test input is private fixture material; its presence in that input is not a successful output path. Private OAuth authorization-header/callback exchanges and permitted receiver/UserClient/browser-fill memory are tested as their separate protected boundaries, never copied into ordinary captures. A rejection cannot undo an initial secret disclosure; it must prevent further forwarding/logging and apply the existing burned-token policy. These fixed scope distinctions cannot exempt a normal credential path through MCP, the controller or backend.

Existing security E2E, migration, coverage, license, SOPS, scanner and normal Git-hook gates continue to apply to implementation PRs. Any new feature flag needs configuration/docs registration and a cleanup/graduation tracking issue before enabling it. Public submission, operator deployment, notifications to people and production activation remain separate authorized actions.

## Primary access journey qualification — proposed

The owner-selected [browser-default/local-CLI journey](../architecture/browser-session-access.md) has no executed implementation evidence. Each BSA requirement maps to its acceptance case and the following planned test. Use owned disposable vault data, randomized canaries and bounded fixtures first; real account/host smoke needs separate authorization. Reuse the existing test pyramid, lease/epoch, outbox and independent effect-witness tests; do not treat them as proof of the new browser source.

| Planned test | Required observable outcome | Trace |
| --- | --- | --- |
| T-BSA-01 | Browser-only setup from either entry point defaults to temporary access without local software or copied pairing material. | BSA-01 / AC-26.1 |
| T-BSA-02 | Real principal binding and synthetic challenge/receiver/account substitution, missing confirmation and replay cases admit only the same two-sided connection. | BSA-02 / AC-26.2 |
| T-BSA-03 | Browser vault/decryption-to-sealed-item fixture traps credentials/keys in Worker/MCP/host/log/storage artifacts; browser storage/service-worker inspection finds no surviving unlocking capability. The receiver opens only its own capsule. | BSA-03 / AC-26.3 |
| T-BSA-04 | Two owners, forged caller fields, foreign references, malformed/oversized frames, auth expiry and delayed completion never cross source ownership/scope. | BSA-04 / AC-26.4 |
| T-BSA-05 | Controlled wall/monotonic clocks and actual browsers cover loss during every await, hidden tab, freeze, abrupt kill, mobile suspension and network partition; effect-time checks enforce the original five-second ceiling or earlier expiry without depending on alarm timeliness. | BSA-05 / AC-26.5 |
| T-BSA-06 | Explicit disconnect, clean/abnormal WebSocket close, in-flight approved response and missing cleanup acknowledgment fence new work, expire old authority and retain quarantine/unknown outcomes. | BSA-06 / AC-26.6 |
| T-BSA-07 | Reload, back/forward cache, refresh-token/account-session recovery, source/server restart and restored metadata cannot revive permission or replay old credential requests. | BSA-07 / AC-26.7 |
| T-BSA-08 | Fresh human decision provenance is enforced for each release; cached decisions, standing scope, forged browser events and CLI availability fail as substitutes. A real supported UserClient surface is tested separately from scripted fixtures. | BSA-08 / AC-26.8 |
| T-BSA-09 | Actual supported Grok MCP/native context and enrolled receiver deliver only opaque intents/outcomes; absent or substituted receiver/context refuses with zero raw secret return or private-control forwarding. Existing metadata companion refusal tests continue to pass. | BSA-09 / AC-26.9 |
| T-BSA-10 | Actual local process plus browser fixtures prove optional CLI availability, page closure in each mode, duplicate tabs, lock/sleep/exit/reconnect, interrupted transfer and exactly one authoritative source. | BSA-10 / AC-26.10 / AC-27.1..13 |
| T-BSA-11 | A source-bound real host journey obtains approval, fills the exact site, verifies sign-in separately and continues the original task; status remains truthful under close and lost submission receipts, with no automatic repeat effect. | BSA-11 / AC-26.11 |
| T-BSA-12 | Source-bound compatibility matrix records actual CORS/auth/2FA/KDF/cloud/EU/self-hosted/browser/host results, resource/lifecycle measurements and licensed artifacts; unsupported profiles refuse. No hosted-decryption fallback or KDF downgrade is selected. | BSA-12 / AC-26.12 |
| T-UL-01 | A retained record, MCP token, or reconnect yields no secret and no new release. | UL-01 / AC-28.1 |
| T-UL-02 | Observed webpage close, vault lock, and unlock withdrawal fence immediately. | UL-02 / AC-28.2 |
| T-UL-03 | Abrupt loss remains allowed at five seconds and expires on the next millisecond. For the access page this runs against the room with a controlled clock (`packages/mcp-plugin/test/pairing-source-lease.test.ts`): request creation, allowance auto-approval, Approve and hosted fill readiness/delivery at 5000 and 5001 ms, passive and locked copies not refreshing, and recovery on the next heartbeat. The page's cadence is covered by `heartbeat.test.ts` and `pairing-socket.test.ts` (worker ticks drive the 1500 ms polls, page-timer fallback) and by `pairing-page.browser.test.ts` in pinned Chrome: the tab is really hidden for 32 s and heartbeats must keep arriving about every 1.5 s, with the room's rule held at every arrival. That browser test uses a stand-in server, not the room, and does not reach Chrome's five-minute intensive throttling. | UL-03 / AC-28.3 |
| T-UL-04 | An already submitted website login stays submitted. | UL-04 / AC-28.4 |
| T-UL-05 | Explicit CLI selection fences the webpage first and survives a later page close; two authoritative sources are refused. | UL-05 / AC-28.5 |
| T-UL-06 | Reserved hardware-key, Google-authentication, and Bitwarden Authenticator proofs are refused without a provider call. | UL-06 / AC-28.6 |
| T-CLI-01 | With `local_cli_source` off, CLI admission, handoff codes and resumption get one fixed refusal, and the page shows no **Use local CLI**. | CLI-01 / AC-27.5 |
| T-CLI-02 | With a controlled clock: a handoff code works at 29,999 ms and is refused at 30,000 ms; reuse, the sixth wrong attempt and a code from a locked or passive copy are refused identically; storage holds only its hash. | CLI-02 / AC-27.6 |
| T-CLI-03 | Accepting a code fences the page before the CLI's first unlock proof: page approval, allowance and undecided requests end, and no interleaving yields two authoritative sources. An abandoned handoff leaves access suspended, not open. | CLI-03 / AC-27.7 / AC-28.5 |
| T-CLI-04 | **Use this page instead** fences the CLI generation first; later CLI messages and approvals are refused and the CLI reports it was replaced. | CLI-04 / AC-27.7 |
| T-CLI-05 | Driven through a pseudo-terminal and through pipes: prompts work only on a terminal, secrets are not echoed, and redirected input or output refuses before any network call or decision. | CLI-05 / AC-27.8 |
| T-CLI-06 | Canary values placed in arguments, environment variables and files are never read or used; after lock, disconnect and exit a scan of the configuration directory and temporary files finds no canary; the device identifier file is mode 0600. | CLI-06 / AC-27.8 |
| T-CLI-07 | Against fixture US and EU servers: authenticator and e-mail second factors unlock directly without the page relay; SSO and other factors get the fixed refusal; reserved kinds are refused with zero provider calls. | CLI-07 / AC-27.9 / AC-28.6 |
| T-CLI-08 | Each mode in the terminal matches the page's exact durations and absolute expiry; an allowance never approves while the lease is stale or the CLI is locked; a refusal wins. | CLI-08 / AC-27.10 |
| T-CLI-09 | Disconnect, lock, switch back to the page and a 60,000 ms loss each end the allowance; handoff in either direction starts at ask every time; nothing extends the original expiry. | CLI-09 / AC-27.10 |
| T-CLI-10 | With a controlled clock: a heartbeat 5000 ms old allows and at 5001 ms no approval, automatic approval or hosted release goes through and new requests follow the suspended rules; status shows suspended; heartbeats from locked or passive copies do not refresh the lease; only a fresh heartbeat restores active. Page and CLI send every 1500 ms. | CLI-10 / AC-27.11 / AC-28.3 |
| T-CLI-11 | A running, unlocked CLI that reconnects at 59,999 ms with its resume proof resumes the same generation with allowances intact; earlier undecided requests are not replayed; a wrong or absent resume proof is refused. | CLI-11 / AC-27.12 |
| T-CLI-12 | Reconnecting at 60,000 ms is refused and needs a fresh unlock; a restarted process needs a new handoff code. | CLI-12 / AC-27.12 |
| T-CLI-13 | The packed tarball prints the unchanged version line bare and with `--version`, contains one bundled ESM file, and exposes only `connect`, `status`, `lock` and `disconnect`; `status` output contains no canary. | CLI-13 / AC-27.13 |

CLI-10 sets the heartbeat cadence at 1500 ms for both sources ([CLI-10](04-requirements.md#423-persistent-local-cli-access-source)): three heartbeats fit in the five-second lease, so one late or lost heartbeat does not suspend a healthy source. Background liveness and false suspensions must still be measured before that cadence is claimed for hidden or mobile tabs; five seconds remains a provisional qualification ceiling, not a passed latency claim. Unit/contract fixtures cover bindings and parsers, real local integration covers Worker/DO and source lifecycle, browser tests cover memory/storage/lifecycle and cryptographic release, and actual qualified Grok host E2E covers receiving browser isolation and post-login continuation. Browser events cannot make physical-close revocation instantaneous, and successful website logout is not an acceptance requirement of page closure.

## Independent execution and performance evidence

The execution lanes, timing reports and suite hygiene rules are policy in the [testing strategy](../architecture/testing-strategy.md#execution-lanes-and-timing-evidence), following the owner-selected [test-pyramid execution decision](../adr/0031-independent-test-pyramid-jobs-and-timing-evidence.md). For acceptance: every discovered suite executes exactly once, lane reports are complete and bound to the revision, all implemented lanes pass, and the configured line and function coverage floors (at least 85%) hold. All implemented security, refusal, canary and recovery cases remain required. The load lane checks one local 100-request pairing burst, isolation across clients and rate-limit recovery across restart. Production latency, concurrent browser capacity, regional load and sustained soak acceptance remain open.

## Persistent CLI Preview qualification

`bun run test:docker-cli` exercises the actual packed single-file executable with the real owner page, private PTY, disposable Vaultwarden and Worker/DO. It covers the page handoff, retained binding, manual approve/deny, bounded allowance, page closure, short network outage/resumption, pending-request withdrawal, lock, explicit page return, Disconnect and secret canaries. Fixture adapters route only fixed destinations. `cli-source.test.ts` checks the flag-off refusal, thirty-second/five-attempt handoff, source generations, hashed admission, and exact 5000/5001 and 59999/60000 ms boundaries across object reconstruction. CLI component and PTY tests cover real crypto, stale confirmations, KDF cancellation, input redirection refusal and timer progress while awaiting owner input. Missing dedicated-run prerequisites fail. Local fixture outcomes do not authorize deployment, npm publication, protected native filling or support graduation; [issue #148](https://github.com/salir-se/grokbot-bitwarden/issues/148) tracks the outstanding qualification decision.
