# ADR-008: Box Browser CDP Control-Plane Isolation from Agent Shell

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

ADR-002 adopts an isolated Fill Executor (F1) that receives approved credentials over Bitwarden Agent Access and injects them into the box browser's active sign-in form using Chrome DevTools Protocol (CDP) (`Input.insertText` / content script). The specification's Assumption A-1, Security Requirement SEC-3, and Security Invariant INV-2 mandate that the agent's Shell and file tools cannot read Fill Executor memory, environment variables, `/proc`, or `ptrace` the executor process.

However, the v2 security audit identified a **critical architectural bypass (G-09)**: in typical sandboxed browser containers ("box browser"), Chrome/Chromium exposes its CDP debugging endpoint on `localhost:9222` (or a shared container socket) inside the **same network and PID namespace** where the agent's Shell tool executes. Even if the Fill Executor runs in a completely separate host-side process, an agent (or prompt-injected command running in the agent Shell) that can reach `localhost:9222` or the browser's `/proc/<pid>` can attach `Runtime.evaluate`, `Page.addScriptToEvaluateOnNewDocument`, or DOM `input` event listeners **before** calling `FillCredential`, capturing the plaintext password as the Fill Executor types it into the page.

Without isolating the browser's CDP control plane from the agent Shell, ADR-002's zero-plaintext-to-model guarantee (D1 / SEC-1 / INV-2) is broken by design. This ADR establishes the mandatory browser-isolation architecture that gates shipping ADR-002 F1.

## Decision Drivers

- **Zero Plaintext to Model (D1 / SEC-1 / INV-2)**: Prevent any agent tool (`Shell`, file read, `computerUse`) from intercepting credentials during or prior to `FillCredential`.
- **Hard Release Gate for ADR-002 (A-1 / G-09)**: ADR-002 F1 cannot ship unless CDP isolation is architecturally enforced and verified by automated penetration tests (`T-SEC-05`, `T-SEC-05b`).
- **Preserve `computerUse` Functionality**: The `computerUse` subagent must still be able to navigate, click, type non-secret text, and inspect screenshots/DOM snapshots (with masking activated before input and retained for residual values per SEC-8 / INV-9).
- **Defense-in-Depth**: Isolate both network/socket reachability (`localhost:9222`) and OS-level process/filesystem access (`/proc/<browser_pid>`, browser profile/cookies).
- **Minimal Latency Impact (NFR-2)**: Browser control-plane proxying must keep `FillCredential` within p95 <= 4 s.

## Considered Options

### Option 1: Host-Isolated Browser & CDP Unix Socket with Filtered `computerUse` Broker (Chosen)
- **Pros**: Completely removes CDP ports/sockets, browser `/proc`, and browser profile directories from the agent Shell's network, PID, and mount namespaces; Fill Executor connects directly to the host-only CDP Unix domain socket; `computerUse` interacts exclusively through a filtered RPC broker that enforces pre-input and residual-value masking (INV-9) and blocks `Runtime.evaluate`/listener injection on sensitive inputs; OS-enforced boundary verifiable by `T-SEC-05b`.
- **Cons**: Requires container/sandbox orchestration changes in the box runtime (separate network/PID namespace or host-side browser container); adds a thin filtered broker hop for `computerUse` actions.

### Option 2: Keep Browser Inside Agent Container with CDP Authentication Token
- **Pros**: Simpler container topology; no namespace split required.
- **Cons**: Fails against local OS access — if the browser runs in the agent's container/UID namespace, the agent Shell can read the CDP token from `/proc/<browser_pid>/cmdline`, inspect browser memory/profile, or load a malicious extension. Does not satisfy INV-2.

### Option 3: Rely Solely on Fill Executor Process Isolation (Leave `localhost:9222` Open)
- **Pros**: Zero changes to existing box browser deployment.
- **Cons**: Leaves Critical vulnerability G-09 wide open — any Shell command can attach to `localhost:9222` and steal plaintext passwords on `FillCredential`. Violates SEC-3 and INV-2; disqualified.

## Decision

We will **isolate the box browser and its CDP control plane completely from the agent Shell's network, PID, and filesystem namespaces**, exposing CDP exclusively to the isolated Fill Executor (ADR-002) over a host-only Unix domain socket (or isolated management network namespace).

