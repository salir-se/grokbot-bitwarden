# ADR-023: Local receiver fill, fenced browser targets and independent effect witnesses

**Date**: 2026-12-02
**Status**: Proposed — local implementation authorized within PR-09; production activation remains gated
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The local sealed receiver/controller already requests approved sample items without placing credentials on the host interface. The next approved train slice must actually fill native and same-origin AJAX forms, preserve same-item multi-step workflows and survive lost receipts without duplicate submission. The canonical public tool requires `site`, defaults to `mode:"login"` and `submit:true`, and returns exactly `ok`, `submitted` and `fields_filled`. Earlier draft public stage/completion flags conflict with that schema and are not implemented aliases.

A restored application snapshot from before a fill can erase its local operation and possible-submission fields. Separately, clearing inserted input properties cannot prove that page handlers did not retain copies in text, title or JavaScript memory. Returning raw DOM, accessibility, screenshots or DevTools events after that cleanup would violate the receiver/host boundary.

Chrome supplies tab-scoped session network rules and metadata-only request observations. Those APIs do not retroactively control messages on an established WebSocket, and generated service-worker responses have network-stack limits. They therefore require a fresh owned browser profile, fencing before the first website navigation and browser-enforced restrictions on new workers/popups. They do not prove general browser information-flow containment. See the [declarative request documentation](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) and [request observation documentation](https://developer.chrome.com/docs/extensions/reference/api/webRequest).

## Decision Drivers

- **Opaque host interface:** credential values remain in the receiver/content-script boundary.
- **Restore safety:** application metadata rollback cannot erase independent possible effects.
- **Actual workflows:** native POST, delayed forms, same-origin AJAX and username/password stages need real HTTPS outcomes.
- **Observation safety:** neither input cleanup nor a successful HTTP response authorizes a raw page snapshot.
- **Prompt cancellation:** long execution must not hold the controller's serial admission queue.
- **Reviewable scope:** existing public schemas, production refusal and fresh-release approval remain intact.

## Considered Options

### Option 1: Receiver operations with independent witnesses and fenced disposable targets (Chosen)

- **Pros:** executable local workflow, no host credential delivery, conservative recovery and actual browser enforcement.
- **Cons:** stricter site compatibility, extra extension permissions and loss of normal agent browsing on affected targets.

### Option 2: Receiver input plus cleanup followed by ordinary raw observations

- **Pros:** simpler integration and immediate continuation in the same agent browser.
- **Cons:** page-retained copies can escape after fields are cleared; input cleanup alone does not establish safety.

### Option 3: Native POST only, with application-database intent

- **Pros:** fewer observer and browser-policy components.
- **Cons:** omits the approved AJAX workflow and loses irreversible evidence when the application snapshot is restored.

## Decision

We will use a strict metadata-only operation contract shared by the authority, controller, receiver and Broker. A receiver-signed prepared operation binds the authenticated context, entry, wire request, original expiry, exact tab/document/frame/origin and submit intent. The controller commits an application operation before dispatch; the independent authority commits its own witness before signing a short permit. The receiver verifies that permit and checks its live lease, original deadline, target and cancellation before each effect. Duplicate operation IDs return a retained receipt, never another effect.

The authority retains the pending witness across application restoration. Only a verified receiver no-effect receipt permits another attempt. Only a clean acknowledged username stage permits an exact predecessor-linked password stage under the same item and deadline. Completion, uncertainty and revocation cannot authorize another stage. The existing provisional authority row cap includes these witnesses and refuses new work rather than silently deleting them.

We will pin the complete artifact resource set and independently validate its privileges. Fill builds have selected HTTPS host matches and exactly `tabs`, `webNavigation`, `declarativeNetRequest` and nonblocking `webRequest` permissions. Management creates a fresh blank target, installs and verifies exact-origin session rules plus additive response CSP before navigation, and binds actual Chrome identities from extension `MessageSender` metadata. The CSP restricts workers, connections, form destinations and popups; it supplements tab-scoped network rules rather than replacing them. [CSP defines those response policies and sandbox controls](https://www.w3.org/TR/CSP3/).

The fill-enabled request boundary refreshes its live owned target and compares the requested exact origin before any peer credential request or approval. Off-target prompt injection receives `HOST_MISMATCH`; stale/unowned/busy targets fail closed. Epoch and cancellation are rechecked after the lookup. The original non-fill capability proof keeps its separate contract.

The receiver alone observes bounded POST request metadata to acknowledge native/AJAX submission. It does not intercept request bodies/headers or expose destination paths to the host. Missing, ambiguous, failed or mismatched evidence remains uncertain. `submitted:true` does not mean signed in.

After possible input, the Broker keeps raw observation and generic input channels withheld. A clean username receipt may retain the same fenced target solely for its chained receiver password operation. Final completion requires verified target discard; uncertain destruction remains quarantined. Chrome may acknowledge closure before its tabs API exposes removal. Local confirmation therefore polls valid presence under a provisional one-second monotonic window within the existing six-second request bound, bounding every lookup by remaining time. Acknowledgment alone never authorizes release; lookup failure/malformed data or presence after that window stays quarantined. This is a local default, not a measured platform SLO. This qualifies local submission and exclusion, not normal Grok Bot browsing continuity after sign-in. Process-wide heap erasure is not claimed.

## Consequences

### Positive Consequences

- Application rollback cannot erase the separate pre-effect witness or manufacture a new permit.
- Native/AJAX acknowledgment is tested against actual HTTPS counters rather than serialized form data alone.
- Receiver-only input and post-input target withholding avoid host-side secret redaction.

### Negative Consequences

- Fresh profiles/targets and enforced CSP exclude sites requiring incompatible workers, popups or cross-origin flows.
- Final target discard prevents claiming the local agent continues normal authenticated browsing in that document. A hosted continuation design still needs separate platform qualification.
- Browser rules and tests do not establish protection from a malicious same-UID/root host, arbitrary non-HTTP transports or unqualified browser versions.

### Neutral Consequences

- The independent authority stores bounded identifiers, digests and signed metadata only; no credential payload persistence is added.
- TOTP/password creation remain unavailable P2 capabilities. No AppImage setup or production activation is introduced.

## Implementation Requirements

### Immediate Tasks

- [x] Integrate actual compiled authority/controller/Browser Host with HTTPS native, AJAX and multi-step outcomes.
- [x] Prove cancellation, original TTL, stale-document refusal, deduplicated receipts and application restoration against retained independent evidence.
- [x] Prove quiescence, echo/title/console observation exclusion, enforced new-worker/popup restrictions and verified final discard.
- [ ] Run independent review and complete local gates/normal hooks before publication of the implementation branch.

### Future Considerations

- [ ] Qualify real Grok Bot registration, browser/Shell namespace isolation, safe post-login continuation and real fresh UserClient approval.
- [ ] Qualify browser/API upgrades and separately authorize production activation and binary publication.

## Related Decisions

- [Private browser control isolation](0008-browser-cdp-control-plane-isolation.md) keeps generic tools outside the receiver control plane.
- [Extension-backed approved-item autofill](0016-extension-backed-approved-item-autofill.md) establishes the receiver as credential owner.
- [Independent enrollment and live leases](0020-independent-receiver-enrollment-and-live-leases.md) supplies the external authority and short receiver-use permission.
- [Standalone runtime distribution](0022-standalone-runtime-distribution-policy.md) governs publication separately from local compilation.

## References

- [Canonical fill schema](../../schemas/fill-credential.schema.json)
- [Extension profile](../spec/13-extension-autofill-profile.md)
- [PR train](../plan/pr-train-roadmap.md)
- [Chrome declarativeNetRequest](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
- [Chrome webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest)
- [W3C Content Security Policy Level 3](https://www.w3.org/TR/CSP3/)
