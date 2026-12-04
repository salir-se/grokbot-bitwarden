# Connecting Grok Bot to This Project

The copyable public install steps for the current non-secret companion are at [https://gbb.salir.one](https://gbb.salir.one). The connector server URL on that page is [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp). That page is not the browser-session vault client.

**Primary product journey — selected design, not available setup:** open our access page, unlock Bitwarden, confirm the exact Grok Bot connection on both sides and keep the page connected while access is needed. Page closure/disconnect withdraws access; abrupt loss expires under the qualified short lease. Persistent availability optionally uses a local CLI. The current access-page step is anonymous session-secret control: whoever holds the unguessable page address can open it. A Bitwarden login passkey is a [proposed later control](adr/0032-anonymous-session-and-bitwarden-passkey-control.md) and is not part of the instructions below. [The full journey](architecture/browser-session-access.md) owns this design. The executable instructions below still demonstrate only the existing non-secret companion; they do not install the new source or receiver.

Verified against repository source and the linked platform documentation on 2026-12-02. Local MCP behavior is tested; a connection from a signed-in Grok Bot account has not been tested.

## Currently executable developer starting point

Run the Track 2 companion Worker locally, expose its port through an HTTPS tunnel, then add that URL as a custom connector in Grok Bot desktop. This requires neither a ZIP upload nor a marketplace listing. For stable shared use, deploy the same Worker under an operator-controlled HTTPS hostname.

Grok Bot learns the available tools by calling MCP `initialize` and `tools/list` on the configured `/mcp` endpoint. A repository URL, website homepage, relay WebSocket URL, and health endpoint are not interchangeable with that MCP URL.

## What Grok Bot Executes

The current companion uses **remote HTTPS tool calls**, not a CLI process or browser extension installed by this repository. Grok Bot sends JSON-RPC requests to the Worker and receives non-secret JSON results. A separately configured Command connector would run a process on the Bot's computer, but this package supplies no stdio server.

The proposed native flow uses opaque handles: a restricted managed extension receiver decrypts freshly approved items and fills the bound page; an isolated host Fill Controller orchestrates opaque commands/grants/receipts and browser observation control. Neither the host controller nor an ordinary agent tool receives credential values. Connecting the public companion does not install or authorize that receiver or private control channel.

### Following the 1Password Reference Implementation

The reference is the integrated **1Password for Agents** flow. Its [security documentation](https://support.1password.com/1password-for-agents-security/) describes approval in the user's app, decryption inside a confidential-computing enclave, and encrypted delivery of approved items to the 1Password extension in the agent's hosted browser. The browser extension performs the fill. The platform developer remains responsible for keeping filled credentials out of model-visible browser observations.

This makes an extension-backed Bitwarden integration a valid direction. The currently missing supported bridge is tracked by [Bitwarden browser-fill request #167](https://github.com/bitwarden/agent-access/issues/167), which remains open; the pinned Agent Access client returns approved credentials to its calling process. The user-requested [v4 profile](spec/13-extension-autofill-profile.md) now makes a restricted managed extension the Agent Access RemoteClient/decryptor and transient approved-item owner. The host Fill Controller uses opaque commands/grants/receipts; private CDP can control its worker and trusted metadata but never carries credential values or types passwords. This replaces the historical F1-first/future-F2 ordering in [the revised component decision](adr/0002-fill-executor-and-backend-abstraction.md). Local receiver/controller fill and managed discovery now have bounded implementation evidence; hosted installation, genuine fresh approval and normal post-login continuation remain unqualified. Managed-browser loading/coexistence, browser-safe protocol/MV3 lifetime, private channel identity and receiver-only key bootstrap need proof before production commitments; sample receiver work can proceed without waiting indefinitely for a stock API. There is no automatic F1 fallback. Installing a normal unlocked extension alone does not implement the restricted bridge.

The approval policies also differ: [1Password's Grok Bot instructions](https://support.1password.com/1password-grok-bot/) allow an approved login to be reused for up to 30 days. This project's [current approval requirement](spec/04-requirements.md) requires a fresh human decision per credential release. Following the architecture does not silently change that requirement.

### Could the Bot Use the Standard Bitwarden Extension Instead?

Bitwarden's normal [browser extension can autofill](https://bitwarden.com/help/auto-fill-browser/) matching login fields once unlocked. It could simplify filling **if** Grok Bot's managed browser permits installation and operation; that support has not been verified. This is an alternative to investigate, not an implemented mode of this project.

Installing and unlocking a full client changes the trust boundary. Bitwarden [downloads an encrypted vault and decrypts locally when unlocked](https://bitwarden.com/help/understand-log-in-vs-unlock/). An agent controlling the extension may be able to view or copy credentials. Ordinary autofill is not proof of fresh human approval per login or of secrets staying inaccessible to the agent's browser/shell controls. Grok Bot also documents that its computer and browser sessions are shared across the account's Bots.

A reversible evaluation should use a dedicated test vault with disposable accounts, verify whether extensions are supported and survive browser restarts, and test whether the agent can reveal credentials or approve its own access. Do not treat successful form filling as proof of the stronger security guarantees. This does not authorize placing a personal vault in the managed browser or change the native provider's activation gates.

## Hosting and Registration Responsibilities

| Component or action | Owner and location | What it enables |
| --- | --- | --- |
| MCP companion | Developer laptop during development; operator's Cloudflare Worker for stable hosting | Non-secret guidance and diagnostic redaction through HTTPS `/mcp` |
| Custom connector configuration | User's Grok Bot account, subject to team policy | Connect apps → Add a custom connector → Remote HTTPS → Server URL → Add plugin |
| Public catalog publication | Maintainer submits an MCP URL or public GitHub repository to the platform | Reviewed marketplace discovery; distinct from adding a private custom connector |
| Bitwarden `UserClient` | Vault Owner's trusted device | Local vault access and approval; not needed to try the companion tools |
| Track 1 relay and D1/KV | Operator's Cloudflare account | Encrypted native-protocol routing and metadata; not an MCP server |
| Track 1 Fill Controller, restricted receiver and browser integration | Trusted host controller/broker and managed Chromium extension controlled with the platform owner | Target native approved-item fill with no host-controller/model credential plaintext; requires capability and approval evidence, not installed by a public plugin |

The [official Grok Bot instructions](https://docs.grok.com/grok-bot/computer-and-apps) describe custom connectors and team-policy restrictions. The [publication form](https://grok.com/marketplace/submit-a-plugin) accepts an MCP URL or public repository and requires review. It does not specify a source archive upload. No submission has been made for this project.

An optional future plugin bundle would reference the hosted server and package instructions. It would not host that server. This checkout does **not** contain a distributable `plugin.json`, plugin-root `mcp.json`, plugin `SKILL.md`, published plugin ID, or approved install link. The root `.mcp.json` configures development code intelligence, not this application.

OAuth application registration is a separate concern: the platform supports several authentication methods, but this companion currently implements no OAuth endpoints or authentication check. Do not invent a client ID or configure a login flow the server does not implement. Before adding account data or privileged operations, authentication and authorization need implementation and review.

## Local Developer Connection

1. Follow the [repository development setup](../README.md#local-development-quick-start-single-laptop-zero-cloud-required) to install tools and dependencies.
2. Start the companion on a fixed loopback port:

   ```bash
   wrangler dev --config packages/mcp-plugin/wrangler.toml --ip 127.0.0.1 --port 8787
   ```

3. Check both health and MCP tool discovery locally:

   ```bash
   curl --fail http://127.0.0.1:8787/health
   curl --fail http://127.0.0.1:8787/mcp \
     -H 'Content-Type: application/json' \
     -H 'Accept: application/json, text/event-stream' \
     --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"developer-smoke","version":"1"}}}'
   curl --fail http://127.0.0.1:8787/mcp \
     -H 'Content-Type: application/json' \
     -H 'Accept: application/json, text/event-stream' \
     --data '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
   ```

4. With `cloudflared` installed separately, start a temporary tunnel in another terminal:

   ```bash
   cloudflared tunnel --url http://127.0.0.1:8787
   ```

5. In Grok Bot desktop, open **Connect apps → Add a custom connector**. Name it `Bitwarden companion dev`, choose **Remote HTTPS**, and enter `https://<generated-tunnel-host>/mcp`. Leave authentication fields unset for this current non-secret demonstration endpoint, then choose **Add plugin**. Follow any team-policy approval required by the platform.
6. Confirm tool discovery and ask the Bot to run `bitwarden_connection_status`. Expect guidance, not a live vault status. Check Developer mode → View logs if discovery fails.
7. Remove the development connector and stop the tunnel and Worker when finished. If its URL changes, update or recreate the connector.

For a cloud-hosted Bot, a laptop's `127.0.0.1` is not a route to that laptop. The [official tunneling guide](https://docs.grok.com/grok/connectors/custom-mcp-tunneling) explains the public-URL approach. An organization with approved private networking may use its supported network route instead; that is outside this walkthrough. A Grok Bot **Command** connector executes on the Bot's computer, not on the developer's laptop. Interactive cards require remote HTTP according to [Grok Bot's MCP support reference](https://docs.grok.com/grok-bot/mcp).

This temporary public endpoint has no authentication. Test synthetic inputs only. Neither `/health` success nor unit tests prove Grok Bot connected: success requires an in-app `tools/list` and tool invocation visible in connector logs. Redaction happens after the server receives input and cannot undo a secret already pasted into model-visible chat. Do not send real tokens or credentials to any companion tool.

## Stable Hosting and Public Distribution

An operator can deploy `packages/mcp-plugin` to Cloudflare Workers after reviewing the deployment and security requirements, then give users its full HTTPS `/mcp` URL. The process must remain available when users invoke tools. There is no live project URL to copy today; placeholders in examples are not deployed services. Local verification and `wrangler deploy --dry-run` do not publish anything.

For public discovery, first establish a stable endpoint, complete the intended authentication and privacy design, test it locally and inside Grok Bot, and prepare the logo, description, testing instructions, and maintainer details requested by the publication form. Submit for review only when authorized. Marketplace acceptance does not grant privileged host or browser APIs.

## Native Autofill Remains Gated

Track 1's `cursor.keychain` provider, secure receiver key bootstrap, restricted managed receiver, opaque host controller and browser isolation require a confirmed platform integration contract. No verified self-service native-provider registration mechanism is documented in this repository. A Bitwarden listing, deep link, pairing card, or end-to-end fill must not be presented as available until the [platform and security gates](spec/12-requirements-resolution.md) are closed. Hosting a relay or installing a companion cannot close them.

## Proposed Documentation Acceptance Criteria

These requirements are proposed clarification criteria, not approval to deploy or publish:

- **DISC-1:** WHEN installation instructions reference an MCP service, the project documentation SHALL identify its operator, complete endpoint path, and whether that endpoint is deployed or a placeholder.
- **DISC-2:** WHEN a developer follows the local connector guide, the guide SHALL provide a route from Grok Bot to the local Worker and a tool invocation that verifies discovery.
- **DISC-3:** WHILE native platform integration is unverified, the project documentation SHALL label native pairing and autofill as unavailable and SHALL distinguish private custom configuration from marketplace review.

Verification: a reviewer should be able to find the operator and `/mcp` URL, reproduce local initialization and discovery, and identify which steps need a Grok Bot account, a hosting operator, or platform approval without reading architectural proposals as installation instructions.

## Reference-informed integration plan — proposed, 2026-12-03

The [six-project review](analysis/grok-integration-reference-review.md) informs the [authenticated companion design](architecture/grok-companion-integration.md) and [PR-14 implementation plan](plan/pr14-grok-companion-integration.md). These are specification/planning changes, not an installed plugin or authenticated runtime. The current Worker still supplies non-secret guidance; do not enter a production token or claim its caller-supplied status is a live vault check.

The planned installation path is a versioned manifest/MCP configuration/skill package connected to a separately hosted authenticated service. Nessie's `.cursor-plugin/plugin.json` is reference evidence; the target layout and actual Grok Bot installation/registration route must be verified before advertising support. A source ZIP does not host a service, install our receiver or grant private-browser access. Our existing developer `.mcp.json` remains code-intelligence configuration and must not be overwritten as the product plugin.

Hosted account data needs real owner authentication and authorization. Private client settings handle transport access/refresh tokens; token values do not belong in chat, MCP tool arguments/results, URLs, manifest files or logs. Protocol-required OAuth authorization codes stay only in the registered callback/token exchange with state/PKCE; no Bitwarden pairing/session material may use that exception. OAuth consent authenticates companion metadata access, not Bitwarden pairing or fresh approval.

A developer-only metadata adapter may use explicitly configured loopback plus private capability and Host/Origin checks. Cloud clients need a separately verified HTTPS route/tunnel; a successful laptop localhost request is insufficient. Neither route exposes private authority/Broker/CDP sockets or adds native credential commands. If native trusted context is unavailable, live results stay at separately classified owned aggregate status; native request/event details remain unavailable.

Setup/progress UX must distinguish connector login, pairing, notification delivery, real Bitwarden approval, submission and website authentication. Cancellation ends only the metadata wait. A chat reply, a clicked Grok question or an AX/clipboard operation cannot approve credentials in Bitwarden. Optional notifications carry approved metadata only and remain separately selected/configured; retries cannot reissue credential work or erase uncertain submission.

The first real-host smoke must retain sanitized evidence of exact package/server versions, installation route, authentication/re-authentication, tool discovery, owner isolation, status freshness and metadata-wait cancellation. No real account actions, external messages, marketplace submission, public deployment or native activation are performed by this document update. AppImage automation remains deferred.
