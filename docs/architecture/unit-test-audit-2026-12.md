# Unit test review, 15 December 2026

We reviewed all 84 files assigned to the unit layer by the [test runner](../../scripts/test-layers.ts)
at [the starting revision](https://github.com/salir-se/grokbot-bitwarden/commit/e1ee7a1ffca6aec05ed4300941842fa30bf6fbfe).
We revised 51 files and kept 33 intact. All 1,239 resulting cases passed in isolated file runs
and in two randomized runs with seeds 4141 and 98765.

The most consequential gap involved confirmation. The old test submitted the same code twice.
The second attempt could fail because the first one consumed the code, even when the deadline
was broken. The [pairing tests](../../packages/mcp-plugin/test/pairing-binding.test.ts) now use
a fresh challenge for every attempt and check the binding at 119,999, 120,000 and 120,001 ms.

## Fault detection evidence

The original focused files caught 3 of 34 selected defects. The revised files caught all 34.
We deliberately selected suspected gaps and a few controls. These results measure the extra
protection of the named files only. Other suites may catch the same faults. The sample cannot
predict the percentage of arbitrary bugs the project will catch.

For each row, we ran the named file on correct code and with one change in a disposable copy,
then repeated both runs with the revised file. All unchanged-code controls passed. Counts show
how many test cases failed in that file on the faulty code. A single failure identifies one
detector in that file. Several failures can indicate useful defence at different boundaries.
No fault was applied to the deliverable. The prior allowance implementation came from the
[parent of the fix for future-dated permission](https://github.com/salir-se/grokbot-bitwarden/commit/e86cdac97c1483bbd2ef53ffc62c568b5973539c).
That regression test already existed at the start of this review.

| Focused file under the package's test directory | Fault exercised | Before | After |
|---|---|---:|---:|
| ap-relay / relay | Report one extra byte of payload capacity | 0 | 1 |
| ap-relay / relay | Raise the actual maximum from 65,535 to 65,536 bytes | 0 | 2 |
| browser-receiver / hosted-teaching | Preserve a field suggestion after the owner declines | 0 | 1 |
| browser-receiver / hosted-browser | Permit reuse of a consumed operation | 0 | 1 |
| browser-receiver / trusted-extension-fill | Accept a receipt for different fields | 0 | 1 |
| cli / session | Send handoff to a different service origin | 0 | 1 |
| common / common | Change the public Grant prefix | 0 | 2 |
| common / common | Redact only the first matching pairing token | 0 | 1 |
| common / request-id | Give distinct intents the same input to the identifier calculation | 0 | 1 |
| common / bootstrap | Return an empty decrypted bootstrap payload | 0 | 1 |
| common / totp | Round seconds up before a time step ends | 0 | 1 |
| common / telemetry | Replace structured failure details with a generic string | 0 | 1 |
| common / bitwarden/client | Also send a new-device code as a second-factor token | 0 | 1 |
| common / hosted-enrollment | Extend an invitation from two to three minutes | 0 | 1 |
| common / approval-policy | Accept a request exactly at allowance expiry | 8 | 8 |
| common / approval-policy | Round the decision time to the nearest second | 3 | 4 |
| common / approval-policy | Replay the historical implementation allowing future grants | 1 | 1 |
| e2e-tests / migrations | Detach wrapped key material instead of deleting it with the connection | 0 | 1 |
| mcp-plugin / pairing-page | Add another connection destination to the page security policy | 0 | 1 |
| mcp-plugin / public-origin | Compare an origin as a prefix instead of checking equality | 0 | 1 |
| mcp-plugin / pairing-binding | Permit confirmation at exactly two minutes | 0 | 1 |
| mcp-plugin / unlock-ui | Mislabel email challenges as authenticator codes | 0 | 1 |
| mcp-plugin / pairing-approvals | Advertise arbitrary additional login request properties | 0 | 1 |
| mcp-plugin / vault-relay | Round the remaining wait down to a whole second | 0 | 1 |
| mcp-plugin / cli-source | Close the handoff after four attempts | 0 | 1 |
| mcp-plugin / extension-fill | Omit the match between reported fields and the requested mode | 0 | 1 |
| mcp-plugin / access-log | Substitute fixed field roles in the activity log | 0 | 1 |
| mcp-plugin / hosted-delivery | Treat a declined teaching suggestion as approved | 0 | 1 |
| mcp-plugin / owner-delivery | Accept the owner approval at its deadline | 0 | 1 |
| mcp-plugin / hosted-owner | Keep sharing enabled after a refusal | 0 | 1 |
| mcp-plugin / kdf-worker | Replace the request number on a failure with zero | 0 | 1 |
| mcp-plugin / mcp | Name the wrong service in the public health response | 0 | 1 |
| mcp-plugin / doctor | Uppercase an endpoint supplied with an equals sign | 0 | 1 |
| scripts / run-tests | Include load tests in the quick checks | 0 | 1 |

## File decisions

These are pre-change reviewer assessments at file level. They summarize representative behaviours,
without assigning a computed quality score to every individual assertion. Ratings follow the
[selection criteria](testing-strategy.md#selecting-unit-tests) in order of business value, risk
reduction, regression detection, behavioural independence, readability and execution efficiency.
Each rating is out of five. The weighted score is out of 100. A strong overall score can coexist
with a single important gap, so concrete fault evidence takes priority.

### Relay in `packages/ap-relay/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`backoff-storage.test.ts`](../../packages/ap-relay/test/backoff-storage.test.ts) | 4 4 4 3 5 5 | 80 | Denial protection survives cleanup. | Retained the active retry delay check alongside evidence that expired records disappear. |
| [`durable-objects.test.ts`](../../packages/ap-relay/test/durable-objects.test.ts) | 4 5 5 4 4 4 | 89 | Reconnection must preserve identity and message limits. | Retained restart, replay, delayed registration and socket cleanup scenarios. |
| [`presence-auth.test.ts`](../../packages/ap-relay/test/presence-auth.test.ts) | 5 5 4 4 4 5 | 91 | One tenant cannot control another owner's connection. | Checked that a cross-tenant refusal creates no binding and only a valid command reaches the private service. |
| [`presence.test.ts`](../../packages/ap-relay/test/presence.test.ts) | 5 5 5 4 5 4 | 96 | A revoked receiver cannot learn a peer's status. | Retained expiry, replay and delayed probe checks that distinguish unknown from offline. |
| [`relay.test.ts`](../../packages/ap-relay/test/relay.test.ts) | 3 3 1 1 2 5 | 46 | A peer needs accurate protocol and size limits. | Replaced comparisons to production helpers with independent health and message boundary expectations. |
| [`request-guard.test.ts`](../../packages/ap-relay/test/request-guard.test.ts) | 5 5 4 3 3 4 | 85 | Owners control when requests may interrupt them. | Checked both edges of daytime and overnight schedules, rejected updates and damaged schedules separately. |
| [`retention.test.ts`](../../packages/ap-relay/test/retention.test.ts) | 4 5 3 4 4 4 | 81 | Owners must retain recent activity when expired history is deleted. | Added a recent action among multiple purge batches and verified that only it survives. |
| [`telemetry.test.ts`](../../packages/ap-relay/test/telemetry.test.ts) | 5 5 5 4 4 5 | 95 | Operational reporting must exclude secrets. | Retained checks across returned events, exported payloads and local logs. |

### Browser receiver in `packages/browser-receiver/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`discovery.test.ts`](../../packages/browser-receiver/test/discovery.test.ts) | 5 5 4 4 5 5 | 93 | Search returns only safe metadata and opaque references. | Required the exact public result shape and reference format to catch unexpected fields. |
| [`dom-adapter.test.ts`](../../packages/browser-receiver/test/dom-adapter.test.ts) | 5 5 5 4 5 5 | 97 | Input stays bound to the approved document. | Retained real adapter checks for revoked permission, spoofed documents and replayed effects. |
| [`extension-fill.test.ts`](../../packages/browser-receiver/test/extension-fill.test.ts) | 5 5 4 4 4 5 | 91 | A changed page or a disconnect must stop protected input. | Exercised navigation separately from revocation and verified isolation after either refusal. |
| [`hosted-artifact.test.ts`](../../packages/browser-receiver/test/hosted-artifact.test.ts) | 4 5 3 2 3 3 | 72 | Owners can verify their receiver download. | Independently hashed packaged resources and the canonical digest list with Node crypto. |
| [`hosted-browser.test.ts`](../../packages/browser-receiver/test/hosted-browser.test.ts) | 5 5 3 4 4 5 | 87 | One approval must not prepare two browser fills. | Attempted reuse on a live document and checked unsafe targets receive no preparation or fill. |
| [`hosted-channel.test.ts`](../../packages/browser-receiver/test/hosted-channel.test.ts) | 5 5 4 4 4 4 | 90 | Teaching a field never authorizes input. | Verified a teaching suggestion causes zero fills as well as zero discoveries. |
| [`hosted-pairing.test.ts`](../../packages/browser-receiver/test/hosted-pairing.test.ts) | 5 5 3 3 4 5 | 84 | A website cannot replace an owner's receiver. | Checked the public identity independently and confirmed a foreign reset leaves the offer intact. |
| [`hosted-teaching.test.ts`](../../packages/browser-receiver/test/hosted-teaching.test.ts) | 5 5 3 4 4 5 | 87 | A declined suggestion cannot later be approved or shared. | Checked highlight removal, absence of shared data and rejection of a repeated decision. |
| [`managed-discovery.test.ts`](../../packages/browser-receiver/test/managed-discovery.test.ts) | 5 5 5 4 4 4 | 94 | Managed search requires fresh authorization without leaking held credentials. | Retained signed challenge, stale permit and credential echo scenarios. |
| [`passkey-capabilities.test.ts`](../../packages/browser-receiver/test/passkey-capabilities.test.ts) | 5 5 5 5 5 5 | 100 | A capability check cannot claim signing support or detach another extension. | Retained explicit ownership, failed cleanup and fixed diagnostic checks. |
| [`trusted-extension-fill.test.ts`](../../packages/browser-receiver/test/trusted-extension-fill.test.ts) | 5 5 4 4 5 5 | 93 | A mismatched receipt must not confirm input or trigger another fill. | Checked a password receipt for an approved code produces uncertainty and blocks replay. |
| [`trusted-field-content.test.ts`](../../packages/browser-receiver/test/trusted-field-content.test.ts) | 5 5 4 4 4 5 | 91 | Review identifiers cannot authorize unrelated browser commands. | Added a refusal for a cancellation carrying a review identifier. |

### CLI in `packages/cli/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`cli.test.ts`](../../packages/cli/test/cli.test.ts) | 5 5 3 4 3 5 | 85 | Owner input stays private and vault requests stay in the selected region. | Checked terminal output, all three routes, redirect refusal and credential separation. |
| [`session.test.ts`](../../packages/cli/test/session.test.ts) | 5 5 2 3 4 5 | 80 | Only the intended companion may receive a one-time handoff. | Independently pinned the destination and checked malformed codes cause no network request. |

### Shared rules and Bitwarden in `packages/common/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`access-unlock.test.ts`](../../packages/common/test/access-unlock.test.ts) | 5 5 5 5 4 5 | 98 | A reserved unlock method cannot release a credential. | Clarified the attempted release and kept the check that no provider runs. |
| [`approval-policy.test.ts`](../../packages/common/test/approval-policy.test.ts) | 5 5 4 3 4 5 | 88 | Reloading the access page must preserve the owner's chosen expiry. | Used independent durations and checked prompts on the last millisecond and at expiry for every choice. |
| [`bitwarden/client.test.ts`](../../packages/common/test/bitwarden/client.test.ts) | 5 5 3 4 3 5 | 85 | Bitwarden must receive only the challenge response the owner supplied. | Distinguished initial, authenticator, email and new-device requests and checked omitted fields. |
| [`bitwarden/enc-string.test.ts`](../../packages/common/test/bitwarden/enc-string.test.ts) | 5 5 5 5 4 4 | 97 | Corrupt encrypted fields must never decrypt. | Retained independent crypto comparisons, tamper cases and explicit unsupported formats. |
| [`bitwarden/kdf.test.ts`](../../packages/common/test/bitwarden/kdf.test.ts) | 5 5 5 5 4 4 | 97 | Unlock must use the account's approved key derivation settings. | Retained independent reference values and downgrade refusals. |
| [`bitwarden/unlock.test.ts`](../../packages/common/test/bitwarden/unlock.test.ts) | 5 5 5 4 4 4 | 94 | Unlock only supported vault items and wipe transient keys. | Retained independent key checks, invalid data cases and cleanup checks. |
| [`bitwarden/uri-match.test.ts`](../../packages/common/test/bitwarden/uri-match.test.ts) | 5 5 5 5 5 5 | 100 | Saved URI rules must exclude lookalike domains and unrelated tenants. | Retained matching and refusal cases for each supported policy. |
| [`bootstrap.test.ts`](../../packages/common/test/bootstrap.test.ts) | 5 5 3 5 4 5 | 90 | The enrolled receiver must recover all pairing bytes. | Rejected partial or empty results even when every returned byte matches. |
| [`common.test.ts`](../../packages/common/test/common.test.ts) | 5 5 3 3 2 5 | 80 | References must remain distinct and diagnostics must hide sensitive values. | Checked public formats independently, repeated redaction, borrowed bytes and separate cleanup. |
| [`config.test.ts`](../../packages/common/test/config.test.ts) | 4 5 4 4 3 5 | 84 | Local feature testing must keep the collector token private. | Checked the whole result and clarified the operator action. |
| [`discovery-authorization.test.ts`](../../packages/common/test/discovery-authorization.test.ts) | 5 5 5 5 4 5 | 98 | Only a fresh authorization may disclose discovery results. | Retained stale approvals, nonce substitution, signature and hostile input cases. |
| [`discovery.test.ts`](../../packages/common/test/discovery.test.ts) | 5 5 5 5 4 5 | 98 | Discovery must hide URL details and credential values. | Retained explicit projection and rejection examples. |
| [`extension-delivery.test.ts`](../../packages/common/test/extension-delivery.test.ts) | 5 5 5 5 5 4 | 99 | Only the intended receiver may open an approved item once. | Retained real encryption, replay, navigation and disconnect races. |
| [`fill.test.ts`](../../packages/common/test/fill.test.ts) | 5 5 5 5 5 5 | 100 | An uncertain fill or incomplete cleanup cannot report success. | Retained both acknowledged progression and contradictory receipts. |
| [`hosted-accounts.test.ts`](../../packages/common/test/hosted-accounts.test.ts) | 5 5 5 5 4 5 | 98 | The agent sees opaque account choices and authorized labels only. | Retained strict account, revision and expiry checks. |
| [`hosted-delivery.test.ts`](../../packages/common/test/hosted-delivery.test.ts) | 5 5 5 5 4 5 | 98 | A field suggestion cannot authorize sharing or widen a fill. | Retained explicit consent, rejection and passkey hint boundaries. |
| [`hosted-enrollment.test.ts`](../../packages/common/test/hosted-enrollment.test.ts) | 5 5 3 3 4 5 | 84 | A paired browser must enroll within the 120-second window. | Used an independent deadline so a longer implementation limit fails the test. |
| [`live-lease.test.ts`](../../packages/common/test/live-lease.test.ts) | 5 5 5 5 4 5 | 98 | An expired receiver cannot be revived by replay or clock rollback. | Retained signed lease, tampering and elapsed-time tests. |
| [`origin.test.ts`](../../packages/common/test/origin.test.ts) | 5 5 5 5 4 5 | 98 | The approved destination must exclude insecure and unrelated hosts. | Retained explicit port, tenant, Unicode and malformed host examples. |
| [`request-id.test.ts`](../../packages/common/test/request-id.test.ts) | 5 5 3 4 4 5 | 87 | Responses must stay bound to the correct request. | Distinguished two separate requests under identical browser and owner context. |
| [`telemetry.test.ts`](../../packages/common/test/telemetry.test.ts) | 4 5 3 3 3 5 | 77 | Operators need accurate failure signals without credential leakage. | Checked serialized log content and canonical error codes. The relay suite already checks configured alert events. |
| [`totp.test.ts`](../../packages/common/test/totp.test.ts) | 5 5 4 5 4 5 | 94 | A retry must receive the correct code as soon as the time window changes. | Checked adjacent milliseconds against independent six-digit reference codes. |
| [`validators.test.ts`](../../packages/common/test/validators.test.ts) | 5 5 5 5 4 5 | 98 | Malformed search and fill requests must be refused before use. | Retained explicit defaults, boundary limits, sanitization and rejection examples. |

### Database migration in `packages/e2e-tests/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`migrations.test.ts`](../../packages/e2e-tests/test/migrations.test.ts) | 5 5 2 4 2 5 | 79 | Removing a connection must erase wrapped keys while retaining revocation evidence. | Reapplied the schema to populated data, deleted a connection and checked key, Grant and audit outcomes. |

### Fill executor in `packages/fill-executor/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`executor.test.ts`](../../packages/fill-executor/test/executor.test.ts) | 5 5 3 4 4 5 | 87 | Unsupported deployment profiles must stop before private operations. | Observed journal access, authority status and browser commands on both refusals. |

### Companion and hosted delivery in `packages/mcp-plugin/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`access-log.test.ts`](../../packages/mcp-plugin/test/access-log.test.ts) | 5 5 4 5 4 5 | 94 | Owners need a faithful record of which fields were filled. | Verify the exact roles after refresh and disconnect, including a positive request reference. |
| [`admin-notifications.test.ts`](../../packages/mcp-plugin/test/admin-notifications.test.ts) | 4 5 5 5 4 5 | 93 | Only authenticated operators can test the right notification destination. | Retain checks that reject malformed requests before dispatch and strip credentials on success. |
| [`cli-source.test.ts`](../../packages/mcp-plugin/test/cli-source.test.ts) | 5 5 4 4 4 5 | 91 | The owner has five attempts to move access to the CLI. | Prove recovery after four mistakes, refusal after five and no plaintext code retention. |
| [`doctor.test.ts`](../../packages/mcp-plugin/test/doctor.test.ts) | 4 4 3 4 3 3 | 73 | Operators must diagnose the intended endpoint without exposing credentials. | Verify both CLI syntaxes preserve the exact target, separate usage errors from help and require visible probe failure. |
| [`extension-fill.test.ts`](../../packages/mcp-plugin/test/extension-fill.test.ts) | 5 5 4 5 4 5 | 94 | A misleading extension receipt could lead to a duplicate or incorrect fill. | Refuse success and automatic replay for partial, different and extra field sets. |
| [`gbb-brand.test.ts`](../../packages/mcp-plugin/test/gbb-brand.test.ts) | 3 3 5 4 5 5 | 77 | Owners can identify the product across browser icon sizes. | Retain independent PNG header checks and checks for external resources in the vectors. |
| [`heartbeat.test.ts`](../../packages/mcp-plugin/test/heartbeat.test.ts) | 5 4 5 5 5 5 | 95 | The page stays available when the heartbeat worker fails. | Retain simulated-clock checks for cadence, fallback and shutdown. |
| [`hosted-delivery.test.ts`](../../packages/mcp-plugin/test/hosted-delivery.test.ts) | 5 5 4 4 4 4 | 90 | An owner can refuse a suggested username even if the browser reports success. | Check the refusal sent to the receiver, no credential request and no retry on fresh discovery. |
| [`hosted-owner.test.ts`](../../packages/mcp-plugin/test/hosted-owner.test.ts) | 5 5 4 4 4 5 | 91 | Declining a field correction must withhold sharing and fill permission. | Exercise decline with sharing checked and verify no release during review. |
| [`hosted-tools.test.ts`](../../packages/mcp-plugin/test/hosted-tools.test.ts) | 5 5 4 4 4 5 | 91 | The agent can choose the right account without seeing private vault details. | Verify the complete bounded account result in structured and text responses. |
| [`hosted.protocol.test.ts`](../../packages/mcp-plugin/test/hosted.protocol.test.ts) | 5 5 4 5 4 5 | 94 | A leaked session value in a fill reason must stay out of MCP replies. | Check the entire response for the synthetic value as well as preventing dispatch. |
| [`http-budget.test.ts`](../../packages/mcp-plugin/test/http-budget.test.ts) | 4 5 4 5 3 5 | 87 | Discovery endpoints must guide clients while protecting invalid credentials. | Separate allowed methods from authentication failures and check the response for credential echoes. |
| [`kdf-worker.test.ts`](../../packages/mcp-plugin/test/kdf-worker.test.ts) | 5 5 3 3 4 4 | 83 | Unlock replies must match the right request without returning user inputs. | Use a known key vector and verify the entire refusal including correlation ID. |
| [`mcp.test.ts`](../../packages/mcp-plugin/test/mcp.test.ts) | 5 5 4 4 4 5 | 91 | Clients must distinguish a healthy public companion from a native credential provider. | Pin the public health contract independently of the response builder. |
| [`notification-assets.test.ts`](../../packages/mcp-plugin/test/notification-assets.test.ts) | 4 4 5 4 5 4 | 86 | Home Screen launch must avoid exposing a private access URL. | Retain neutral start URL, scope, image header and served bundle checks. |
| [`notifications.test.ts`](../../packages/mcp-plugin/test/notifications.test.ts) | 5 5 5 4 4 5 | 95 | Notification consent and opt-out must survive reconnects and multiple tabs. | Retain tests of permission prompts, opt-out races and informational notices with no approval actions. |
| [`owner-delivery.test.ts`](../../packages/mcp-plugin/test/owner-delivery.test.ts) | 5 5 4 5 3 5 | 92 | A password must stay protected at the consent deadline and during lock. | Test the exact deadline, capacity recovery, vault lock and revocation during encryption independently of replay. |
| [`owner-source.test.ts`](../../packages/mcp-plugin/test/owner-source.test.ts) | 5 5 3 3 3 5 | 82 | The owner must only decide live requests and the CLI must work without a page. | Observe actual decisions after denial and drive a complete headless connection through shutdown. |

### Pairing and vault access in `packages/mcp-plugin/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`page-brand.test.ts`](../../packages/mcp-plugin/test/page-brand.test.ts) | 3 3 5 4 5 5 | 77 | Owners can identify the approved app icon on both pages. | Retained the independent image digest, full crop and accessibility checks. |
| [`pairing-app.test.ts`](../../packages/mcp-plugin/test/pairing-app.test.ts) | 5 4 4 4 4 5 | 86 | Suspension requires unlocking the existing connection. | Checked that neither live nor suspended connections show a new code. |
| [`pairing-approvals.test.ts`](../../packages/mcp-plugin/test/pairing-approvals.test.ts) | 5 5 4 4 4 4 | 90 | An agent cannot set policy through login arguments. | Checked both published schemas, every duration change during suspension and the revision on stop. |
| [`pairing-binding.test.ts`](../../packages/mcp-plugin/test/pairing-binding.test.ts) | 5 5 3 3 4 4 | 83 | A two-minute confirmation deadline limits pairing authority. | Isolated first use just before, at and after expiry so replay protection cannot hide late acceptance. |
| [`pairing-hosted-bridge.test.ts`](../../packages/mcp-plugin/test/pairing-hosted-bridge.test.ts) | 5 5 5 4 4 4 | 94 | Only a committed, current confirmation can enroll a receiver. | Retained conflicting write, reset and stale owner cases with explicit denial checks. |
| [`pairing-lock.test.ts`](../../packages/mcp-plugin/test/pairing-lock.test.ts) | 5 5 3 3 4 5 | 84 | Stray messages cannot lock an owner's page. | Proved that no announcement occurs and pairing still works. Moved the timer guarantee to first-use behaviour. |
| [`pairing-notifications.test.ts`](../../packages/mcp-plugin/test/pairing-notifications.test.ts) | 5 5 5 4 4 3 | 93 | Opt-out and reset must withdraw pending notifications. | Retained delivery races, replacement subscription and provider error cases. |
| [`pairing-page.test.ts`](../../packages/mcp-plugin/test/pairing-page.test.ts) | 5 5 3 2 3 4 | 78 | The unlock page must restrict where private data can go. | Split the policy and field tests. Checked complete allowed sources and parsed input attributes independently of markup order. |
| [`pairing-recovery.test.ts`](../../packages/mcp-plugin/test/pairing-recovery.test.ts) | 5 5 5 5 5 5 | 100 | A stale active snapshot must lead to a local unlock prompt. | Retained the suspension race and explicit prohibition on automatic retry. |
| [`pairing-room.test.ts`](../../packages/mcp-plugin/test/pairing-room.test.ts) | 5 5 5 4 4 4 | 94 | An unavailable companion must never offer a broken pairing link. | Clarified the two ways an owner and agent discover this failure. |
| [`pairing-socket.test.ts`](../../packages/mcp-plugin/test/pairing-socket.test.ts) | 5 5 5 4 4 4 | 94 | Reopening a page cannot revive expired authority. | Retained delayed timers, retired socket callbacks, disconnect and heartbeat fallback tests. |
| [`pairing-source-lease.test.ts`](../../packages/mcp-plugin/test/pairing-source-lease.test.ts) | 5 5 5 5 5 5 | 100 | Only a live unlocked source can authorize a request. | Retained independent 5,000 and 5,001 ms checks, passive tabs, denial and recovery. |
| [`public-origin.test.ts`](../../packages/mcp-plugin/test/public-origin.test.ts) | 5 5 3 4 4 5 | 87 | Only the deployment's exact origin may open its socket. | Added near matches with a host suffix, different port and insecure scheme. Required a deliberate refusal. |
| [`push.test.ts`](../../packages/mcp-plugin/test/push.test.ts) | 5 5 5 4 4 4 | 94 | Notifications need private delivery and reliable cancellation. | Retained independent decryption, provider validation and withdrawal before dispatch. |
| [`unlock-controller.test.ts`](../../packages/mcp-plugin/test/unlock-controller.test.ts) | 5 5 4 4 4 4 | 90 | Owners get safe diagnostics even when unlock fails. | Proved the refusal actually reached subscribers and that two outage paths show the same message. Separated masking examples. |
| [`unlock-ui.test.ts`](../../packages/mcp-plugin/test/unlock-ui.test.ts) | 5 4 3 4 4 5 | 82 | Owners must know where to find their challenge code. | Checked email, authenticator and new-device prompts separately, including hidden password controls and revocation. |
| [`vault-relay.test.ts`](../../packages/mcp-plugin/test/vault-relay.test.ts) | 5 5 3 2 3 4 | 78 | Unlock traffic must reach the right region and respect retry times. | Replaced constant comparisons with six route and region combinations, independent limits, rounded retry guidance and public initialization checks. |
| [`worker-entry.test.ts`](../../packages/mcp-plugin/test/worker-entry.test.ts) | 4 4 5 4 5 5 | 87 | A deployed companion must load its session service. | Retained inspection of the configured entry, migration and a real health request. |

### Test runner in `scripts/test/`

| File | Ratings | Score | Protected outcome | Review |
|---|---|---:|---|---|
| [`run-tests.test.ts`](../../scripts/test/run-tests.test.ts) | 4 4 4 4 4 4 | 80 | Committing must stay fast as new load tests are added. | Extended the exclusion check to every discovered load suite. |
