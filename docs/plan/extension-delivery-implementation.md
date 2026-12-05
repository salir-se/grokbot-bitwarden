# Extension delivery implementation checkpoint

Updated: 2026-12-05. Branch: `codex/secure-extension-delivery`.

The owner approved implementation and staging qualification. The owner UI, private hosted channel and trusted installable receiver are now wired under `APP_ENV=staging`; the [staging transport proposal](../adr/0042-staging-hosted-owner-extension-transport.md) records this profile. Component execution, composed Docker execution, deployed staging and the physical-phone/Grok journey require separate revision-bound evidence. The stronger native protected profile and production activation remain independently gated.

| Deliverable | Files / boundary | Evidence and state |
| --- | --- | --- |
| Staging hosted control path | `common/src/hosted-delivery.ts`, room-owned Hub, owner UI and hosted receiver | Typed public/private channel, single-code bounded enrollment, per-fill local consent and signed ciphertext; local hosted Docker composition is a separate command, with deployed evidence bound to its actual revision |
| Encrypted binding and receiver replay protection | `common/src/extension-delivery.ts` | Real HPKE/signature tests; exact target/role/source/epoch, expiry, replay and revocation refusals |
| Source cancellation and selected-item sealing | `mcp-plugin/pairing-app/unlock/controller.ts` | Generation fences around asynchronous work; selected-field HPKE API; regression tests |
| Owner-only enrollment and release authority | `mcp-plugin/pairing-app/hosted-owner.ts` and `delivery.ts` | Automatic code-derived receiver pin, public-only per-revision receipt continuity and owner UI wiring; fresh saved-URI-policy selected-item Allow, operation-bound release and lock/transport cancellation |
| Receiver/TOTP and bounded input result | `browser-receiver/src/extension-fill.ts` | Receiver-local TOTP from validated seeds/URIs; counter-expiry, recipient/origin and replay refusals; real Vaultwarden signed actor/MCP proof with explicit local broker/journal fixtures. Protected native host qualification remains separate; hosted network and deployed staging evidence must identify the actual tested environment |
| Trusted ordinary-browser qualification | `browser-receiver/src/trusted-extension-fill.ts`, `trusted-fields.ts`, Docker journey | Real source controller in owner Docker Chrome, encrypted Vaultwarden sync, signed recipient delivery to agent Docker Chrome, HTTP MCP metadata, SQLite retries and independent username/password/TOTP website acceptance. Scripted owner decisions and local fixture principal; not hosted activation |
| Actual field targeting | `browser-receiver/src/dom-engine.ts` | Real HTTPS Chromium username/password/TOTP input and unsafe-target tests; page-observer test demonstrates remaining confidentiality boundary |
| Installable receiver | `browser-receiver/build-hosted.ts` and hosted sources | Trusted hosted artifact with scoped popup/receiver WebSocket, tabs/webNavigation and HTTPS content scripts; local load/transport tests and byte receipts, not marketplace/Grok installation proof |
| MCP and private actor coordinator | `mcp-plugin/src/extension-fill.ts`, `extension-coordinator.ts` | Scoped authenticated context, private port, journal contract and encrypted actor-composition integration tests; no deployed host adapter |
| Website passkeys | `browser-receiver/src/passkey-capabilities.ts` | Local Chrome attach/detach proof; signer and Grok coexistence unqualified; [design](../architecture/website-passkeys.md) |
| Web UI | install page and `pairing-page.ts` | Owner-supplied skill v2.3.2 and Bitwarden references; desktop/mobile render, keyboard, copy, overflow and actual-browser checks |

## Resume order

1. Qualify the wired staging owner page and receiver at their actual deployed revision using the owner's selected trusted-agent-browser model. This boundary excludes credentials from our MCP responses and diagnostics while trusting the agent runtime and destination page; it does not require defeating every privileged browser observation tool. Keep the stronger protected-host profile separate. See the [explicit trust and Docker qualification decision](../adr/0041-trusted-agent-browser-docker-qualification.md).
2. Exercise owner-confirmed enrollment and live encrypted transport, including local item selection, fresh Allow/Deny and generation cancellation. The current connection-scoped staging control plane is not proof of production Grok account identity. Do not treat a server approval record as proof of owner intent, or private test facades as deployed transport.
3. Implement the production port and durable operation journal, including process restart, lost acknowledgment, concurrent idempotency, and recovery evidence. The Docker suite's HTTP MCP principal and SQLite journal are explicit local fixtures, not a claim about Grok identities.
4. Extend exact field handles to cross-origin frame chains only after owner-visible origin policy and real parent visibility proofs exist; same-origin nested frames and open shadows are qualified locally. Preserve source/epoch/document fences at each effect.
5. Qualify the distribution artifact, Chrome Web Store install/update/coexistence, and then the separate passkey signer. Do not claim that public npm's older extension scaffold is this hosted artifact.

## Local commands

```bash
bun run build:hosted-extension
bun run build:pairing-app
bun run test:docker-vault
bun run format
bun run verify
```

The hosted artifact is written under `.output/hosted-extension/`. It truthfully reports protected filling unavailable. The Docker command creates only disposable accounts and containers. This checkpoint does not itself authorize Chrome Web Store submission or production activation; staging deployment authorization is tracked separately.


Account-card refinement: local login immediately transitions to Disconnect and reveals access controls; Disconnect clears source keys and shared account/binding/approval state and returns to login. A persisted account revision fences stale tabs and hibernation, and queued reset intent survives reconnect. First verification now starts automatically and remains inline; no extra Lock or Connect action is shown.

## Isolated test and evidence map

Start with the [independently runnable test matrix](../architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first). `bun run test:docker-vault` retains the private actor/driver qualification; `bun scripts/docker-vault-journey.ts --hosted` composes the actual owner page, local Worker/DO and receiver transport with a real disposable vault. Neither command alone proves the deployed staging or physical-phone/Grok journey. Report fixture/backend boundaries and exact revisions instead of promoting a mock-page success into public website support.

The hosted runner also accepts `GBB_HOSTED_SERVICE_URL=https://gbb.salir.one` and a required exact `GBB_VERIFY_SHA` to exercise deployed control transport and downloaded ZIP/receipt bytes. Its vault upstream remains a browser-local adapter to disposable real Vaultwarden; it does not prove Bitwarden Cloud or physical-phone/Grok use. Retain bounded terminal receipt metadata, especially `input_unknown`, without replaying a possibly completed input.
