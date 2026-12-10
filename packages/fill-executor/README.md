# `@salir/gbb-fill-executor`

Functional **local opaque host controller**, with separately supervised Browser Host mode and receiver-only local fill orchestration. The receiver owns Agent Access `RemoteClient`, live keys and transient items. The controller reserves requests/operations, commits metadata/checkpoints and returns opaque grants/bounded receipts; it has no credential accessor or raw password-typing API. The old plaintext `FillBackend` stub is removed. Every production profile remains refused; local HTTP/browser proof does not qualify hosted Grok Bot continuation.

## Responsibilities

- Run the opaque host controller (`src/controller.ts`): reserve requests and operations, commit metadata and checkpoints, and return opaque grants and bounded receipts. It has no credential accessor.
- Run the separately supervised Browser Host (`src/browser-host.ts`, `src/chromium-pipe.ts`): verify the receiver artifact, launch Chromium over a private pipe and expose only a fixed command facade.
- Talk to the independent [key authority](../key-authority/README.md) and the receiver through bounded private channels (`src/clients.ts`, `src/private-ipc.ts`), and ship as standalone binaries (`src/cli.ts`, `build.ts`).

## Architecture overview (C4 container view)

```mermaid
flowchart LR
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef cont fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF
  M["[Person/System] Independent trusted supervisor\nSeparate management pipes"]:::ext
  subgraph FE["packages/fill-executor"]
    C["[Container] Opaque controller process\nIntent, context, state and outbox"]:::cont
    B["[Container] Browser Host process\nArtifact/owner pin and private Chromium pipe"]:::cont
  end
  A["[Container] Key authority process\npackages/key-authority, independent ledger"]:::ext
  D[("[Container] Application SQLite\nDiagnostic metadata only")]:::cont
  E["[Container] MV3 receiver\npackages/browser-receiver, transient items"]:::ext
  R["[Container] Local Worker/DO relay\npackages/ap-relay"]:::ext
  U["[System] Sample UserClient\nPairing material held outside controller"]:::ext
  M --> A
  M --> B
  M --> C
  C -->|"Bounded authenticated Unix commands"| B
  C <-->|"Signed sealed capsules, leases and checkpoints"| A
  C --> D
  B -->|"Fixed private command facade"| E
  E <-->|"Pinned authenticated Noise ciphertext"| R
  R <-->|"Opaque frames"| U
```

One user/connection owns one transport epoch. Trusted management creates independent conversation/agent/browser contexts; ordinary requests use their opaque context reference. Grants and notifications check the full tuple. GRANTED projection also checks the trusted receiver approval/identity/original-expiry witness after the final awaited read and rechecks the deadline immediately before return; application writes cannot create or extend approval. Confirmed cancellation of one context does not rotate another context's transport. Context/grant fences commit before remote teardown; uncertain cancellation reports cleanup pending and fences the whole local connection/stops renewal, preserving possible submission as terminal uncertainty. Receiver readiness requires independently committed checkpoint acknowledgment plus a live lease of at most five seconds. The controller renews every two seconds; receiver monotonic expiry fences controller/authority loss. An application backup cannot recreate authority keys or authorize a pointer by itself.

`src/controller.ts` implements connect/request/status/events/ackEvent/cancel/fill/disconnect. Ordinary fill takes `{operation:"fill",context_ref,input:{entry_id,site,mode?,submit?}}`, preserves canonical defaults/output, and supports only `login` on an independently verified fill-enabled local artifact. Default non-fill artifacts and P2 modes remain unavailable. Long fill execution does not hold the serial admission queue; cancellation/revocation fences before subsequent effects. Request reservation persists the actual epoch/context-derived wire UUID; callers cannot select another context's correlation. Terminal decisions stop polling. Orphaned state/outbox recovery preserves independent possible-submission evidence even when appDB is restored from before fill. Duplicate pending requests reuse their handle; the existing explicit-denial/one-use owner retry/pause policy is unchanged.

`src/browser-host.ts` verifies the complete artifact digest/resource set and independently restricted manifest before Chromium starts. Management alone obtains offers and creates fresh targets with pre-navigation network/CSP fences and actual extension sender identity. Ordinary callers cannot select roots, recipients, targets, arbitrary JavaScript or CDP methods. Fill-enabled credential requests must first match the refreshed live owned target’s exact origin; mismatch returns `HOST_MISMATCH` before any peer request/approval, with epoch/cancel checks across the metadata lookup. The socket uses private bearer/process-instance binding, owner/epoch checks, an 8-KiB streamed command limit and at most 16 pending operations. The Broker quiesces prior input/observations before fill; after possible input it never reopens raw DOM/AX/screenshot/Runtime merely because fields were cleared. A username continuation remains fenced; final completion requires verified target discard. Close acknowledgment does not prove tab removal: a provisional one-second monotonic absence-confirmation window polls only valid presence metadata, with each lookup bounded by remaining time. Actual absence completes discard; failed/malformed lookup or persistent presence remains quarantined. Five-second normal Chromium and six-second host request bounds retain conservative uncertain-delivery handling.

Unix permissions and bearer capabilities do not prove peer UID or protect against the same UID/root. The Browser Host retains privileged DevTools power, so this is not cryptographic confidentiality from that host or proof of isolation from Grok Bot agent Shell. Production mTLS/platform attestation, authenticated authority identities, real PSK ingress and fresh human approval remain gates. No synthetic, raw host typing, CLI-stdout or full-vault fallback exists.

## Build and local process contract

```bash
bun run packages/fill-executor/build.ts
packages/fill-executor/dist/gbb-controller --help
```

