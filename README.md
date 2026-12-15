<div align="center">

<img src="sites/gbb/assets/brand-256.webp" alt="Grok Bot Bitwarden" width="128" height="128">

# Grok Bot × Bitwarden

**Your agent. Your vault. Your say.**

Control Bitwarden requests from a page on your own phone or computer.
The default companion records your decisions. An explicitly enabled staging preview can fill selected logins into a trusted Chrome browser.

[![CI](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/ci.yml/badge.svg)](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/ci.yml)
[![E2E](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/e2e.yml/badge.svg)](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/e2e.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

[**Install in Grok Bot**](https://gbb.salir.one) · [How it works](#how-it-works) · [Security](#security-model) · [Status](#project-status) · [Docs](docs/README.md)

</div>

<a href="https://www.producthunt.com/products/grok-bot-bitwarden?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-grok-bot-bitwarden" target="_blank" rel="noopener noreferrer"><img alt="Grok Bot Bitwarden - Give your agent access. Keep the decisions. | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1347631&amp;theme=neutral&amp;t=1796647568967"></a>

---

## Why

AI agents are getting good at doing real work on the web, but most of that work starts with a sign-in. Today you either paste a password into the chat, copy your logins into yet another vault, or give the agent your whole password manager. None of those leave you in control.

Grok Bot × Bitwarden keeps vault unlock on your own access page. You choose whether to decide each request or grant a limited allowance. MCP tools return decisions, status and opaque handles; the separate staging fill preview trusts the agent browser and destination page with the selected fields.

## How it works

1. **Connect.** Add the companion to Grok Bot as a custom connector. The [install page](https://gbb.salir.one) gives you a prompt to paste, and Grok Bot does the setup for you.
2. **Check in.** Ask Grok Bot for a _Bitwarden check-in_. It shows a QR code and a link that expires in three minutes. Open it on your phone or another browser outside Grok Bot.
3. **Unlock on your device.** Unlock Bitwarden on that access page. Your master password and vault keys stay in that browser's memory. They are never stored, never logged and never sent to Grok Bot.
4. **Confirm with a code.** Read the six-digit code from your page to Grok Bot. The connection only binds when both sides confirm the same code.
5. **Approve each login.** Every login Grok Bot asks for shows up on your page, and you **Approve** or **Deny** it. You can also allow requests for ten minutes, an hour, a day or until you disconnect.
6. **Disconnect any time.** Press **Disconnect** to withdraw access. Losing the last unlocked page suspends further requests when its server-observed heartbeat expires, within the five-second source-liveness ceiling. This cannot undo a website sign-in.

```mermaid
sequenceDiagram
  actor You
  participant Page as Your access page
  participant Grok as Grok Bot
  participant Companion as Companion (Cloudflare)
  Grok->>Companion: Bitwarden check-in
  Companion-->>Grok: QR code and three-minute link
  You->>Page: Open link and unlock Bitwarden
  You->>Grok: Read the six-digit code
  Grok->>Companion: Confirm code
  Grok->>Companion: Request a login for https://example.com
  Companion->>Page: Show the request
  You->>Page: Approve or Deny
  Companion-->>Grok: Decision only, never the password
```

## Features

- **No credentials in MCP results.** Tools return decisions, status, safe labels and opaque handles. Passwords, TOTP seeds and raw Bitwarden item IDs stay outside tool results and chat. The staging browser preview has the additional trust boundary described below.
- **You approve every login.** You decide each request on your own access page. Approval modes let you approve a batch for a fixed time instead.
- **Browser-local vault unlock.** The owner page decrypts the vault in memory. Lock and Disconnect clear its owned secret buffers and references; this is not a guarantee of complete browser-heap erasure. In the staging preview only selected approved fields are encrypted to the receiver.
- **Two-sided pairing.** A six-digit code confirmed on both sides binds exactly one Grok Bot connection to your page.
- **One-tap kill switch.** Disconnect clears the account, the approvals and every allowance. Losing the connection suspends access automatically.
- **Works with Bitwarden Cloud.** US and EU regions, with authenticator-app or e-mail two-step login.
- **Source available for review.** Project code is Apache-2.0 and application dependencies pass a permissive-license gate. Separate runtime qualification, development-tool exceptions and unresolved asset/skill provenance are recorded in the [licensing inventory](docs/architecture/licensing-and-attribution.md).

## Get started

You can use the operator's hosted companion or deploy your own. The default Worker offers decision records; hosted browser filling requires the separate staging configuration and receiver. These profiles do not establish protected native autofill.

|                            | **Hosted staging target**                                     | **Self-hosted default Worker**                           |
| -------------------------- | ------------------------------------------------------------- | -------------------------------------------------------- |
| Companion address          | `https://gbb.salir.one/mcp`                                   | Your Worker HTTPS address plus `/mcp`                    |
| Access-page code you trust | The operator's deployed build                                 | The build you review and deploy                          |
| Browser filling            | Separate trusted-browser preview; check the live tool catalog | Off unless explicitly configured for the staging profile |
| Updates                    | Operator-controlled deployments                               | Your deployments                                         |

The hosted address is the documented operator target. This README records source capabilities, not a fresh live deployment or Grok Bot account verification. Both journeys currently support classic Bitwarden Cloud US/EU accounts; custom Bitwarden/Vaultwarden servers are a separate unfinished integration. Team policy may require an administrator to approve custom connectors.

### Option 1: Hosted by us

**The easy way:** open **[gbb.salir.one](https://gbb.salir.one)**, copy the setup prompt and paste it into Grok Bot.

**By hand:** in Grok Bot open **Connect apps → Add a custom connector** and use:

| Setting        | Value                       |
| -------------- | --------------------------- |
| Name           | Grok Bot Bitwarden          |
| Type           | Remote HTTPS                |
| Server URL     | `https://gbb.salir.one/mcp` |
| Authentication | leave empty                 |

Then choose **Add plugin** and ask Grok Bot: _"Do a Bitwarden check-in."_

### Option 2: Self-hosted

Run the companion on your own Cloudflare account so you control the access-page build and relay. The default deployment uses one Worker and one Durable Object namespace for pairing rooms. Review current Cloudflare quotas and your expected use before choosing a plan.

```bash
git clone https://github.com/salir-se/grokbot-bitwarden.git
cd grokbot-bitwarden
mise trust .mise.toml && mise install   # pinned Bun and Wrangler
bun install --frozen-lockfile
wrangler login
cd packages/mcp-plugin && wrangler deploy
```

`wrangler deploy` prints your Worker address, for example `https://grokbot-bitwarden-mcp-plugin.<your-subdomain>.workers.dev`. You can also attach your own domain in Cloudflare. In Grok Bot, add a custom connector exactly as in option 1, but set the server URL to **your address followed by `/mcp`**. Then ask for a Bitwarden check-in.

Pairing links, QR codes and the access page open on your own address. By default the companion uses the address each request arrived at, always over `https://`. To pin one address, for example your own domain when the workers.dev address also stays on, set the optional `PUBLIC_ORIGIN` variable to a bare origin, with no path, query or trailing text:

```bash
wrangler deploy --var PUBLIC_ORIGIN:https://vault.example.com
```

You can also put it in `packages/mcp-plugin/wrangler.toml` under `[vars]`. An invalid value turns pairing links off rather than pointing them at the wrong host, and `PUBLIC_ORIGIN=<value> bun run mcp:doctor` names the problem before you deploy. The hosted deployment needs no setting: it uses `https://gbb.salir.one`, the address its requests arrive at.

To try it without deploying, run the Worker on your laptop and expose it through a tunnel. Start the tunnel first, then pass its address to the Worker so links open through the tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:8787   # prints https://<tunnel-host>
wrangler dev --config packages/mcp-plugin/wrangler.toml --ip 127.0.0.1 --port 8787 \
  --var PUBLIC_ORIGIN:https://<tunnel-host>      # add https://<tunnel-host>/mcp in Grok Bot
```

The [connection guide](docs/guides/grokbot-connection-guide.md) covers health checks, troubleshooting and what each hosted piece does. The website-filling preview needs extra components and secrets, which the [companion README](packages/mcp-plugin/README.md) describes.

Self-hosting this project is not the same as using a self-hosted Bitwarden or Vaultwarden _server_. The access page currently connects only to Bitwarden Cloud, US or EU, whichever way you run the companion.

## Security model

Security is the product, so here is the honest version.

**What stays on your device:** your master password, your vault keys and your decrypted vault. They live only in the memory of your access page.

**What Grok Bot sees:** the approval decision, connection status and opaque handles. It never sees a password, a TOTP code or seed, or a Bitwarden item ID. These rules are written down as [requirements](docs/spec/04-requirements.md) and tested on every change.

**What you still trust:**

- **The page code you load.** The access page is JavaScript from whoever runs the companion: us when hosted, you when self-hosted. Review the source before you use it with a real vault.
- **The relay.** Its fixed Bitwarden Cloud routes handle derived login credentials, Bitwarden session tokens and encrypted vault responses under no-storage/no-logging rules. Your master password and vault keys remain on the owner page.
- **Browser admission.** The first claim sets a per-room Secure, HttpOnly, SameSite=Lax `__Host-` cookie. Other tabs in that browser can return; another browser needs the current one-time thirty-second invitation. The long-lived page URL alone does not admit it. A stolen cookie or live invitation still grants admission; this is not device or Bitwarden-account authentication. Unfinished setup expires ten minutes after first claim.

The **staging trusted-browser preview** additionally trusts the agent-controlled browser/runtime and destination page, where selected fields become plaintext. It does not protect filled credentials against a malicious agent, browser host or service and does not qualify the protected native profile. Read the [preview trust decision](docs/adr/0042-staging-hosted-owner-extension-transport.md) before enabling it. Filling, submitting a form and being signed in are separate outcomes.

This is an independent project. Automated tests and the [scoped release-readiness verification](docs/reviews/security-audit/release-readiness-2026-12-09.md) are not a comprehensive independent security audit or deployed-service certification. Read [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## Project status

The current source release candidate is **`v0.1.0-rc.4`**, as recorded in `package.json` and the release manifest. Check the actual installed package and deployed build separately; a source version is not publication evidence.

| Capability                                                                       | Status                      |
| -------------------------------------------------------------------------------- | --------------------------- |
| Check-in, unlock on your own page, six-digit pairing, per-login Approve / Deny   | ✅ Available                |
| Approval modes (every time, 10 min, 1 h, 1 day, until disconnect) and Disconnect | ✅ Available                |
| Filling selected approved logins into a trusted Chrome browser                   | 🧪 Explicit staging preview |
| Protected native receiver, independent approval and agent observation isolation  | ⛔ Activation gates open    |
| Self-hosting the companion on your own Cloudflare account                        | ✅ Available                |
| Self-hosted Bitwarden / Vaultwarden servers                                      | 🗓️ Planned                  |
| Single sign-on accounts, organisation items, passkeys                            | 🗓️ Planned                  |
| Persistent access through a local CLI on your own machine                        | 🗓️ Planned                  |
| Grok Bot marketplace listing                                                     | 🗓️ Not submitted            |

In the default profile, approving a login records your decision and you sign in yourself. With `APP_ENV=staging` and the hosted receiver flow configured, the additional `bitwarden_browser_*` tools can arrange encrypted delivery of selected approved fields to a Chrome extension. An owner-granted current allowance may authorize input while the source remains unlocked; otherwise local Allow fill is required. Details, limits and the trust assumptions are in the [product requirements](docs/spec/03-prd.md) and the [hosted delivery decision](docs/adr/0042-staging-hosted-owner-extension-transport.md).

See the [browser journey review](docs/analysis/public-release-journeys.md) for what the Grok Bot simulation covers, known provider restrictions and public discovery results.

## For developers

The project is a Bun + TypeScript monorepo that deploys to Cloudflare Workers and Durable Objects. It runs on a single laptop with no cloud account. [`mise`](https://mise.jdx.dev/) installs the pinned toolchain.

```bash
git clone https://github.com/salir-se/grokbot-bitwarden.git
cd grokbot-bitwarden
mise trust .mise.toml && mise install
bun install --frozen-lockfile
mise run hooks:install
bun run verify       # format, types, quick tests with coverage, docs, licenses, secrets
bun run verify:full  # same static checks and the complete nine-layer test suite
```

Where to go next:

- **[Documentation hub](docs/README.md)** has the specification, architecture, decision records and runbooks.
- **[Architecture and hosting map](docs/architecture/hosting-map.md)** gives C4 diagrams of every component and where it runs.
- **[Packages](packages/)**: each package has its own README with its responsibilities, an architecture diagram and how it is tested.
- **[Release candidates](docs/architecture/release-candidates.md)** describes how releases are proposed, tagged, assembled and published.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) first. Tests come first and are written in Given / When / Then style, coverage stays at 85% or more, and `bun run verify` must pass locally before you open a pull request. Use [Conventional Commits](https://www.conventionalcommits.org/) so the changelog builds itself.

Found a security issue? Do not open a public issue: follow [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE) covers project code. Preserve separately licensed notices. The [licensing and attribution inventory](docs/architecture/licensing-and-attribution.md) identifies development skill licenses, the narrow standalone/runtime and video-tool qualifications, and unresolved supplied-artwork provenance. It does not grant trademark rights.

_Bitwarden is a trademark or registered trademark of Bitwarden, Inc. in the United States and/or other countries. This is an independent open-source project, compatible with the open [Bitwarden Agent Access protocol](https://github.com/bitwarden/agent-access), and is not affiliated with or endorsed by Bitwarden, Inc. or SpaceXSI._
