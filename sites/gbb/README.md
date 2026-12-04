# Grokbot Bitwarden install site

The owner-selected UI uses the Bitwarden website/login visual language: blue illustrated welcome areas, white working surfaces, rounded outlined controls, clear focus indicators and responsive desktop/mobile layouts. Illustrations are original inline SVG and fonts use local system fallbacks. The install page preserves its connector/CLI copy controls and capability facts; the access-page template lives in `packages/mcp-plugin/src/pairing-page.ts`. Approval is not described as credential input or successful website sign-in. Local render evidence is under ignored `.output/ui-review/`.

Public page at `https://gbb.salir.one`. It gives copyable steps for the Grok Bot custom connector at `https://gbb.salir.one/mcp` and for `bunx @salir/grokbot-bitwarden-cli` on the owner's machine. The connector steps walk through the whole journey: after adding the connector, the owner asks Grok Bot for a Bitwarden check-in, opens the access page from the QR code or the three-minute link, unlocks Bitwarden on that page and approves Grok Bot with a six-digit code, then keeps the page connected while Grok Bot works and chooses Disconnect to withdraw access. The FAQ covers whether Grok Bot can sign the owner in to a website (it cannot; each login is decided on the access page) and which Bitwarden accounts the page supports. The page links to Buy me a coffee at `https://buymeacoffee.com/salir`. Requests to `/mcp`, `/pair/*`, `/vault/identity/*` and `/vault/api/*` are forwarded to the staging companion; the last two are the access page's route to its vault (ADR-034). The Worker code and `wrangler.toml` must agree on that list, and `worker.test.ts` fails when they do not. The page does not read a Bitwarden vault.

```mermaid
flowchart LR
  visitor[Visitor] --> page[Install page]
  page --> grok[Grok Bot connector steps]
  page --> cli[Local CLI steps]
  page --> facts[SEO and answer-engine facts]
```

## Build and test

```bash
bun install --frozen-lockfile
bun run build:site
bun run smoke:site
```

The site is a root workspace member, so one root install provides its React dependencies.
`bun run smoke:site` runs `scripts/test/install-site.test.ts`, which executes
`smoke.test.tsx` and `worker.test.ts` in the tooling layer of the repository test pyramid.

The smoke test renders the page with Bun and React, bundles the browser script with `Bun.build`, and checks the Grok Bot block, the CLI block, the canonical URL, and the answer-engine files.

The install build vendors the shared page fonts under `/fonts/` with their full Apache-2.0 notices. Roboto Slab headings and Roboto Condensed text load from this origin, with system fallbacks; no runtime Google Fonts request is made. The companion serves identical bytes for its access page.
