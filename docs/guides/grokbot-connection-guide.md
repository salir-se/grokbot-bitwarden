# Connecting Grok Bot to This Project

The operator is **Salir Se**, GitHub organisation `salir-se`. Its documented install target is [https://gbb.salir.one](https://gbb.salir.one), and the connector address is [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp). Add the complete `/mcp` address as a custom remote HTTPS connector. A homepage, repository URL, health endpoint or relay WebSocket URL is not an MCP endpoint.

This guide describes **source release candidate `v0.1.0-rc.4`**, reviewed on 2026-12-09. It does not attest that an endpoint currently runs that source, that a registry package is published, or that a real Grok Bot account/phone journey passed. Record the deployed build label, source SHA and receiver receipt during the [operator smoke](../runbooks/track2-companion-deployment-and-grok-verification.md). Marketplace publication remains unqualified; no submission evidence is recorded here.

## Choose the intended profile

| Profile | What it does | Required trust and limits |
| --- | --- | --- |
| Default Track 2 MCP companion | Check-in, owner-page unlock, two-sided confirmation and login decision records | No website input. Public guidance/pairing tools are separate from optionally configured OAuth-protected owned metadata. |
| Explicit staging trusted-browser preview | Additional `bitwarden_browser_pair`, `bitwarden_browser_fields`, `bitwarden_browser_accounts` and `bitwarden_browser_fill` tools arrange selected-field delivery to the Chrome receiver | Requires `APP_ENV=staging` and the configured receiver flow. Trusts the agent browser/runtime, service and destination page; does not provide malicious-agent or host confidentiality. |
| Protected native profile | Restricted receiver owns approved items; opaque host controller and independent authority enforce native approval/observation boundaries | Local implementation and fixture evidence exist, but real platform registration, genuine fresh Bitwarden approval, deployed isolation and other activation gates remain open. Keep production disabled. |

The preview's additional trust is an owner-selected staging policy, not proof of the protected native guarantees. Read the [staging transport decision](../adr/0042-staging-hosted-owner-extension-transport.md) and [current allowance/account-discovery rules](../adr/0045-hosted-fill-allowances-and-account-discovery.md). Installing a normal unlocked Bitwarden extension or a plugin ZIP does not establish either receiver profile.

## Connect and control access

1. Add a custom connector with Name **Grok Bot Bitwarden**, Type **Remote HTTPS**, Server URL **`https://gbb.salir.one/mcp`**. Leave authentication empty for the default public pairing journey. OAuth-protected owned metadata requires separately provisioned issuer/resource configuration and client authentication; never paste a production bearer token into chat or `mcp.json`.
2. Ask Grok Bot for a **Bitwarden check-in**. `bitwarden_pairing_guide` returns a bootstrap QR/link, valid for three minutes while unopened. Open it on your own phone or trusted browser outside the agent browser. Scan the QR first. Fetching the QR image does not claim access. Opening the link does, even through a chat preview. If you need the link, ask for it privately as inline code with previews disabled. Request a fresh check-in if the wrong browser claimed it.
3. Unlock on that page with a classic Bitwarden Cloud US/EU account. The page supports authenticator-app/e-mail second factors and the e-mailed new-device code. Single sign-on, unsupported second factors and organisation items are refused. Master passwords and vault keys remain in owner-page memory. The fixed cloud relay handles derived login credentials, session tokens and encrypted responses under no-storage/no-logging rules.
4. Read the six-digit code to Grok Bot for `bitwarden_pairing_confirm`. Each code lasts 120 seconds within a fixed ten-minute setup window starting at first claim. Code renewal, refresh, polls, invitations and repeated unbound Disconnect cannot extend that window. Successful confirmation clears it. Disconnect after a completed binding starts one fresh ten-minute verification window on the retained page.
5. Keep an unlocked source page connected. **Page connection** describes the page’s link to the service. For hosted fills, check for **Grok Bot browser paired** on the vault card. If the browser disconnects, select **Disconnect**, reconnect Bitwarden on the same page and use a fresh six-digit code with the existing Grok Bot connection. A passive admitted copy is not an unlocked source. Losing the last source suspends further requests when its server-observed heartbeat is older than five seconds. This is separate from the protected native profile's independently signed leases.
6. Choose the approval mode: ask every time, ten minutes, one hour, one day, or until disconnect. In the default profile, `bitwarden_request_login` and `bitwarden_request_result` produce decision records only; no credential lookup or website input occurs. In the staging preview, a current owner-granted hosted fill allowance may authorize input while the source remains unlocked; otherwise the owner must Allow fill locally. Notifications inform the owner and do not authorize a release.
7. Choose **Disconnect** to clear the local account and shared approvals/allowances. It returns the admitted page to login; a new account needs fresh verification. It cannot undo completed website input, submission or a website session. Permanent room revocation and deadline expiry are separate terminal actions.

Lock, Disconnect and page teardown clear owned buffers and references; they do not prove erasure from the entire JavaScript heap, an offline browser or destination session.

## Browser admission: a page URL alone is insufficient

The first successful claim sets a separate cookie for that room, named `__Host-gbb-browser-*`, with `Path=/; Secure; HttpOnly; SameSite=Lax` and no Domain attribute. The server stores its hash. Page JavaScript and MCP results do not receive the cookie value. Tabs in the same admitted browser can return while the room remains valid.

A different browser that knows only the long-lived page or WebSocket URL is refused. It needs the **current one-time thirty-second invitation**. Redemption consumes and rotates that invitation and issues the other browser its own cookie. Cookie loss or a new private-browsing context requires a current invitation or fresh pairing. A claimed bootstrap link has a five-minute retry window for its already admitted browser; that does not admit a different browser. Unfinished setup expiry returns a terminal expired page and requires a new pairing.

This is browser admission, not physical-device identity, a passkey or independent Bitwarden-account authentication. A stolen cookie or live invitation can still admit its holder. Keep bootstrap/invitation links out of logs and transcripts. Admission alone cannot unlock a vault or approve a credential release. The [browser admission and deadline decision](../adr/0039-browser-admission-and-pairing-deadlines.md) records these distinctions.

## Staging receiver preview

Use the install page's **staging** instructions and first check the actual tool catalog for the four `bitwarden_browser_*` tools. Their absence means the profile is unavailable; a version number alone cannot enable it.

Download the receiver ZIP and receipt from the same reviewed build, verify the ZIP digest, install/reload it as instructed, and compare the popup build with the receipt's version/source SHA. A download is not an installation. The accepted six-digit connection code grants one receiver enrollment within 120 seconds; the popup and owner page finish binding automatically. Receiver restart/reset or a consumed grant requires fresh confirmation.

Use account handles and safe labels to choose the intended login, then follow the existing fill operation with a stable idempotency key and fresh field handles. Selected approved fields are encrypted to the receiver; plaintext is present in its memory and the destination fields. `filled` means field input completed. Submit using ordinary browser controls and verify authentication separately. `input_unknown` requires inspection; do not silently retry with a new key. Protected native isolation is not supplied by this preview.

The [companion README](../../packages/mcp-plugin/README.md) and [receiver README](../../packages/browser-receiver/README.md) own configuration and protocol details. The [companion skill](../../plugins/grok-bitwarden/skills/bitwarden-companion/SKILL.md) contains the instructions Grok Bot follows.

## Local Developer Connection

Deploy the default Worker in your own Cloudflare account after reviewing its source and controls:

```bash
mise trust .mise.toml && mise install
bun install --frozen-lockfile
wrangler login
cd packages/mcp-plugin
wrangler deploy
```

A fresh clone selects the local configuration profile. Operator staging and production resources require explicit `MISE_ENV=staging` or `MISE_ENV=production`; never combine them. The default Worker does not enable hosted filling. Keep operator secrets encrypted and preserve the [environment separation](../architecture/environment-and-secrets.md).

Use the printed HTTPS Worker address followed by `/mcp` in Grok Bot. The standalone `/` route supplies a plain landing page. Pairing uses the incoming HTTPS origin by default. To pin one host, set `PUBLIC_ORIGIN` to a bare HTTPS origin without a path, query or fragment; invalid configuration fails closed. Review whether the alternative workers.dev address should remain available for your deployment.

For developer-only local testing, expose the loopback Worker through your own HTTPS tunnel and configure its origin explicitly:

```bash
cloudflared tunnel --url http://127.0.0.1:8787
wrangler dev --config packages/mcp-plugin/wrangler.toml --ip 127.0.0.1 --port 8787 \
  --var PUBLIC_ORIGIN:https://<tunnel-host>
```

Add `https://<tunnel-host>/mcp` in Grok Bot. A cloud client cannot reach your laptop's `localhost`. Quick tunnels are not staging/production hosting. This self-hosted **companion** still supports the fixed Bitwarden Cloud US/EU routes; custom Bitwarden/Vaultwarden-server routing remains unfinished.

## Verify the intended connection

- `GET /health` checks non-secret Worker health; it does not prove vault access, browser enrollment or sign-in.
- MCP `initialize` and `tools/list` check endpoint/protocol/catalog discovery. Optional authentication and staging configuration affect the catalog. The protocol server's generic version is not an immutable source-build receipt.
- `bun run mcp:doctor --json` checks configured local prerequisites; unavailable OAuth/metadata bindings must not be reported as live account access.
- Record connector login, browser admission, vault unlock, connection confirmation, receiver readiness, owner approval, field input, form submission and website authentication as separate evidence levels.

The plugin bundle contains a reserved `.example` endpoint until configured by an operator, and npm CLI/extension descriptors are not proof that the persistent local CLI or protected native integration is available. The [release candidate guide](../architecture/release-candidates.md), [capability matrix](../runbooks/capability-support-matrix.md) and [operator checklist](../runbooks/operator-ga-checklists.md) record the remaining publication and activation work.
