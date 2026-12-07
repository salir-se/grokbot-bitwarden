# Connecting Grok Bot to This Project

The operator of this project is **Salir Se**, the GitHub organisation `salir-se`. It deploys the companion as Cloudflare Workers: the public install page with the copyable steps is [https://gbb.salir.one](https://gbb.salir.one), and its connector server URL is [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp), added in Grok Bot as a **custom remote HTTPS connector** with authentication left empty. Marketplace publication has not been submitted. The install page is not the access page itself: the access page lives at a secret address that only a fresh pairing link reveals.

**The primary journey is deployed, not a selected design:** ask Grok Bot for a **Bitwarden check-in**, open the access page its link reaches, unlock Bitwarden there, confirm the exact Grok Bot connection on both sides with a six-digit code, and keep the page connected while access is needed. Page closure or Disconnect withdraws access; abrupt loss expires under a short lease. Persistent availability through a local CLI is proposed and **not implemented**. The access page is anonymous session-secret control: whoever holds its unguessable address can open it. A Bitwarden login passkey is a [proposed later control](../adr/0032-anonymous-session-and-bitwarden-passkey-control.md) and is not available. [The full journey](../architecture/browser-session-access.md) owns this design; [the companion skill](../../plugins/grok-bitwarden/skills/bitwarden-companion/SKILL.md) is the exact instruction set Grok Bot follows.

Automated checks cover the companion tools, the pairing room, the access page and the narrow vault relay. A real browser has exercised the hosted journey against the deployed service only up to Bitwarden refusing a made-up account; the remainder is being verified separately, and no automated check touches an owner's real account. A connection from a signed-in Grok Bot account is the real test and has not been verified by this project's automated tests. Earlier verification against repository source and the linked platform documentation is dated 2026-12-02; this update is dated 2026-12-04.

## The deployed journey, end to end

1. **Check-in.** Ask Grok Bot for a **Bitwarden check-in**. It calls `bitwarden_pairing_guide`, which returns a QR image and a link to your access page. The link is valid for three minutes: open it on a phone or in another browser outside Grok Bot, and ask again for a new one if it expires. The page address is a secret; Grok Bot is instructed not to repeat it in chat, and the public install page never lists it.
2. **Unlock.** On the page, unlock Bitwarden: pick the region (Bitwarden Cloud US or EU), enter the account e-mail and the master password, and a code if Bitwarden asks for one. Classic accounts with authenticator-app or e-mail second factors and the e-mailed new-device code work; single sign-on, other second factors and organisation items are refused with a plain message. The vault keys and the encrypted vault stay in that browser's page memory — never stored, logged, or shared with Grok Bot — until Lock, Disconnect or the page closing wipes them.
3. **Confirm both sides.** Unlocking automatically starts verification: the page shows a six-digit code for two minutes. Read it to Grok Bot, which confirms it with `bitwarden_pairing_confirm`. The session binds only when both sides confirmed the same code; every refusal looks identical, and wrong attempts count toward a small limit. If the code expires or the attempts run out, press **Show a new code** on the still-open, still-unlocked page and read the fresh one — no reload, no second unlock.
4. **Keep the page connected.** The page then says **Access active while this page is connected**. Leave it open while Grok Bot works; it may read the session state with `bitwarden_pairing_status`. Closing the last copy of the page, or losing its connection suspends access until the page reports the unlock again; **Disconnect** clears the account and approvals and returns the same page to login. An idle page is not the same as a disconnect.
5. **Decide each login there.** The page holds the approval mode: ask every time (the default), allow all for exactly ten minutes, one hour, or one day, or allow all until disconnect. Each login Grok Bot asks for (`bitwarden_request_login`, one `https` website with an optional short reason) appears on the page for three minutes for you to Approve or Deny; an active allowance approves it at once. Grok Bot learns only the decision, read with `bitwarden_request_result`.
6. **No credential moves.** No credential is looked up, released, or delivered by these tools: Grok Bot receives a decision record only. It must say that it cannot put the login into a page, and you sign in on the website yourself. Grok Bot is instructed never to ask for the password or offer to type it.

Honest limits: the page is anonymous session-secret mode, so anyone who has its address can open it, and it has no Bitwarden passkey. No credential reaches Grok Bot, and nothing is filled into a page; native autofill stays gated (see _Native Autofill Remains Gated_ below). The optional persistent local CLI is not implemented. The `@salir/grokbot-bitwarden-extension` and `@salir/grokbot-bitwarden-cli` packages are placeholders at this stage, and marketplace publication has not been submitted.

## Currently executable developer starting point

Run the Track 2 companion Worker locally, expose its port through an HTTPS tunnel, then add that URL as a custom connector in Grok Bot desktop. This requires neither a ZIP upload nor a marketplace listing. For stable shared use, deploy the same Worker under an operator-controlled HTTPS hostname.

Grok Bot learns the available tools by calling MCP `initialize` and `tools/list` on the configured `/mcp` endpoint. A repository URL, website homepage, relay WebSocket URL, and health endpoint are not interchangeable with that MCP URL.

## What Grok Bot Executes

The current companion uses **remote HTTPS tool calls**, not a CLI process or browser extension installed by this repository. Grok Bot sends JSON-RPC requests to the Worker and receives non-secret JSON results. A separately configured Command connector would run a process on the Bot's computer, but this package supplies no stdio server.

The proposed native flow uses opaque handles: a restricted managed extension receiver decrypts freshly approved items and fills the bound page; an isolated host Fill Controller orchestrates opaque commands/grants/receipts and browser observation control. Neither the host controller nor an ordinary agent tool receives credential values. Connecting the public companion does not install or authorize that receiver or private control channel.

### Following the 1Password Reference Implementation

The reference is the integrated **1Password for Agents** flow. Its [security documentation](https://support.1password.com/1password-for-agents-security/) describes approval in the user's app, decryption inside a confidential-computing enclave, and encrypted delivery of approved items to the 1Password extension in the agent's hosted browser. The browser extension performs the fill. The platform developer remains responsible for keeping filled credentials out of model-visible browser observations.

This makes an extension-backed Bitwarden integration a valid direction. The currently missing supported bridge is tracked by [Bitwarden browser-fill request #167](https://github.com/bitwarden/agent-access/issues/167), which remains open; the pinned Agent Access client returns approved credentials to its calling process. The user-requested [v4 profile](../spec/13-extension-autofill-profile.md) now makes a restricted managed extension the Agent Access RemoteClient/decryptor and transient approved-item owner. The host Fill Controller uses opaque commands/grants/receipts; private CDP can control its worker and trusted metadata but never carries credential values or types passwords. This replaces the historical F1-first/future-F2 ordering in [the revised component decision](../adr/0002-fill-executor-and-backend-abstraction.md). Local receiver/controller fill and managed discovery now have bounded implementation evidence; hosted installation, genuine fresh approval and normal post-login continuation remain unqualified. Managed-browser loading/coexistence, browser-safe protocol/MV3 lifetime, private channel identity and receiver-only key bootstrap need proof before production commitments; sample receiver work can proceed without waiting indefinitely for a stock API. There is no automatic F1 fallback. Installing a normal unlocked extension alone does not implement the restricted bridge.

The approval policies also differ: [1Password's Grok Bot instructions](https://support.1password.com/1password-grok-bot/) allow an approved login to be reused for up to 30 days. This project's [current approval requirement](../spec/04-requirements.md) requires a fresh human decision per credential release. Following the architecture does not silently change that requirement.

### Could the Bot Use the Standard Bitwarden Extension Instead?

Bitwarden's normal [browser extension can autofill](https://bitwarden.com/help/auto-fill-browser/) matching login fields once unlocked. It could simplify filling **if** Grok Bot's managed browser permits installation and operation; that support has not been verified. This is an alternative to investigate, not an implemented mode of this project.

Installing and unlocking a full client changes the trust boundary. Bitwarden [downloads an encrypted vault and decrypts locally when unlocked](https://bitwarden.com/help/understand-log-in-vs-unlock/). An agent controlling the extension may be able to view or copy credentials. Ordinary autofill is not proof of fresh human approval per login or of secrets staying inaccessible to the agent's browser/shell controls. Grok Bot also documents that its computer and browser sessions are shared across the account's Bots.

A reversible evaluation should use a dedicated test vault with disposable accounts, verify whether extensions are supported and survive browser restarts, and test whether the agent can reveal credentials or approve its own access. Do not treat successful form filling as proof of the stronger security guarantees. This does not authorize placing a personal vault in the managed browser or change the native provider's activation gates.

## Hosting and Registration Responsibilities

| Component or action | Owner and location | What it enables |
| --- | --- | --- |
| MCP companion | Developer laptop during development; operator Salir Se (GitHub organisation `salir-se`) on Cloudflare Workers for the hosted service at `gbb.salir.one` | Guidance, diagnostic redaction, three-minute pairing links with QR codes, the secret access page, binding confirmation, and owner login-request decisions over HTTPS `/mcp` and `/pair` |
| Custom connector configuration | User's Grok Bot account, subject to team policy | Connect apps → Add a custom connector → Remote HTTPS → Server URL → Add plugin |
| Public catalog publication | Maintainer submits an MCP URL or public GitHub repository to the platform | Reviewed marketplace discovery; distinct from adding a private custom connector |
| Access page (secret address) | Vault Owner's trusted device, opened from the three-minute pairing link | The approval surface: unlock Bitwarden in the page, approve the six-digit binding code, set the approval mode, and decide each login request; Disconnect clears the account and returns to login. Not needed to try the public guidance tools |
| Track 1 relay and D1/KV | Operator's Cloudflare account | Encrypted native-protocol routing and metadata; not an MCP server |
| Track 1 Fill Controller, restricted receiver and browser integration | Trusted host controller/broker and managed Chromium extension controlled with the platform owner | Target native approved-item fill with no host-controller/model credential plaintext; requires capability and approval evidence, not installed by a public plugin |

The [official Grok Bot instructions](https://docs.grok.com/grok-bot/computer-and-apps) describe custom connectors and team-policy restrictions. The [publication form](https://grok.com/marketplace/submit-a-plugin) accepts an MCP URL or public repository and requires review. It does not specify a source archive upload. No submission has been made for this project.

The checkout now contains a distributable plugin bundle at [`plugins/grok-bitwarden/`](../../plugins/grok-bitwarden/README.md): `.cursor-plugin/plugin.json`, a plugin-root `mcp.json` (which still names a placeholder server URL), and the [`skills/bitwarden-companion/SKILL.md`](../../plugins/grok-bitwarden/skills/bitwarden-companion/SKILL.md) instructions Grok Bot follows. It is packaged as the `@salir/grokbot-bitwarden-mcp` npm package and built for publication together with `@salir/grokbot-bitwarden-extension` and `@salir/grokbot-bitwarden-cli` (see [npm trusted publishing](../architecture/npm-trusted-publishing.md)); the extension and CLI are placeholders at this stage — the CLI prints only its version — and the optional persistent local CLI is not implemented. Whether the three packages reach the registry is a separate publication decision. No plugin ID has been published, no marketplace listing has been submitted, and no approved install link exists. A plugin bundle does not host the server. The root `.mcp.json` configures development code intelligence, not this application.

OAuth application registration is a separate concern: the platform supports several authentication methods, but this companion currently implements no OAuth endpoints or authentication check. Do not invent a client ID or configure a login flow the server does not implement. Before adding account data or privileged operations, authentication and authorization need implementation and review.

## Local Developer Connection

1. Follow the [repository development setup](../../README.md#for-developers) to install tools and dependencies.
2. Start the companion on a fixed loopback port:

   ```bash
   wrangler dev --config packages/mcp-plugin/wrangler.toml --ip 127.0.0.1 --port 8787
   ```

   The pairing routes need the Worker's `PAIRING_SESSIONS` Durable Object binding, which `packages/mcp-plugin/wrangler.toml` declares together with its `v1-pairing-sessions` migration; the command above includes it. Without that binding every `/pair` route answers `503 PAIRING_UNAVAILABLE`, and `bitwarden_pairing_guide` cannot issue links.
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

   Pairing links, QR codes and the page redirect must open through the tunnel, where the browser reaches this Worker, rather than on `127.0.0.1`. Restart the Worker from step 2 with the tunnel's address as its public access-page origin:

   ```bash
   wrangler dev --config packages/mcp-plugin/wrangler.toml --ip 127.0.0.1 --port 8787 \
     --var PUBLIC_ORIGIN:https://<generated-tunnel-host>
   ```

   `PUBLIC_ORIGIN` must be a bare `https://` origin without a path; an invalid value makes every `/pair` route answer `503 PAIRING_UNAVAILABLE` instead of issuing links to a wrong host. Unset, the Worker names the host each request arrived at, always over `https://` except on loopback. A deployed Worker on workers.dev or a custom domain therefore needs no setting; set it only to pin one address. The [companion README](../../packages/mcp-plugin/README.md#public-access-page-origin) describes the rules.

5. In Grok Bot desktop, open **Connect apps → Add a custom connector**. Name it `Bitwarden companion dev`, choose **Remote HTTPS**, and enter `https://<generated-tunnel-host>/mcp`. Leave authentication fields unset for this current non-secret demonstration endpoint, then choose **Add plugin**. Follow any team-policy approval required by the platform.
6. Confirm tool discovery: unauthenticated `tools/list` returns the seven public tools (`bitwarden_pairing_guide`, `bitwarden_pairing_confirm`, `bitwarden_pairing_status`, `bitwarden_request_login`, `bitwarden_request_result`, `bitwarden_connection_status`, `bitwarden_scrub_text`), and `bitwarden_connection_status` still returns caller-supplied guidance, not a live vault status. Then ask the Bot for a **Bitwarden check-in**: it calls `bitwarden_pairing_guide`, which returns a QR image, a link to the secret access page that expires in three minutes if it is not opened, and the opaque `connection` handle. Open the link on a phone or in another browser outside Grok Bot; the page address is a secret and the Bot must not repeat it in chat. On the page, unlock Bitwarden, read the six-digit code to the Bot, which confirms it with `bitwarden_pairing_confirm`. Check Developer mode → View logs if discovery fails.
7. Remove the development connector and stop the tunnel and Worker when finished. If its URL changes, update or recreate the connector and restart the Worker with the new `PUBLIC_ORIGIN`.

For a cloud-hosted Bot, a laptop's `127.0.0.1` is not a route to that laptop. The [official tunneling guide](https://docs.grok.com/grok/connectors/custom-mcp-tunneling) explains the public-URL approach. An organization with approved private networking may use its supported network route instead; that is outside this walkthrough. A Grok Bot **Command** connector executes on the Bot's computer, not on the developer's laptop. Interactive cards require remote HTTP according to [Grok Bot's MCP support reference](https://docs.grok.com/grok-bot/mcp).

This temporary public endpoint has no authentication. Test synthetic inputs only. Neither `/health` success nor unit tests prove Grok Bot connected: success requires an in-app `tools/list` and tool invocation visible in connector logs. Redaction happens after the server receives input and cannot undo a secret already pasted into model-visible chat. Do not send real tokens or credentials to any companion tool.

## Stable Hosting and Public Distribution

An operator can deploy `packages/mcp-plugin` to Cloudflare Workers after reviewing the deployment and security requirements, then give users its full HTTPS `/mcp` URL. The process must remain available when users invoke tools. This project's operator, Salir Se, has done so: the URL to copy is the public install page [https://gbb.salir.one](https://gbb.salir.one), and its connector server URL is [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp). Local verification and `wrangler deploy --dry-run` still do not publish anything.

For public marketplace discovery, the intended authentication and privacy design is still incomplete: test the stable endpoint locally and inside Grok Bot, and prepare the logo, description, testing instructions, and maintainer details requested by the publication form. Submit for review only when authorized; no submission has been made. Marketplace acceptance does not grant privileged host or browser APIs.

## Native Autofill Remains Gated

Track 1's `cursor.keychain` provider, secure receiver key bootstrap, restricted managed receiver, opaque host controller and browser isolation require a confirmed platform integration contract. No verified self-service native-provider registration mechanism is documented in this repository. A Bitwarden listing, deep link, pairing card, or end-to-end fill must not be presented as available until the [platform and security gates](../spec/12-requirements-resolution.md) are closed. Hosting a relay or installing a companion cannot close them.

## Proposed Documentation Acceptance Criteria

These requirements are proposed clarification criteria, not approval to deploy or publish:

- **DISC-1:** WHEN installation instructions reference an MCP service, the project documentation SHALL identify its operator, complete endpoint path, and whether that endpoint is deployed or a placeholder.
- **DISC-2:** WHEN a developer follows the local connector guide, the guide SHALL provide a route from Grok Bot to the local Worker and a tool invocation that verifies discovery.
- **DISC-3:** WHILE native platform integration is unverified, the project documentation SHALL label native pairing and autofill as unavailable and SHALL distinguish private custom configuration from marketplace review.

Verification: a reviewer should be able to find the operator and `/mcp` URL, reproduce local initialization and discovery, and identify which steps need a Grok Bot account, a hosting operator, or platform approval without reading architectural proposals as installation instructions.

## Reference-informed integration plan — proposed, 2026-12-03

The [six-project review](../analysis/grok-integration-reference-review.md) informs the [authenticated companion design](../architecture/grok-companion-integration.md) and [PR-14 implementation plan](../archive/plan/pr14-grok-companion-integration.md). These are specification/planning changes, not an authenticated runtime. The deployed Worker supplies non-secret guidance, redaction, pairing links, the access page, binding confirmation, and owner request decisions; it still implements no OAuth authentication, so do not enter a production token, and `bitwarden_connection_status` remains caller-supplied guidance, not a live vault check.

The planned installation path is a versioned manifest/MCP configuration/skill package connected to a separately hosted authenticated service. Nessie's `.cursor-plugin/plugin.json` was the reference evidence; this checkout now carries the same layout in `plugins/grok-bitwarden/`, while the actual Grok Bot installation and registration route beyond a custom connector remains unverified and no marketplace submission advertises it. A source ZIP does not host a service, install our receiver or grant private-browser access. Our existing developer `.mcp.json` remains code-intelligence configuration and must not be overwritten as the product plugin.

Hosted account data needs real owner authentication and authorization. Private client settings handle transport access/refresh tokens; token values do not belong in chat, MCP tool arguments/results, URLs, manifest files or logs. Protocol-required OAuth authorization codes stay only in the registered callback/token exchange with state/PKCE; no Bitwarden pairing/session material may use that exception. OAuth consent authenticates companion metadata access, not Bitwarden pairing or fresh approval.

A developer-only metadata adapter may use explicitly configured loopback plus private capability and Host/Origin checks. Cloud clients need a separately verified HTTPS route/tunnel; a successful laptop localhost request is insufficient. Neither route exposes private authority/Broker/CDP sockets or adds native credential commands. If native trusted context is unavailable, live results stay at separately classified owned aggregate status; native request/event details remain unavailable.

Setup/progress UX must distinguish connector login, pairing, notification delivery, real Bitwarden approval, submission and website authentication. Cancellation ends only the metadata wait. A chat reply, a clicked Grok question or an AX/clipboard operation cannot approve credentials in Bitwarden. Optional notifications carry approved metadata only and remain separately selected/configured; retries cannot reissue credential work or erase uncertain submission.

The first real-host smoke must retain sanitized evidence of exact package/server versions, installation route, authentication/re-authentication, tool discovery, owner isolation, status freshness and metadata-wait cancellation. No real account actions, external messages, marketplace submission, public deployment or native activation are performed by this document update. AppImage automation remains deferred.


The account and access-control cards follow local unlock, not the room's metadata alone. Before unlock, only login is offered. After unlock, the account card shows Disconnect and reveals access controls. Disconnect clears keys and shared approvals and returns to login on the same page; another login starts fresh connection verification. If the socket is recovering, login waits for the account reset acknowledgment. Permanent page revocation remains a separate terminal protocol action.