The sandbox topology enforces three strict boundaries:
1. **No Agent Reachability to CDP or Browser Process**: The agent Shell container has **zero** route to the CDP port/socket (no `localhost:9222` listener in the agent network namespace), no visibility into the browser's PID namespace (`/proc/<browser_pid>`), and no mount access to the browser's user-data/profile directory.
2. **Filtered `computerUse` Broker**: The `computerUse` subagent interacts with the browser strictly through a restricted screenshot/input RPC broker that never exposes raw CDP (`Runtime.evaluate`, `Page.addScriptToEvaluateOnNewDocument`, `Debugger`, `Network.getResponseBody`) to the agent and activates password/username masking before `FillCredential` input and retains it while values remain, including `submit:false` and failed submission. Password/TOTP values are stripped permanently from DOM/accessibility snapshots; post-submit website-reflected usernames follow the explicit G-10 exception. The broker serializes browser-target operations and disallows navigation/focus changes during secret input.
3. **Mandatory Automated Verification (`T-SEC-05` & `T-SEC-05b`)**: CI and release gating must run automated exploit tests from inside the agent Shell attempting to (a) connect to CDP TCP ports and Unix sockets, (b) read Fill Executor or browser `/proc` memory/env/profile files, and (c) inject DOM input listeners into the active tab prior to `FillCredential`. Every attempt must fail.

```text
+-----------------------------------+      +----------------------------------------+
| Agent Sandbox (Untrusted)         |      | Isolated Host / Control Plane          |
|  - LLM / Shell / File Tools       |      |  - Fill Executor (UID_FE, PR_SET_DUMP) |
|  - NO CDP port/socket             |      |       | (host-only CDP Unix socket)    |
|  - NO browser /proc or profile    |      |       v                                |
|  - computerUse ---> Filtered RPC -+----->|  - Box Browser (UID_BR, isolated net)  |
+-----------------------------------+      +----------------------------------------+
```

## Consequences

### Positive Consequences
- **Closes Critical Vulnerability G-09**: Prevents Shell-to-CDP credential interception, making ADR-002's zero-plaintext-to-model guarantee enforceable in practice.
- **Protects Both Providers**: Hardens the box browser against session-cookie and DOM exfiltration for 1Password and Grok Bot Vault as well as Bitwarden.
- **Deterministic Security Gate**: `T-SEC-05b` provides an objective, repeatable pass/fail verification before enabling `credential_provider_bitwarden`.

### Negative Consequences
- **Sandbox Infrastructure Complexity**: Splitting the browser and agent Shell into separate PID/network/mount namespaces requires engineering changes to Grok Bot's box runtime before MVP launch.
- **Debugging Friction**: Developers cannot attach directly to `localhost:9222` from inside an agent Shell session when troubleshooting browser automation issues.

### Neutral Consequences
- **Prerequisite for ADR-002 F1 Only**: If Bitwarden eventually ships native extension autofill (ADR-002 F2, `#167`), CDP isolation remains good defense-in-depth for session cookies and `Vault` fills even though plaintext no longer transits CDP.
- **Local Unauthenticated CDP Classified as HOLD**: Exposing `localhost:9222` inside an agent-accessible container is permanently disallowed.

## Implementation Requirements

### Immediate Tasks
- [ ] Audit current box browser deployment to confirm how CDP and browser processes are currently isolated from the agent Shell (validate A-1).
- [ ] Move box browser into an isolated PID/network/mount namespace with CDP bound exclusively to a host-only Unix domain socket accessible only by the Fill Executor UID.
- [ ] Ensure `computerUse` communicates solely through a filtered RPC broker that enforces pre-input and residual-value masking (SEC-8, INV-9) and blocks raw CDP access.
- [ ] Implement and gate CI on security tests `T-SEC-05` (Fill Executor isolation) and `T-SEC-05b` (CDP/browser isolation from agent Shell).

### Future Considerations
- [ ] Extend automated isolation checks (`T-SEC-05b`) to any future browser engines or mobile emulators added to the box runtime.

## Related Decisions

- **ADR-002**: Isolated Fill Executor Behind FillBackend Interface - Depends directly on this ADR as a hard launch gate for F1.
- **ADR-009**: Multi-Provider `CredentialProvider` Abstraction - Benefits from hardened browser isolation across all credential providers (`bitwarden`, `onepassword`, and Vault).

## References

- [Spec Pack: `11-gap-analysis-and-research.md` (G-09: Box Browser CDP Isolation Threat)](../spec/11-gap-analysis-and-research.md)
- [Spec Pack: `04-requirements.md` (SEC-3, SEC-8) and `07-architecture.md` (INV-2, INV-9)](../spec/07-architecture.md)
- [Spec Pack: `README.md` (Assumption A-1)](../spec/README.md)

---

*Establishes strict namespace and socket isolation of the box browser's CDP control plane from the agent Shell as a mandatory security gate for shipping the Fill Executor.*
