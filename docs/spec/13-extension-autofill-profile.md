# 13. Extension-backed approved-item autofill

**Revision:** DRAFT v4, 2026-12-02. **Direction:** requested by the user; implementation contracts and activation evidence remain proposed. This profile replaces the v3 raw-CDP password-typing baseline. The [new architecture decision](../adr/0016-extension-backed-approved-item-autofill.md) records the affected decisions and alternatives. Existing runtime stubs are not an implementation of this profile.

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

**Multi-step clarification:** one fresh approval releases one item for one origin-bound login workflow. `complete:false` may retain that already released item for username/password stages of the same workflow under its original absolute TTL; it never creates standing permission to fetch it again. Each distinct input operation is single-dispatch, and each new credential release requires a fresh approval. TOTP and password creation remain P2; neither is silently removed nor imported as a 30-day approval cache.

## 13.5 Delivery and activation evidence

The [revised PR train](../plan/pr-train-roadmap.md) puts a bounded capability/protocol proof before implementing the receiver and extension fill. Keep completed/open core PRs; their primitives remain useful. Build sample fixtures and contract tests now. A supported upstream API and a reviewed project-owned receiver are alternatives; lack of an upstream delivery date must not cause undocumented fallback or prevent sample-only development.

Gate A needs real hosted-browser installation, coexistence with required agent extensions, private worker control, update/restart behavior and platform-owned integration access. Gate B needs fresh approval enforcement, artifact/channel identity, canary and race/observation tests. Gate C needs external key authority, revocation/recovery, region and privacy/retention evidence. None is closed by binary inspection, Bell's tests, an extension upload ID, a local synthetic extension or the current MCP companion.


## 13.6 PR-08a capability evidence and unavailable production surfaces

The [local MV3 proof](../../packages/browser-receiver/README.md) supplies a browser-safe shared-codec subpath and a buildable synthetic-only receiver. Its private operations are proof-scoped implementations of request/status/revoke, not stock Bitwarden extension APIs or model-facing schema additions. One user/connection owns the transport epoch; per-request conversation/agent/browser contexts are independent. Terminal receipt history is bounded and reclaimed without consuming live grants; unknown or evicted handles expose no metadata.

| Capability | Local proof evidence | Still unavailable / required |
| --- | --- | --- |
| Browser runtime | Real Chromium service worker runs pinned Noise/CBOR without Bun, Buffer or process. | Managed Grok Bot runtime/install/update/coexistence and complete browser engine compatibility. |
| Opaque request/status | Real relay Worker/DO plus synthetic UserClient exchange encrypted sample items; controller receives handles/state/expiry only. | Fresh human approval in a real UserClient, production request policies, full provider orchestration and revision/outbox integration. |
| Ownership and lifetime | User/connection transport, independent conversation/agent/browser grants, absolute TTL, replay/late-response and stale-epoch guards. | Production lease/partition and subcontext recovery integrated with host metadata authority. |
| Worker replacement | Actual ServiceWorker stop/start invalidates old handles/epoch, followed by a fresh encrypted request. | Natural idle suspension, managed update/recovery and deployed runtime assurance. |
| Tab identity | Owned extension page's numeric Chrome tab ID is observed through Chrome APIs and differs from its CDP target ID. | Real form document/frame binding and browser observation exclusion. |
| Key/bootstrap profile | Published synthetic keys are created inside receiver/fake UserClient, never accepted as controller command arguments. Production profile always refused. | Reviewed external-authority key-delivery protocol, secure real PSK ingress and receiver-bound custody. Public fixtures are not secrets or authority. |
| Channel/artifact | Local build receipt and private inherited DevTools pipe with a fixed JSON command facade. | Signed/managed artifact attestation and host/agent namespace isolation. Trusted host DevTools power remains; this is not cryptographic confidentiality from that host. |
| Fill and discovery | Both explicitly unavailable. | PR-09 input/cleanup/observation proof; P2 discovery/create/TOTP capabilities remain in their original phases. |

No existing activation gate is closed solely by this proof. Real credentials cannot be supplied through the proof command contract, and no raw host typing/full-vault fallback is enabled. The next protocol qualification is a reviewed external-authority receiver bootstrap in PR-08, followed by observation-safe input in PR-09; [ADR-017](../adr/0017-local-mv3-receiver-capability-proof.md) records the bounded choice.
