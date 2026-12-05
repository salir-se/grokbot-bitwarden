# Extension delivery implementation checkpoint

Date: 2026-12-04. Branch: `codex/secure-extension-delivery`, rebased on `f5577d4`.

The owner approved the roadmap before implementation. This checkpoint distinguishes functional local components from the requested operational Grok Bot journey. The latter is **incomplete and not activated**. See [the delivery decision](../adr/0038-owner-signed-extension-delivery.md).

| Deliverable | Files / boundary | Evidence and state |
| --- | --- | --- |
| Encrypted binding and receiver replay protection | `common/src/extension-delivery.ts` | Real HPKE/signature tests; exact target/role/source/epoch, expiry, replay and revocation refusals |
| Source cancellation and selected-item sealing | `mcp-plugin/pairing-app/unlock/controller.ts` | Generation fences around asynchronous work; selected-field HPKE API; regression tests |
| Owner-only enrollment and release authority | `mcp-plugin/pairing-app/delivery.ts` | Full receiver-offer fingerprint; consumed local item approval; not wired into deployed page UI/transport |
| Receiver/TOTP and bounded input result | `browser-receiver/src/extension-fill.ts` | Receiver-local TOTP from validated seeds/URIs; counter-expiry, recipient/origin and replay refusals; real Vaultwarden signed actor/MCP proof with explicit local broker/journal fixtures. Live hosted transport remains unqualified |
| Actual field targeting | `browser-receiver/src/dom-engine.ts` | Real HTTPS Chromium username/password/TOTP input and unsafe-target tests; page-observer test demonstrates remaining confidentiality boundary |
| Installable receiver | `browser-receiver/build-hosted.ts` and hosted sources | Real Chrome action-popup/restart tests; public offer/reset only; no public bind/fill/network ingress |
| MCP and private actor coordinator | `mcp-plugin/src/extension-fill.ts`, `extension-coordinator.ts` | Scoped authenticated context, private port, journal contract and encrypted actor-composition integration tests; no deployed host adapter |
| Website passkeys | `browser-receiver/src/passkey-capabilities.ts` | Local Chrome attach/detach proof; signer and Grok coexistence unqualified; [design](../architecture/website-passkeys.md) |
| Web UI | install page and `pairing-page.ts` | Owner-supplied skill v2.3.2 and Bitwarden references; desktop/mobile render, keyboard, copy, overflow and actual-browser checks |

## Resume order

1. Establish an actual Grok Bot private receiver/channel and observation-exclusion capability. Retain the synthetic page-observer attack as the decisive negative test. Without this capability, do not release live credentials into the agent browser.
2. Implement authenticated, owner-confirmed enrollment and live encrypted transport between the actual owner page and receiver; wire the existing source delivery session to local item selection and approvals. Do not treat a server approval record as proof of owner intent.
3. Implement the native port and independent durable operation journal, including process restart, lost acknowledgment, concurrent idempotency, and recovery evidence.
4. Bind exact Chrome document/frame identity and source liveness at every awaited transition and effect; prove protected task continuation after login.
5. Qualify the distribution artifact, Chrome Web Store install/update/coexistence, and then the separate passkey signer. Do not claim that public npm's older extension scaffold is this hosted artifact.

## Local commands

```bash
bun run build:hosted-extension
bun run build:pairing-app
bun run format
bun run verify
```

The hosted artifact is written under `.output/hosted-extension/`. It truthfully reports protected filling unavailable. No deployment, Chrome Web Store submission, real-vault connection, or activation is authorized by this checkpoint.


Account-card refinement: local login immediately transitions to Disconnect and reveals access controls; Disconnect clears source keys and shared account/binding/approval state and returns to login. A persisted account revision fences stale tabs and hibernation, and queued reset intent survives reconnect. First verification now starts automatically and remains inline; no extra Lock or Connect action is shown.
