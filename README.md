<div align="center">

<img src="packages/mcp-plugin/assets/brand/gbb-app.svg" alt="" width="96" height="96">

# Grok Bot × Bitwarden

**Let your AI agent sign in with your Bitwarden logins, and approve each one from your phone.**

Your vault unlocks on your own device, never in the chat. Grok Bot asks for a login, you see which website it is for, and you allow or deny it.

[![CI](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/ci.yml/badge.svg)](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/ci.yml)
[![E2E](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/e2e.yml/badge.svg)](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/e2e.yml)
[![Release](https://img.shields.io/github/v/release/salir-se/grokbot-bitwarden?include_prereleases&label=release)](https://github.com/salir-se/grokbot-bitwarden/releases)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

[**Quick start**](#quick-start) · [Watch the demo](https://www.youtube.com/watch?v=_19ALsM28sg) · [How it works](#how-it-works) · [Security](#security-and-privacy) · [Status](#project-status) · [Docs](#documentation)

<a href="https://www.youtube.com/watch?v=_19ALsM28sg"><img src="docs/assets/access-page-approval.webp" alt="The access page asks: Allow this fill? It names https://login.example.com and the requested username, password and one-time code, with a login chooser and the buttons Allow fill and Deny." width="520"></a>

_The access page on your device, shown with sample data. [Watch a two-factor sign-in (1:31)](https://www.youtube.com/watch?v=_19ALsM28sg), filmed with a simulated Grok Bot and a test website._

</div>

> [!WARNING]
> **This is a release candidate.** Start with a test login, not your main vault. Browser filling is a preview that trusts the browser your agent uses. [What that means for you](#security-and-privacy).

## Why this exists

AI agents can do real work on the web, but most of that work starts with a sign-in. Today you paste a password into the chat, copy your logins into another vault, or unlock your whole password manager in the agent's browser.

This project adds a step you control. Your vault opens on your own phone or computer, and the agent can only ask. You choose which login it gets, for which website and for how long.

|                                         | Paste it into the chat | Unlock your vault in the agent's browser |      Grok Bot × Bitwarden      |
| --------------------------------------- | :--------------------: | :--------------------------------------: | :----------------------------: |
| Password stays out of the chat          |           ❌           |                    ✅                    |               ✅               |
| Rest of your vault stays on your side   |           ✅           |                    ❌                    |               ✅               |
| You approve each login                  |           ❌           |                    ❌                    | ✅ or for a time limit you set |
| You can withdraw access from your phone |           ❌           |                    ❌                    |               ✅               |
| Agent's browser never holds the login   |           ❌           |                    ❌                    | ❌ if you use browser filling  |

## Features

- **Approve from your phone.** Each request names the website and the fields it needs. Allow or deny it with one tap.
- **Set a time limit instead.** Allow requests for ten minutes, an hour, a day or until you disconnect.
- **Fill usernames, passwords and one-time codes.** The preview extension types approved fields into the agent's Chrome. Grok Bot receives a status, not the value.
- **Pair with a six-digit code.** One code links one Grok Bot connection to your page.
- **Stop everything with Disconnect.** It clears approvals and time limits. If your unlocked page goes offline, new requests are suspended within five seconds.
- **Keep a record.** Download a log of requests, approvals and fill results. It contains no passwords or account e-mails.
- **Run it yourself.** The companion deploys to your own Cloudflare account.

## Quick start

You need Grok Bot with custom connectors and a [supported Bitwarden Cloud account](#compatibility). Nothing to install for approvals.

1. Open **[gbb.salir.one](https://gbb.salir.one)**, copy the setup prompt and paste it into Grok Bot.
2. Ask Grok Bot: _"Do a Bitwarden check-in."_ Scan the QR code within three minutes. If you need a link instead, ask for it privately with previews disabled.
3. Open the invitation on your phone or in another browser outside Grok Bot and unlock Bitwarden there.
4. Read the six-digit code on your page to Grok Bot.

**It worked if** your page shows **Connected**. Keep the page open, ask Grok Bot to request a login for a website, and the request appears on your page.

**To let Grok Bot fill logins,** the setup prompt also guides it through adding our Chrome extension to a separate browser profile. Install it in Grok Bot's browser, not your own, in one of two ways:

- **[Chrome Web Store][store]:** Chrome keeps it up to date. Google reviews each release, so this version can be older.
- **[ZIP download][zip]:** the newest build. You load it as an unpacked extension and update it by hand.

Filling a form is not the same as being signed in, so ask Grok Bot to submit the form and check the result.

**To finish,** press **Disconnect** on your page. This does not sign you out of websites that are already signed in.

<details>
<summary>Add the connector by hand</summary>

In Grok Bot open **Connect apps → Add a custom connector**, enter these values, then choose **Add plugin**.

| Setting        | Value                       |
| -------------- | --------------------------- |
| Name           | Grok Bot Bitwarden          |
| Type           | Remote HTTPS                |
| Server URL     | `https://gbb.salir.one/mcp` |
| Authentication | leave empty                 |

Your team may need an administrator to approve custom connectors.

</details>

<details>
<summary>Check that the hosted service is up</summary>

```bash
curl https://gbb.salir.one/health
```

```json
{
  "ok": true,
  "service": "mcp-plugin",
  "track": "track2_public_mcp_companion",
  "secretHandling": "none"
}
```

</details>

## Host it yourself

Run the companion on your own Cloudflare account to control the page code that handles your vault.

```bash
git clone https://github.com/salir-se/grokbot-bitwarden.git
cd grokbot-bitwarden
mise trust .mise.toml && mise install
bun install --frozen-lockfile
wrangler login
cd packages/mcp-plugin && wrangler deploy
```

You need [mise](https://mise.jdx.dev/getting-started.html), activated in your shell. It installs the pinned Bun and Wrangler. `wrangler deploy` prints your address. Use it, followed by `/mcp`, as the server URL in Grok Bot.

`mise` prints `SOPS` decryption errors in a fresh clone. They concern the maintainers' encrypted settings, and you can ignore them.

A default deployment records your decisions and does not fill logins. Filling needs [extra configuration](packages/mcp-plugin/README.md). To use your own domain or try it through a tunnel first, follow the [connection guide](docs/guides/grokbot-connection-guide.md#local-developer-connection). To remove the deployment, run `wrangler delete` in the same folder.

## How it works

```mermaid
sequenceDiagram
  actor You
  participant Page as Your access page
  participant Companion as Companion (Cloudflare)
  participant Grok as Grok Bot
  participant Chrome as Agent's Chrome + extension
  You->>Page: Unlock Bitwarden
  You->>Grok: Read out the six-digit code
  Grok->>Companion: Request a login for a website
  Companion->>Page: Show the request
  You->>Page: Allow or deny
  Companion-->>Grok: Status only
  opt Browser filling preview, if you allowed it
    Page->>Companion: Approved fields, encrypted for the extension
    Companion->>Chrome: Pass on the encrypted fields
    Chrome->>Chrome: Fill the sign-in form
  end
```

Your page decrypts the vault in its own memory. The companion passes messages between your page, Grok Bot and the extension. It also relays your page's traffic to Bitwarden Cloud. The [hosting map](docs/architecture/hosting-map.md) shows every component and where it runs.

## Security and privacy

**Stays on your device:** your master password, your vault keys and your decrypted vault.

**Grok Bot's tools return:** decisions, status, account labels and temporary references. They do not return passwords, one-time codes or Bitwarden item IDs. These rules are [written requirements](docs/spec/04-requirements.md) with automated tests.

**You still have to trust:**

- **The page code.** Whoever runs the companion serves the page that unlocks your vault. That is us on `gbb.salir.one`, or you if you host it.
- **The relay.** It handles your Bitwarden session tokens and encrypted vault data. It is designed not to store or log them.
- **The agent's browser, if you use filling.** An approved password becomes readable in that browser and on the website. A malicious agent, extension or page there could read it.
- **Your pairing link.** Whoever opens a new link first can claim it. Do not share it.

There has been no independent security audit. We publish our own [release-readiness review](docs/reviews/security-audit/release-readiness-2026-12-09.md) and its limits.

Found a vulnerability? Report it privately through [SECURITY.md](SECURITY.md).

## Compatibility

| What               | Supported                                                                             | Not supported yet                                                                  |
| ------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Bitwarden accounts | Bitwarden Cloud, US and EU, with a master password                                    | Single sign-on accounts, organisation items, self-hosted Bitwarden and Vaultwarden |
| Two-step login     | Authenticator app, e-mail                                                             | Passkeys, security keys and other methods                                          |
| Browser filling    | Chrome, on standard sign-in forms, including frames from the same address             | Frames from another address, website passkeys                                      |
| Websites           | Sign-in fields recognised on 91 of 100 surveyed pages ([directory][compat], Dec 2026) | Some sites block automated browsers. The survey did not test completed sign-ins    |

The survey describes the newest extension build. The [Chrome Web Store][store] version can be older and recognise fewer websites.

[compat]: https://gbb.salir.one/compatibility
[zip]: https://gbb.salir.one/downloads/gbb-trusted-receiver.zip
[store]: https://chromewebstore.google.com/detail/grok-bot-bitwarden-receiv/nnladafkbldkdndnelahofmgkdcldipd

**Choose something else if** you need unattended sign-ins with nobody available to unlock the vault, a self-hosted Bitwarden server, or a product with an audit and a support contract.

## Project status

The source is at release candidate **`v0.1.0-rc.4`**. Published downloads can be older, so check the [releases page](https://github.com/salir-se/grokbot-bitwarden/releases).

| Capability                                                    | Status            |
| ------------------------------------------------------------- | ----------------- |
| Pairing, unlock on your own page, approve or deny, Disconnect | ✅ Available      |
| Time-limited approvals                                        | ✅ Available      |
| Hosting the companion on your own Cloudflare account          | ✅ Available      |
| Filling logins into the agent's Chrome                        | 🧪 Preview        |
| Filling that hides the password from the agent's browser      | 🚧 Not available  |
| Self-hosted Bitwarden and Vaultwarden servers                 | 🗓️ Planned        |
| Single sign-on accounts, organisation items, passkeys         | 🗓️ Planned        |
| Approving from a terminal on your own machine                 | 🚧 In development |
| [Chrome Web Store][store] extension, by direct link           | 🧪 Preview        |
| Grok Bot marketplace listing                                  | 🗓️ Not submitted  |

The npm packages are early placeholders. You do not need them. The [release checklist](docs/runbooks/operator-ga-checklists.md) lists what remains before a stable release.

## Questions and problems

<details>
<summary>The link expired or says it is already in use</summary>

Links last three minutes and work for the first browser that opens them. Ask Grok Bot for a new check-in.

</details>

<details>
<summary>I approved a login, but nothing was filled</summary>

Without the Chrome extension, an approval only records your decision and you sign in yourself. With the extension, open its popup and check that it is connected. After a restart it needs a new six-digit code.

</details>

<details>
<summary>Requests stopped arriving</summary>

Your access page must stay open and unlocked. Phones can suspend pages in the background, so bring the page back to the front.

</details>

<details>
<summary>Can Grok Bot see my password?</summary>

Not through its tools or the chat. If you use browser filling, the password is in a page the agent controls, so treat that browser as trusted.

</details>

<details>
<summary>A website is not recognised</summary>

Check the [compatibility directory][compat], then [report the website](https://github.com/salir-se/grokbot-bitwarden/issues/new?template=website_compatibility.yml). Leave out private addresses and account details.

</details>

## Documentation

| I want to…                        | Read                                                             |
| --------------------------------- | ---------------------------------------------------------------- |
| Connect Grok Bot or fix a problem | [Connection guide](docs/guides/grokbot-connection-guide.md)      |
| Configure my own companion        | [Companion README](packages/mcp-plugin/README.md)                |
| Understand the Chrome extension   | [Receiver README](packages/browser-receiver/README.md)           |
| Review the security design        | [Security principles](docs/architecture/security-principles.md)  |
| See the components                | [Architecture and hosting map](docs/architecture/hosting-map.md) |
| Know why something was built so   | [Decision records](docs/adr/README.md)                           |
| See what changed                  | [Changelog](CHANGELOG.md)                                        |
| Browse everything                 | [Documentation index](docs/README.md)                            |

## Contributing

Bug reports, website reports and pull requests are welcome. [Open an issue](https://github.com/salir-se/grokbot-bitwarden/issues/new/choose) or read [CONTRIBUTING.md](CONTRIBUTING.md) to start.

The project is a Bun and TypeScript monorepo. After cloning, this installs the tools and runs the standard checks:

```bash
mise trust .mise.toml && mise install
bun install --frozen-lockfile
mise run hooks:install
bun run verify
```

Maintained by [Salir Se](https://github.com/salir-se). Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

Project code is licensed under [Apache-2.0](LICENSE). Some bundled artwork and development files have [separate or unresolved terms](docs/architecture/licensing-and-attribution.md).

Bitwarden is a trademark or registered trademark of Bitwarden, Inc. in the United States and/or other countries. This is an independent open-source project and is not affiliated with or endorsed by Bitwarden, Inc. or SpaceXSI.

---

<div align="center">

**Tried it?** [Tell us which websites worked](https://github.com/salir-se/grokbot-bitwarden/issues/new?template=website_compatibility.yml), or star the repository to follow the stable release.

<a href="https://www.producthunt.com/products/grok-bot-bitwarden?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-grok-bot-bitwarden"><img alt="Grok Bot Bitwarden on Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1347631&amp;theme=neutral"></a>

</div>