The standalone binary embeds the canonical immutable migration SQL; it can run from empty scratch without system Bun or source files. Local compilation does not authorize redistribution of the embedded Bun runtime: its full license inventory/distribution policy is a separate release gate.

A trusted supervisor launches `start` or `browser-host` with `--local --state-dir <private-dir> --socket <private-socket>`, supplying inherited read FD 3 and write FD 4. Management uses bounded sequential NDJSON with integer request `id`. The first operation is `configure`; unsupported production environments, existing sockets, unsafe directories and unknown configuration fields fail closed. There is no account-connecting command that silently selects a fixture key.

- Controller configuration: `profile`, `user_id`, `connection_id`, `enrollment_ref`, `artifact_sha256`, public `authority:{socket,configuration}` and opaque `broker:{socket,token,host_instance_id}`. Private configuration contains no PSK or live session key.
- Browser Host configuration: extension/profile paths, artifact SHA, authority ID, fixed user/connection and Chromium path. Only its management pipe supports `prepareEnrollment`.
- Controller management: `openContext`, `authorizeRetry`, `resumeRequests`, `shutdown`. These are trusted-owner/local supervisor operations, never model-facing authorization claims.
- Controller ordinary POST `/command`: bearer capability, exact `{controller_instance_id,command}`. Browser Host uses exact `{host_instance_id,command}`. Only allow-listed metadata operations are accepted.
- Separate compiled `status` and `shutdown` clients take `--local --socket <path>` and receive their access capability through inherited FD 3, not argv/stdout. Readiness stdout contains fixed role metadata; management capabilities go only to FD 4.

The independent [key authority](../key-authority/README.md) has its own management/ledger/root. Application SQLite contains only request, state, audit/outbox and additive `receiver_session` metadata. Disconnect durably revokes locally before remote cleanup; unresolved cleanup remains explicit. Abrupt crashes may leave a Unix socket path: remove it only after independently confirming its owning process is gone; ordinary startup does not replace an existing socket.

## How it is tested

```bash
bun test packages/fill-executor
bun test packages/fill-executor/test/native-journey.integration.test.ts
bun run format
bun run verify
bun run audit
```

The required native outcome compiles actual authority/controller/Browser Host binaries and runs them as separate processes with empty PATH against actual Chromium and Wrangler/workerd. It proves randomized bootstrap, approve/deny/cancel, real lease expiry after controller crash, independent enrollment and same-Noise recovery, old response rejection, unavailable fill and disconnect. It scans ordinary IPC/logs/application SQLite for sample credentials, raw item identifiers and PSK. Child outcome evidence is distinct from in-process coverage. Deterministic tests exercise grant TTL, checkpoint loss, owner/epoch/replay negatives, denial policy and remote cleanup outage. Browser tests require Chromium and do not silently skip.

The [compiled HTTPS fill test](test/native-fill.integration.test.ts) runs actual standalone authority/controller/Browser Host roles, real Worker relay and SPKI-trusted TLS browser forms. It checks native/AJAX/delayed/multi-step input, delayed child-frame receiver readiness before target selection, submit:false, signature refusal, lost receipts and an app snapshot restored from before the operation; public and private host wire/log/app-file captures exclude randomized canaries. These child outcomes do not inflate in-process source coverage. No local test establishes real UserClient fresh approval, hosted Grok Bot behavior, natural suspension, general non-HTTP containment, ordinary post-login observation continuity or successful website authentication. See the [local fill profile](../../docs/spec/13-extension-autofill-profile.md#138-local-fill-operation-profile) and [decision](../../docs/adr/0023-local-receiver-fill-and-independent-effect-witness.md).

The [local fill profile](../../docs/spec/13-extension-autofill-profile.md#138-local-fill-operation-profile) records provisional target/operation admission caps and their retention semantics. Exhaustion fails closed; restarting the host does not erase the independent authority witness.

## Local managed discovery

The ordinary controller `search` command takes an authenticated `context_ref` and canonical search input. It returns only the existing bounded public item projection. `request` accepts an `item_ref`; only the receiver resolves it. The controller forwards signed metadata challenges to the independent authority, commits transport checkpoints and refuses unknown policy/quota support. It never accepts a caller opt-in boolean or receives raw vault IDs. The Browser Host validates each new command/reply rather than opening a generic control path; selected releases require the same live management-owned exact-origin target admission as ordinary credential requests.

The custom managed profile is sent only after private owner configuration. Missing/stock support remains `FEATURE_UNAVAILABLE`; configured opt-out returns `FEATURE_DISABLED`. The separate public MCP companion is unchanged. The [compiled discovery outcome](test/native-discovery.integration.test.ts) combines real standalone roles, encrypted managed peer, authority and HTTPS filling; its qualification status and remaining external gates are recorded in the [handoff](../../docs/archive/plan/pr10-discovery-module-handoff.md). Scripted peer decisions keep production and verified-human-approval capabilities false.

## Test execution and timings

Controller timing tests inject monotonic time, polling delay and renewal scheduling; production defaults remain unchanged. Real broker cases share only the relay lifecycle and immutable compiled executables, with fresh authorities, keys, ledgers and browser profiles per broker fixture. Native matrix cases retain one owned stack but use fresh contexts/targets/grants; destructive restore has a separate stack. Run `bun run test:integration`, `bun run test:browser`, `bun run test:security` and `bun run test:chaos` for their execution layers; `bun run test` preserves complete coverage. Every result above 100 ms is recorded under `.output/test-performance/`.

Compiled test caches are owned and removed by the outer runner. Direct `bun test` calls use explicit per-file `afterAll` cleanup; process-exit listeners do not run in Bun test.
