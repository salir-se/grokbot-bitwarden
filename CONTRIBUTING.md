# Contributing to `grokbot-bitwarden`

Thank you for your interest in contributing! Please read [`AGENTS.md`](AGENTS.md) first for our core engineering, TDD/BDD, coverage, documentation, and communication principles. This repository uses a **100% native Bun + TypeScript monorepo** managed by [`mise`](https://mise.jdx.dev) and [`lefthook`](https://github.com/evilmartians/lefthook).

## Prerequisites

1. Install [`mise`](https://mise.jdx.dev) (`curl https://mise.run | sh`).
2. Run `mise install` in the repository root — this automatically installs the pinned versions of `bun`, `sops`, `age`, `lefthook`, and `wrangler` from [`.mise.toml`](.mise.toml).
3. Install dependencies and git hooks:
   ```bash
   bun install --frozen-lockfile
   mise run hooks:install
   ```

## Local Verification (Required Before Opening a PR)

Run the local quality, security, and documentation gate directly via `bun` (`mise` guarantees the pinned toolchain is installed):

```bash
bun run format
bun run verify
```

Both Git hooks run the quick tests and keep their offline secret scans. Use `bun run verify:full` for nightly and release qualification, including browser, security and chaos tests. The routine gate includes the following checks.

- `bun --config=.bunfig.toml fmt --no-script --check` (formatting — no Biome/Prettier)
- `bun --config=.bunfig.toml check --no-script` (TypeScript typechecking — no `tsc`)
- `bun run test:quick` (unit, contract, protocol and selected integration and tooling tests with at least 85% line and function coverage)
- `bun run check:spec` and `bun run scripts/check-docs-links.ts` (generated single-file spec parity; broken local Markdown links and `#anchor` targets, checked against GitHub heading slugs, across root `*.md`, `docs/`, `packages/`, `plugins/`, `schemas/`, `sites/` and `tools/`; every package `README.md` present with a Mermaid diagram; and full Mermaid 12.1.0 validation via `pele`)
- `bun run scripts/check-licenses.ts` (hard-fails on GPL/AGPL/LGPL dependencies)
- `bun run scripts/check-sops-secrets.ts` (verifies root `*.enc.json` files are fully SOPS-encrypted JSON)

## Contribution Standards

- **Commits:** Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`) — `release-please` generates changelogs and SemVer releases automatically.
- **Vocabulary & Specs:** Read [`docs/vocabulary/README.md`](docs/vocabulary/README.md) before changing domain terms, tool schemas, or UI copy.
- **Every Package Needs a C4 `README.md`:** Any new workspace under `packages/*` must include a `README.md` explaining responsibilities, a Mermaid C4 overview, and how it is tested.
- **Secrets & Privacy:** Never commit `.secrets/age.key`, plaintext `.env` files, or plaintext credentials. Operator secrets are the committed SOPS files `.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, and `.env.ci.enc.json` ([runbook](docs/architecture/environment-and-secrets.md)).
- **Permissive Licenses Only:** Only Apache-2.0, MIT, BSD, or ISC dependencies are permitted (`ADR-010`, `ADR-012`).
- **Security Issues:** Report vulnerabilities privately via [`SECURITY.md`](SECURITY.md).
