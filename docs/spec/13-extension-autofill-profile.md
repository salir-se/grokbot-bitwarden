# 13. Extension-backed approved-item autofill

**Owner-side source update:** [the primary access journey](../architecture/browser-session-access.md) uses an open owner webpage by default and a local CLI only for optional persistent availability. That source encrypts one freshly approved item to the restricted receiver described here. The page/CLI source and the destination receiver are different trust domains; page ownership does not confer native Grok browser access. Existing fixture evidence does not qualify the new source profile.

**Revision:** DRAFT v4, 2026-12-02. **Direction:** requested by the user; implementation contracts and activation evidence remain proposed. This profile replaces the v3 raw-CDP password-typing baseline. The [new architecture decision](../adr/0016-extension-backed-approved-item-autofill.md) records the affected decisions and alternatives. The bounded functional local implementation is described in 13.7; production platform and fill capabilities remain gated.

## 13.1 Verified reference and limits

The reference control flow is **ready → restricted Agentic Mode → request → human approval → status → opaque grant → extension fill → bounded outcome → independent website verification**. It is not a request for plaintext followed by model-driven typing.

| Evidence | What was actually checked | What it does not establish |
| --- | --- | --- |
| 1Password Nightly `8.12.50.10`, Chrome extension `gejiddohjgogedgjnonbofjigllpkmbf`; CRX SHA-256 `7849f22bcbebfed37d9693d6f9e162ec2b0f54dead451c2971022a0ac5047c44` | Static, bounded inspection of manifest and bundled JavaScript; no installation, execution, account or vault. Request/status/fill exports and transient per-tab fill records were found. | CRX signature verification, remote feature entitlement, server/Wasm internals, live revocation, complete heap erasure or cleanup on every success path. |
| [Published extension API](https://www.1password.dev/agentic-autofill/partners/extension-api) | Partner-preview API initializes, enables restricted mode, creates/checks requests, and fills an opaque granted reference into a numeric Chrome tab ID. | A supported Bitwarden API or permission to register a native provider in Grok Bot. |
| [Bell extension bridge](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts), [login lifecycle](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts), [status](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md) | MIT source inspected at `b68d31789a8e2277ca23723df7dbe914a7063ec9`: authenticated ownership, request/entry correlation, encrypted opaque references, durable fill intent, guarded browser operations and separate destination checking. | Its personal integration is explicitly disabled pending hosted extension coexistence and live verification. Synthetic tests are not proof of a functioning hosted production integration. |

The inspection report gives [binary-member hashes and byte anchors](../analysis/extension-autofill-reference-analysis.md). The supplied Grok Bot PDF is a research reference, not a platform-issued contract. Its distinction between public MCP distribution and native provider access remains important. Public 1Password partner documentation exists; this does not establish public Grok Bot native-provider registration.

## 13.2 Components and secret ownership

**Target profile:** a restricted **Extension Credential Receiver** is the Agent Access `RemoteClient` and the only Agent Access release recipient/decryptor outside the Vault Owner's trusted UserClient; filling necessarily places values in the destination page/site. A host-side **Fill Controller**, retaining the `packages/fill-executor` package name, orchestrates requests and browser isolation using opaque identifiers and receipts. Cloudflare hosts the blind relay, metadata, notifications and non-secret companion. The hosted browser and extension are still Grok Bot infrastructure; do not claim credentials never enter that infrastructure.

| Component | Owns | Must not receive or expose |
| --- | --- | --- |
| Bitwarden UserClient on the owner's device | Vault unlock, item selection, fresh human decision and approved-item release | Agent-side auto-approval or an instruction to export the vault |
| Extension Credential Receiver in the managed browser | Pinned Agent Access transport, transient approved-item memory, exact tab/document/frame binding, form input and cleanup | Full-vault login/session, master password, standing approval, model-visible credentials, persisted credential payloads |
| Host-side Fill Controller and Browser Broker | Authenticated owner/session context, opaque grants, operation intent/receipt, observation exclusion, controller/extension channel and session generation | Credential response plaintext, password typing arguments, arbitrary model-accessible CDP or extension commands |
| Cloudflare relay/D1/KV/MCP | Ciphertext routing, encrypted connection-key envelopes where configured, metadata state/outbox and guidance | Decrypted approved items or an authority to unwrap keys solely because a mutable D1 row says access is granted |

```mermaid
sequenceDiagram
  participant A as Agent / model
  participant C as Host Fill Controller + Broker
  participant E as Restricted extension receiver
  participant R as Cloudflare blind relay
  participant U as Owner's Bitwarden UserClient
  A->>C: RequestBitwardenLogins (site, reason)
  C->>E: Authenticated request with trusted owner/browser context
  E->>R: Encrypted Agent Access request
  R->>U: Opaque ciphertext
  U->>U: Fresh human approval for this release
  U->>R: Approved item encrypted for receiver
  R->>E: Ciphertext, receiver decrypts into transient memory
  E-->>C: Correlated opaque grant + absolute expiry
  C-->>A: Pending/granted metadata only
  A->>C: FillCredential (opaque entry_id)
  C->>C: Commit fill intent, exclude model observations
  C->>E: Fill bound operation, tab/document/origin
  E->>E: Validate, fill, submit/clean and enforce original multi-step TTL
  E-->>C: Bounded outcome and cleanup receipt
  C->>C: Verify receipt, safely resume inspection or quarantine
  C-->>A: submitted / stable error, never credential values
  A->>C: Separate site-specific sign-in verification
```

The diagram is a target, not a claim that the current Bitwarden extension implements it. A stock unlocked password-manager extension is not this restricted approved-item receiver. A project-owned managed MV3 receiver can be built against the pinned open protocol for sample-data development; supported native extension loading, private control and fresh approval enforcement must be demonstrated before real-vault use. No proprietary 1Password code is copied or bundled.

## 13.3 Internal adapter and capability proof

The following are **project-owned internal operations**, not advertised Bitwarden server endpoints: `getCapabilities`, `beginRequest`, `getRequestStatus`, `fillGrantedLogin`, `revokeSession`. Existing model-facing tools and `bwc_`/`bwr_`/`bwg_` handles remain unchanged. The controller must not accept an extension's identity, owner or browser ID from model arguments.

Before a receiver is usable, a capability probe must identify the reviewed artifact/build, compatible protocol/bridge versions, initialized state, restricted-mode enforcement, trusted browser/session identity and fresh-approval profile. A manifest name or extension ID alone is not attestation. The platform owner must approve the install/update mechanism and controlled channel; development unpacked extensions do not constitute production artifact integrity.

Use two authorization levels. The authoritative Agent Access transport/key session and epoch belong to the authenticated **user + connection**; there is one transport/key state and one relay WebSocket per connection. Within that epoch, each request/grant belongs to a separately authenticated, isolated **receiver operation subcontext**, bound to its full user/conversation/agent/browser tuple. The trusted runtime creates the subcontext identifier; model arguments cannot create or select one. A connection is not pinned to its first conversation, agent or browser, and opening another subcontext neither copies Noise state nor transfers ownership away from existing work. Pin each fill to its subcontext, a real Chrome tab ID, document generation, frame and exact HTTPS origin. A CDP target ID is not a Chrome tab ID. The controller may use its private CDP transport to reach the extension worker and trusted browser metadata, but never to send credential values or implement raw password typing. Page scripts, arbitrary extension messages, agent Shell and generic browser tools cannot invoke this channel.

Concurrent agents sharing the user's single MVP connection must retain independent grants, raw item mappings, deadlines, operation receipts and observation fences. Cancelling or restarting one operation subcontext invalidates only its work; whole-connection disconnect/revoke or authoritative transport-epoch loss fences all its subcontexts. This requires actual managed-browser/runtime support for multiplexing isolated subcontexts inside the reviewed receiver trust boundary, including private channels and tab/observation isolation across browsers. It is an unproven capability gate: if unavailable, the profile returns `FEATURE_UNAVAILABLE`, not a silently serialized/per-bot-connection MVP, duplicated transport/key state, or an implicit handoff that destroys another agent's grants.

Production key bootstrap and persistence are a **separate capability gate**: review external KMS identity, secure PSK ingress, endpoint pinning, owner/context-bound key envelopes and how keys reach only the managed receiver. A public Worker or mutable database authorization is not sufficient. `SecretBytes` remains useful for existing key code and fixtures, but a browser bundle must not assume Bun or Node globals. The first implementation slice must establish web-compatible shared-codec imports, MV3 lifetime behavior and real relay interoperability; do not claim existing Bun tests prove browser execution.

For new credential requests and live fill dispatches, if the stock client cannot demonstrate a fresh human decision, return `APPROVAL_POLICY_UNVERIFIED`; if the managed receiver/capability profile is unavailable, return `FEATURE_UNAVAILABLE`. Owner-authorized durable `SUBMISSION_UNKNOWN` replay remains a metadata-only lookup and returns that uncertainty with `ask_user` before these capability/epoch checks (6.5). Keep native activation off. There is no automatic fallback to raw CDP typing, CLI stdout credentials, full-vault extension login or model-visible secret tools. Existing Secure Form and built-in Vault fallbacks remain separate, platform-owned paths.

## 13.4 Requirements and acceptance mapping

All statements below are **proposed v4 requirements**. They preserve the existing no-secret, fresh-approval, owner, TTL and no-uncertain-resubmit requirements; the user requested the architecture direction, not production activation.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| EXT-01 | While the managed receiver is unavailable, uninitialized or incompatible, the Fill Controller SHALL reject new credential requests and live fill dispatches without initiating credential release or input. Owner-authorized reads of a durable `SUBMISSION_UNKNOWN` result SHALL return that uncertainty with `ask_user` before these capability checks. | AC-18.1, AC-5.12; missing/wrong-build/failed-init fixtures, durable uncertainty replay and real managed-browser smoke |
| EXT-02 | When a connection is established, the Fill Controller SHALL bind its authoritative receiver transport/key epoch to the authenticated user and connection. Before permitting a request, it SHALL authorize a separate isolated receiver subcontext bound to the full user/conversation/agent/browser tuple without duplicating transport/key state or invalidating another subcontext. | AC-18.2; concurrent agents, forged subcontexts, substituted extension and browser restart |
| EXT-03 | When a UserClient releases an approved item, the Extension Credential Receiver SHALL decrypt the item within its restricted runtime without returning plaintext to the host controller, backend or model. | AC-18.3; end-to-end canary tracing at every boundary |
| EXT-04 | If fresh human approval for the correlated request cannot be enforced and validated, then the native profile SHALL reject release with `APPROVAL_POLICY_UNVERIFIED`. | AC-18.4; cache/policy/replayed/wrong-request approval negatives |
| EXT-05 | When a decision arrives, the Fill Controller SHALL apply only the decision matching the current owner tuple, receiver subcontext, request, entry, authoritative transport epoch and revision. | AC-18.5; reordered, duplicate and foreign decisions |
| EXT-06 | When a request reaches a final state, the Fill Controller SHALL stop automatic status checks and credential requests for that request. | AC-18.5; final-state polling and denial retry |
| EXT-07 | Before authorizing secret input, the Browser Broker SHALL establish exclusive control and suppress model-visible screenshots, DOM, accessibility and event observations of the affected operation. | AC-18.6; concurrent screenshots, CDP attach, listeners, Shell/profile access |
| EXT-08 | Before each input and submit, the Extension Credential Receiver SHALL revalidate the grant, original absolute expiry, session epoch, target document/frame, exact origin and permitted form destination. | AC-18.7; navigation/focus/revoke/expiry races and unsafe fields/forms |
| EXT-09 | When a fill starts, the Fill Controller SHALL durably record its unique operation intent before dispatching it to the receiver. | AC-18.8; crash before/after dispatch |
| EXT-10 | When an operation is replayed, the Extension Credential Receiver SHALL return the recorded bounded outcome or an unavailable outcome without repeating input or submission. | AC-18.8; duplicate delivery and lost response |
| EXT-11 | If submission may have occurred but its result is unknown, then the Fill Controller SHALL consume the grant and return `SUBMISSION_UNKNOWN` without automatic retry. | AC-18.8; lost acknowledgment and restart |
| EXT-12 | While inserted credential values remain or cleanup is unconfirmed, the Browser Broker SHALL withhold inspection of the affected document. | AC-18.9; submit false, SPA failure, hidden residual fields, cleanup failure |
| EXT-13 | If receiver teardown prevents cleanup verification, then the Browser Broker SHALL quarantine or discard that browser context before returning control to the agent. | AC-18.9; worker loss and tab/connection close |
| EXT-14 | When a workflow completes, expires, is cancelled or is revoked, the Extension Credential Receiver SHALL discard its transient item and invalidate its grant references. | AC-18.10; TTL, disconnect and conversation-end |
| EXT-15 | If the authoritative receiver transport or connection controller restarts, then the native profile SHALL fence the old transport epoch and all its subcontexts, grants and pending request IDs without restoring credential payloads from storage. If only one operation subcontext/browser restarts, then it SHALL fence only that subcontext and its grants without handing off transport ownership or invalidating another live subcontext. | AC-18.10; MV3 worker/subcontext restart, concurrent agents, D1 rollback and external revocation unknown |
| EXT-16 | When a fill receipt reports submission, the Tool Service SHALL report only the allow-listed fill outcome and SHALL leave website authentication verification as a separate task. | AC-18.11; rejected login and same-URL SPA success |
| EXT-17 | Where metadata discovery is enabled, the Extension Credential Receiver SHALL retain raw item mappings and return only the existing opted-in bounded discovery projection. | AC-18.12; existing discovery opt-in, limits and ownership cases |
| EXT-18 | When a disconnect begins, the Provider service SHALL fence new work before attempting remote cleanup and SHALL retain only the minimal encrypted recovery material needed to finish revocation. | AC-18.10; remote outage, uncertain acknowledgment and restore |

The existing 300 s default / 900 s maximum credential lifetime, 180 s approval timeout, five-logins batch bound, 10k regional connection target and phase placement remain unchanged. Measurements must include extension startup and managed-browser concurrency. These are targets, not observed performance.

**Multi-step clarification:** one fresh approval releases one item for one origin-bound login workflow. A clean, acknowledged username stage may privately retain that already released item for the next password stage under its original absolute TTL; it never creates standing permission to fetch it again. Each distinct input operation is single-dispatch and chained to its recorded predecessor. Canonical public `mode:"login"` performs stage selection internally, without a public `complete` flag. Each new credential release requires a fresh approval. TOTP and password creation remain P2; neither is silently removed nor imported as a 30-day approval cache.

## 13.5 Delivery and activation evidence

The [revised PR train](../plan/pr-train-roadmap.md) puts a bounded capability/protocol proof before implementing the receiver and extension fill. Keep completed/open core PRs; their primitives remain useful. Build sample fixtures and contract tests now. A supported upstream API and a reviewed project-owned receiver are alternatives; lack of an upstream delivery date must not cause undocumented fallback or prevent sample-only development.

Gate A needs real hosted-browser installation, coexistence with required agent extensions, private worker control, update/restart behavior and platform-owned integration access. Gate B needs fresh approval enforcement, artifact/channel identity, canary and race/observation tests. Gate C needs external key authority, revocation/recovery, region and privacy/retention evidence. None is closed by binary inspection, Bell's tests, an extension upload ID, a local synthetic extension or the current MCP companion.


## 13.6 PR-08a capability evidence and unavailable production surfaces

The [local MV3 proof](../../packages/browser-receiver/README.md) initially supplied a browser-safe shared-codec subpath and synthetic-only receiver; 13.7 adds the functional local sealed profile. Its private operations are proof-scoped implementations of request/status/revoke, not stock Bitwarden extension APIs or model-facing schema additions. One user/connection owns the transport epoch; per-request conversation/agent/browser contexts are independent. Terminal receipt history is bounded and reclaimed without consuming live grants; unknown or evicted handles expose no metadata.

| Capability | Local proof evidence | Still unavailable / required |
| --- | --- | --- |
| Browser runtime | Real Chromium service worker runs pinned Noise/CBOR without Bun, Buffer or process. | Managed Grok Bot runtime/install/update/coexistence and complete browser engine compatibility. |
| Opaque request/status | Real relay Worker/DO plus synthetic UserClient exchange encrypted sample items; controller receives handles/state/expiry only. | Fresh human approval in a real UserClient and production-qualified provider orchestration. Local policy/revision/outbox integration is implemented in 13.7. |
| Ownership and lifetime | User/connection transport, independent conversation/agent/browser grants, absolute TTL, replay/late-response and stale-epoch guards. | Production-qualified lease/partition authority; local independent lease/recovery/metadata evidence is in 13.7. |
| Worker replacement | Actual ServiceWorker stop/start invalidates old handles/epoch, followed by a fresh encrypted request. | Natural idle suspension, managed update/recovery and deployed runtime assurance. |
| Tab identity | Owned extension page's numeric Chrome tab ID is observed through Chrome APIs and differs from its CDP target ID. | Real form document/frame binding and browser observation exclusion. |
| Key/bootstrap profile | Published synthetic keys are created inside receiver/fake UserClient, never accepted as controller command arguments. Production profile always refused. | Production authority authentication, secure real PSK ingress and receiver attestation. Local random recipient-sealed custody is in 13.7; public fixtures are not secrets or authority. |
| Channel/artifact | Local build receipt and private inherited DevTools pipe with a fixed JSON command facade. | Signed/managed artifact attestation and host/agent namespace isolation. Trusted host DevTools power remains; this is not cryptographic confidentiality from that host. |
| Fill and discovery | Both explicitly unavailable. | PR-09 input/cleanup/observation proof and PR-10 opted-in discovery, planned inside RC1 but currently unimplemented. Password creation/TOTP retain their existing P2 scope. |

No existing activation gate is closed solely by this proof. Real credentials cannot be supplied through the proof command contract, and no raw host typing/full-vault fallback is enabled. PR-08 adds the local sealed-authority qualification below, followed by observation-safe input in PR-09; [ADR-017](../adr/0017-local-mv3-receiver-capability-proof.md) records the bounded choice.

## 13.7 Functional local sealed profile

The current `local-sealed-v1` implementation extends the older synthetic proof with independently held randomized keys, a real standalone controller, independent authority process and separately supervised Browser Host. This is a bounded implementation of the requested target, not a production replacement for unresolved platform identity, fresh approval, real key ingress or input isolation. The legacy `FillBackend.fill(request, credential: SecretBytes)` interface and stub-only tests have been removed from the package exports.

The trusted Browser Host verifies worker hash and restricted manifest before loading Chromium; only management obtains the receiver public enrollment offer. Independent authority management binds that offer to owner/connection, artifact, controller and pairing reference. Root public configuration is built into the receiver; ordinary commands cannot enroll, replace roots, evaluate code or obtain raw CDP. Its private recipient key is nonexportable. RFC 9180 P-256/HKDF-SHA256/AES256GCM seals bootstrap/checkpoint material; Ed25519 signatures authenticate bound metadata. The independent local ledger/root file is separate from application SQLite and does not claim protection against the same UID/root or its own administrator.

| Local operation/boundary | Implemented contract |
| --- | --- |
| Management only | Provision random sample pairing material; obtain/enroll public offer; configure independently pinned roots/artifact; open contexts; authorize a single denied-origin retry; resume a pause. No such controller ordinary operation exists. |
| `beginBootstrap` | Exact signed recipient capsule plus live lease. Capsule is one-use, at most 30 s; wrong owner/epoch/nonce/recipient/generation/purpose/version fails closed. |
| Checkpoint / readiness | Receiver encrypts Noise state directly to authority and signs it. Independent atomic checkpoint consumes the offer and clears PSK/cached capsule. Readiness requires the signed acknowledgment; lost replies retry that checkpoint, not key release. |
| Live-use lease | At most 5 s; provisional renewal every 2 s. Durable increasing sequence, receiver monotonic expiry, no revival after expiry. Authority outage or controller crash fences the receiver without waiting for application metadata. |
| `beginRequest` | Strict owner/context and shared HTTPS origin policy. Controller reserves the actual wire ID before send. Private `host_intent_id` derives an epoch/full-context-bound UUIDv8; the caller cannot supply a wire ID. Released payload includes `type: credential_request`, millisecond timestamp and request/query fields; PSK pairing uses the pinned lowercase 16-hex SHA-256 selector. |
| Status / terminal state | Receiver returns opaque handle, state, fixed error and original absolute expiry. GRANTED projection additionally requires the trusted tracked approval, original deadline and entry/request/connection/origin binding after the final awaited receipt/database read; mutable rows cannot create or extend it, and elapsed time is checked again before projection. Grants stay transient. At most 20 receipts are retained; eviction returns `GRANT_GONE`. Separate seen entry/intent sets persist for the epoch with a provisional 4,096-attempt ceiling; exhaustion refuses work rather than rebinding IDs. |
| Recovery | New independent recipient enrollment after the old lease expires; restore only the authority-committed encrypted Noise state/identity into a fresh epoch. Old grants are gone; delayed old ciphertext cannot grant the new context. Application `receiver_session` metadata is diagnostic and independently checked, never an unwrap authorization. |
| Context cancellation | Invalidate the context and commit its grant fences before remote teardown; preserve possible submission as consumed uncertainty. Confirmed teardown affects only that context. If local CAS or receiver acknowledgment fails, report cleanup uncertainty and fence the whole local connection/stop lease renewal rather than retain potentially live cancelled work. This fault response does not claim per-context production quarantine or PR-09 cleanup proof. |
| Disconnect | Fence new work and commit local revocation before remote cleanup. Retain only authority-held encrypted cleanup evidence inaccessible to live issuance/recovery. Unproven cleanup remains pending; no deletion success is inferred. |
| Private IPC | Authenticated bounded Unix commands and process-instance binding; management uses separate inherited pipes. Actual Unix peer credentials, production mTLS, same-UID isolation and Grok Bot attestation remain unavailable. |
| Fill / production | Fill remains unavailable until PR-09; every production profile remains refused. There is no automatic synthetic/bootstrap/host-plaintext fallback. |

Default grant/approval deadlines remain 300 s / 180 s; local commands expose no TTL override. The provisional existing admission policy reserves at most three pending requests and twenty attempts/hour before dispatch. Fifth distinct explicit denial within 600 s pauses 600 s; timeout/locked/not-found/unknown diagnostics are not denials. Resuming clears the denial window with an audit event but does not authorize denied-origin retries. Trusted management authorizes one retry for 30 s, separate from a fresh UserClient decision. These resource defaults are candidates, not industry facts or measured capacity.

The [implementation decision](../adr/0020-independent-receiver-enrollment-and-live-leases.md) records transcript bindings, alternatives and exact compatibility limits. [US-20](05-user-stories-acceptance.md#us-20-functional-local-receiver-enrollment-and-opaque-controller-m) and [the executable test plan](09-test-plan.md#911-pr-08-local-sealed-native-qualification) distinguish actual multiprocess/browser outcomes from deterministic boundary tests. Natural MV3 suspension, real UserClient/vault approval, real hosted-browser installation/coexistence and production authority authentication remain unproven. The original non-fill artifact is unchanged in capability; a selected-origin fill artifact is described below.

## 13.8 Local fill operation profile

Status: **local implementation under combined qualification and independent review**. The first compiled HTTPS journey covers native POST, same-origin AJAX, delayed SPA forms, username/password continuation and `submit:false`; this does not close hosted activation gates. The [proposed fill decision](../adr/0023-local-receiver-fill-and-independent-effect-witness.md) records the compatibility tradeoffs. Existing bootstrap/presence bindings and canonical public schemas are unchanged.

The ordinary controller fill envelope is `{operation:"fill",context_ref,input:{entry_id,site,mode?,submit?}}`. It uses the canonical validator, including required `site`, `login`/`true` defaults and no unknown fields. Only local `login` is supported; schema-recognized P2 modes remain unavailable. Successful public output is exactly `{ok:true,submitted,fields_filled}`. The earlier public stage/completion proposal is superseded by this clarification, not silently added to the schema.

### Private signed metadata

| Record | Bound metadata | Verification responsibility |
| --- | --- | --- |
| Prepared fill | Version/purpose, unique operation and predecessor; full authenticated context/receiver epoch; grant/wire request; original absolute expiry; actual Chrome tab/frame/document and exact HTTPS origin; submit, private stage and field mask | Receiver checks its live item and target before signing; authority verifies its enrolled signer; controller/Broker compare expected bindings. |
| Fill permit | Version/purpose, authority/enrollment/generation, operation/intent digest, issued/expiry milliseconds | Independent authority commits its witness first; receiver verifies the pinned authority, exact intent, current lease and deadline. At most five seconds, never beyond lease or original grant. |
| Fill receipt | Version/purpose, operation/digest, known-no-input versus possible/known input, field mask, submission, DOM cleanup, continuation and fixed error code | Receiver signs its bounded outcome; authority verifies signer and stored intent before recording; application receipt/outbox updates use owner-scoped CAS. No arbitrary message or page text. |

Common parse helpers validate shape only; calling them is not cryptographic authorization. Private commands reject extra fields and malformed identifiers/numbers. Existing authenticated context identifiers remain supported through 128 characters. Numeric field masks are private signed metadata, projected to the canonical field-name array only after a validated success.

The authority's separate `fill_witness` ledger records metadata before **any** permitted credential effect. No matching receipt means the effect cannot be presumed absent. A restored application snapshot from before its operation cannot erase that witness or make possible submission replayable. Orphaned status/outbox recovery consults independent evidence before projecting a live grant. Only a signed known-no-effect outcome permits another attempt; only an acknowledged, cleaned username stage permits an exact predecessor-linked password stage under the same item, context, target and expiry. Completion, uncertainty or revocation is terminal. Witnesses count toward the existing provisional 10,000-row authority cap; no credential payload is stored/restored.

The additive application `credential_fill_operation` table records opaque intent and bounded receipts, never approval authority. A grant/browser CAS claim and potential-submission metadata precede dispatch; receipt/terminal state/outbox changes are atomic. Epoch rotation/revocation marks abandoned local intents uncertain instead of permanently locking the browser. The independent ledger stays outside application snapshots/retention deletion.

### Browser admission and effects

Management creates a fresh owned blank tab in a fresh disposable fill-enabled profile. Before its first website navigation it installs and reads back exact-origin tab-scoped session rules, including main-frame requests, plus additive response CSP restricting workers, connections, form destinations and popups. Late fencing of a website tab or adopting a reused profile is refused. New Worker/SharedWorker/service-worker and popup attempts require actual browser negatives; absent enforcement means no input.

Before `beginRequest` on a fill-enabled artifact, the Broker refreshes the authenticated context’s live management-owned target and checks the requested exact origin, with cancellation/epoch/admission checks both before and after the lookup. Wrong origin returns `HOST_MISMATCH` before peer dispatch/approval. Missing or stale target returns `FEATURE_UNAVAILABLE`; an active/tainted target returns `FILL_IN_PROGRESS`. This local prerequisite does not turn the original non-fill protocol proof into a fill profile.

Only selected HTTPS host matches are packaged. A build may select at most five distinct exact origins as a **provisional local resource default**; match patterns cannot encode ports, so every operation additionally checks exact runtime origin including port. Fill artifacts declare exactly `tabs`, `webNavigation`, `declarativeNetRequest` and nonblocking `webRequest`. The manifest, worker, content script and probe belong to a sorted resource-digest map; the pinned artifact digest covers the entire set. Browser Host separately enforces privileges and refuses substituted, extra, missing or symlinked resources.

Local admission also uses **provisional, unbenchmarked resource defaults**: 128 managed target records and 4,096 fill-operation records per Browser Host process; 128 DOM operation records on live tabs; 32 candidate frames per target selection; and 4,096 receiver fill tombstones per epoch. Exhaustion refuses new work, never evicts authorization evidence. Host target/operation records remain until host shutdown, including terminal records needed for replay safety; DOM records are reclaimed only when their actual tab is removed. A new host requires fresh management setup/enrollment and cannot delete or bypass the independent authority witness. These bounds are not measured capacity or production SLOs.

The fixed extension identity hook projects actual `MessageSender` tab/frame/document/origin metadata to the private Broker. Page/model arguments cannot supply it. Receiver-only bounded selection supports one visible safe form in the top document, a same-origin child, or an open Shadow DOM subtree; every ancestor must retain the exact approved origin. Hidden, offscreen, covered, ambiguous or transformed child frames, unsafe open roots and closed roots fail before input. Selection is read-only. Chrome requires the Broker to invoke one fixed no-argument isolated-world focus hook with a trusted user gesture before preparation; actual focus, active-element ancestry, overlap and document identity are rechecked before each effect. No generic caller-supplied evaluation is exposed. The Broker quiesces prior input/observation work before preparation and denies competing generic control. Receiver/content-script code alone gets transient credential bytes and checks permission before each effect. Long execution runs outside the controller's serial admission queue, preserving prompt cancellation/revocation.

The receiver's nonblocking observer correlates POST metadata by exact tab/frame, private pinned destination, operation window and request ID, respecting native-navigation versus AJAX document identity. It requests no bodies/headers and returns no destination paths to the host. A completed HTTP action acknowledges submission, not successful authentication. Form-data serialization alone cannot acknowledge a request. Missing, failed, ambiguous or mismatched evidence remains `SUBMISSION_UNKNOWN` when submission may have occurred; automatic replay is forbidden.

### Cleanup and release

| Receipt cleanup | Meaning | Broker behavior |
| --- | --- | --- |
| `not_required` | Known no input and no submit occurred. | May release a clean pre-input rejection. |
| `cleared` | Receiver confirmed its inserted DOM properties/attributes are empty. | Does not authorize arbitrary raw observations; page copies are not proven erased. |
| `document_destroyed` | The pinned document is confirmed gone. | Still verify owned-target disposition before reopening generic control. |
| `unconfirmed` | Clearing/destruction could not be established. | Withhold observation/input; quarantine/discard. Return `FILL_FAILED` unless submission uncertainty requires `SUBMISSION_UNKNOWN`. |

After possible input, raw DOM/AX/screenshot/Runtime results remain withheld even if a page copies values into text/title/console. A safe username acknowledgment retains that target solely for its chained receiver operation. Final success requires verified target discard. A close acknowledgment can precede actual tab removal. The Broker polls only valid presence metadata for a provisional maximum one-second monotonic confirmation window, bounding each lookup by the remaining window inside the unchanged six-second host request limit. Only verified absence succeeds; failed/malformed lookup, shutdown or persistent presence keeps quarantine. No credential effect is retried. Private `continuation_pending`/`target_destroyed` release metadata adds no model-facing fields and never means normal browsing resumed. Process-wide heap erasure, comprehensive page-memory redaction and ordinary hosted post-login continuity are not claimed.

This profile qualifies only recorded HTTP/browser mechanisms and owned fixtures. General non-HTTP transport containment, real hosted registration/observation/Shell isolation, production authority authentication and fresh real UserClient approval remain separate gates. Missing local enforcement fails before input; it never enables a plaintext or raw-CDP fallback.

## 13.9 Local managed discovery profile

The local native stack now wires receiver-only metadata search and opaque selection through our own `gbb-managed-discovery-v1` profile. This is a deliberate custom peer extension; stock Agent Access v0.11.0 discovery remains unavailable and receives no speculative profile probe. The public companion remains non-secret and unchanged. Historical unavailable statements in earlier proof rows describe their original non-discovery artifacts, not this later selected local profile.

Private owner management configures the actual paired fingerprint in the independent authority. Its default consent is false; ordinary commands, environment booleans and restored application rows cannot enable it. Independent atomic rolling 30-attempt/hour reservations persist across contexts, reopen and re-enrollment. Policy/attempt rows count toward the existing provisional 10,000-row total authority budget alongside connections, enrollments and fill witnesses. New allocation refuses at capacity, while exact retries and in-place owner opt-out remain available; unexpired attempts and irreversible evidence are not silently pruned. Fresh receiver-signed nonces bind short authority checks to full owner/connection/epoch/revision/operation/scope and original deadline. The authority transaction linearizes each check, with at most a five-second lease; opt-out immediately afterward does not promise impossible instantaneous revocation. Missing authority or expiry fails closed before public publication.

The receiver alone maps raw IDs to opaque references, retaining the original absolute lifetime of at most 300 seconds. Search publishes only the existing at-most-ten-item name/registrable-host projection. Known raw-ID echoes are rejected, private paths are removed, and every metadata disclosure/cache poll excludes all currently held or staged credential values inside the receiver, and the unchanged IPC/transport limits remain enforced. Selection nests the pinned upstream ID query in one correlated managed release and verifies exact item digest/origin/decision nonce. Different same-origin item references have different pending intents; exact retries reuse only their own pending handle.

The managed peer's explicit one-shot owner-fixture decision is scripted evidence, not proof of a physical human in Bitwarden. `production` and `fresh_approval_verified` remain false. Actual compiled-browser qualification and final combined gates are tracked in the [PR10 handoff](../archive/plan/pr10-discovery-module-handoff.md); component MV3 tests alone do not close them. [US-23](05-user-stories-acceptance.md#us-23-local-managed-metadata-discovery-and-exact-item-selection-p2-rc1-local-qualification), [the local managed decision](../adr/0025-local-managed-discovery-and-targeted-release.md) and [issue #26](https://github.com/salir-se/grokbot-bitwarden/issues/26) retain explicit consent and external approval/platform/distribution gates.
