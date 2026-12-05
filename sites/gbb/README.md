# Grokbot Bitwarden install site

The owner-selected UI uses the Bitwarden website/login visual language: blue illustrated welcome areas, white working surfaces, rounded outlined controls, clear focus indicators and responsive desktop/mobile layouts. Illustrations are original inline SVG; locally bundled Roboto Slab and Roboto Condensed fonts have system fallbacks. The install page preserves its connector/CLI copy controls and capability facts; the access-page template lives in `packages/mcp-plugin/src/pairing-page.ts`. Approval is not described as credential input or successful website sign-in. Local render evidence is under ignored `.output/ui-review/`.

Public page at `https://gbb.salir.one`. The primary copy control provides a setup prompt for Grok Bot to configure the remote connector and guide owner-side pairing without receiving vault secrets. The local-mode section lists five planned benefits and labels the current `bunx @salir/grokbot-bitwarden-cli` command as an optional version check only. The safety FAQ explains page-code trust, relay exposure, approval and revocation boundaries, API-key limitations, unsupported self-hosted connections and unfinished protected fill/hardware cutoff. `content.ts` supplies the prompt, benefit list and FAQ to HTML, structured data and `/llms.txt` together. The page links to Buy me a coffee at `https://buymeacoffee.com/salir`.

Requests to `/mcp`, `/pair/*`, `/vault/identity/*` and `/vault/api/*` are forwarded to the staging companion. The last two reach the fixed US/EU cloud vault relay. Worker code and `wrangler.toml` agree on that list; `worker.test.ts` checks the contract. The install page itself does not read a vault; the separate access page handles local unlock.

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

Both public-page footers show `v<package-version> · <eight-character-commit>` from immutable build metadata. The stamp identifies the built artifact source revision, does not fetch the latest remote commit, and labels unavailable development provenance rather than inventing a hash. It does not certify a clean working tree or a qualified release. Build/render tests verify the stamp; the access-page template uses the same metadata contract.

Setup and safety copy must describe current browser admission: first claim sets a Secure, HttpOnly, SameSite=Lax per-room cookie; same-browser tabs work, another browser needs the current one-time thirty-second invitation, and unfinished setup has a fixed ten-minute deadline until Grok Bot confirms the code. Cookie loss or terminal expiry requires a current invitation or fresh pairing. The setup countdown, invitation timer and approval-allowance durations are separate. See the [owner-selected admission and deadline rationale](../../docs/adr/0039-browser-admission-and-pairing-deadlines.md); it does not activate protected fill, API-key unlock, self-hosted routing or hardware cutoff.
