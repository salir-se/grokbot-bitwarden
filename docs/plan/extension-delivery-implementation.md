# Extension delivery implementation checkpoint

Updated: 2026-12-05. Branch: `codex/secure-extension-delivery`, rebased on `f5577d4`.

The owner approved the roadmap before implementation. This checkpoint distinguishes functional local components from the requested operational Grok Bot journey. The latter is **incomplete and not activated**. See [the delivery decision](../adr/0038-owner-signed-extension-delivery.md).

| Deliverable | Files / boundary | Evidence and state |
| --- | --- | --- |
| Encrypted binding and receiver replay protection | `common/src/extension-delivery.ts` | Real HPKE/signature tests; exact target/role/source/epoch, expiry, replay and revocation refusals |
| Source cancellation and selected-item sealing | `mcp-plugin/pairing-app/unlock/controller.ts` | Generation fences around asynchronous work; selected-field HPKE API; regression tests |
| Owner-only enrollment and release authority | `mcp-plugin/pairing-app/delivery.ts` | Full receiver-offer fingerprint; consumed local item approval; not wired into deployed page UI/transport |
| Receiver/TOTP and bounded input result | `browser-receiver/src/extension-fill.ts` | Receiver-local TOTP from validated seeds/URIs; counter-expiry, recipient/origin and replay refusals; real Vaultwarden signed actor/MCP proof with explicit local broker/journal fixtures. Live hosted transport remains unqualified |
| Trusted ordinary-browser qualification | `browser-receiver/src/trusted-extension-fill.ts`, `trusted-fields.ts`, Docker journey | Real source controller in owner Docker Chrome, encrypted Vaultwarden sync, signed recipient delivery to agent Docker Chrome, HTTP MCP metadata, SQLite retries and independent username/password/TOTP website acceptance. Scripted owner decisions and local fixture principal; not hosted activation |
| Actual field targeting | `browser-receiver/src/dom-engine.ts` | Real HTTPS Chromium username/password/TOTP input and unsafe-target tests; page-observer test demonstrates remaining confidentiality boundary |
| Installable receiver | `browser-receiver/build-hosted.ts` and hosted sources | Real Chrome action-popup/restart tests; public offer/reset only; no public bind/fill/network ingress |
| MCP and private actor coordinator | `mcp-plugin/src/extension-fill.ts`, `extension-coordinator.ts` | Scoped authenticated context, private port, journal contract and encrypted actor-composition integration tests; no deployed host adapter |
| Website passkeys | `browser-receiver/src/passkey-capabilities.ts` | Local Chrome attach/detach proof; signer and Grok coexistence unqualified; [design](../architecture/website-passkeys.md) |
| Web UI | install page and `pairing-page.ts` | Owner-supplied skill v2.3.2 and Bitwarden references; desktop/mobile render, keyboard, copy, overflow and actual-browser checks |

## Resume order

1. Wire the actual hosted owner page and receiver using the owner's selected trusted-agent-browser model. This boundary excludes credentials from our MCP responses and diagnostics while trusting the agent runtime and destination page; it does not require defeating every privileged browser observation tool. Keep the stronger protected-host profile separate. See the [explicit trust and Docker qualification decision](../adr/0041-trusted-agent-browser-docker-qualification.md).
2. Implement authenticated, owner-confirmed enrollment and live encrypted transport between the actual owner page and receiver; wire the existing source delivery session to local item selection and approvals. Do not treat a server approval record as proof of owner intent, or private test facades as deployed transport.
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
