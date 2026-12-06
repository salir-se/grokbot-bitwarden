# Locked release automation tool

This isolated directory pins **release-please 17.12.0**, with **Ajv 8.18.0** and **ajv-formats 3.0.1** for offline schema/behavior qualification. It is not a Bun app workspace, application dependency or shipped artifact. Never import it into application packages, a standalone binary or the extension. The [candidate operator runbook](../../docs/architecture/release-candidates.md) explains the proposal-only boundary.

The independent Bun lock records every transitive version and registry integrity. The fresh write job downloads only this manifest and lock at its source SHA, validates their workflow-owned SHA256 digests, and installs with `--frozen-lockfile --production --ignore-scripts` without a token. No project checkout, lifecycle scripts or cached project state run in that job. Trusted setup writes Bun 1.4.5 directly into that tool directory’s `mise.toml`, persists only its scoped trust path and leaves action environment loading disabled; it does not rely on the action’s workspace-relative inline configuration. Later Bun consumers run from that configured directory so shims resolve its pin. The wrapper and actual release-please CLI both explicitly run with Bun, without a Node fallback. Only the final supported `release-pr` CLI invocation receives write identity. Updating either input requires updating the two digests in the workflow; the extracted verifier tests reject stale digests.

## Local qualification

```bash
bun install --cwd tools/release-please --frozen-lockfile --ignore-scripts
bun run qualify:release-please
(cd tools/release-please && bun audit)
```

The qualifier validates the actual pinned upstream JSON schemas and drives the real CLI handler against synthetic SCM methods. It proves first/next RC selection, draft PRs, and workflow-owned RC precedence over both commit and pull-request-body stable-version overrides. Unexpected SCM methods fail the fixture; no real token or network write is used. Unit/workflow tests additionally reject human overrides and execute the actual inline verifier/adapter under tampering and error cases.

## External tool license inventory

release-please itself is Apache-2.0. Its already-adopted external release-automation dependency tree is treated separately from the unchanged, stricter application dependency gate. This is a narrow boundary for this tool, not a general exemption for repository dependencies. The qualified full tool install contains 169 package instances; these nine instances declare terms outside the application's six-term allowlist:

| Package/version                                | Declared license |
| ---------------------------------------------- | ---------------- |
| `@isaacs/nonrecursive-glob-match@1.1.0`        | BlueOak-1.0.0    |
| `argparse@2.0.1`                               | Python-2.0       |
| `minimatch@11.0.10`                            | BlueOak-1.0.0    |
| `spdx-exceptions@2.5.0`                        | CC-BY-3.0        |
| `spdx-license-ids@3.0.24`                      | CC0-1.0          |
| `type-fest@0.6.0`, `0.8.1`, `0.18.1`, `3.13.1` | (MIT OR CC0-1.0) |

All other qualified instances declare the application's allowed permissive terms. These external tool/data terms do not authorize any application import, bundle or redistribution. Upstream license files remain in the installed tool tree. This inventory does not establish third-party notices for a compiled Bun runtime or a future binary release. Reinspect the complete installed tree and audit when updating the lock. The initial frozen production install and full qualification-tree audit reported no vulnerabilities on 2026-12-02; that is a dated observation, not an enduring guarantee.

## CI audit remediation (2026-12-06)

The full-severity isolated audit rejected the earlier 17.6.0 lock because `code-suggester` pulled `glob@7.2.3`, covered by [the absolute-ignore-path advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). Updating glob across seven major versions underneath code-suggester would bypass its declared API contract. Instead, [upstream release-please 17.12.0](https://github.com/googleapis/release-please/blob/v17.12.0/package.json) removes code-suggester entirely. The exact upstream tool pin, schema URL, workflow input digests and CLI version check move together. The audit command, severity handling, candidate window, identity separation and application license gate remain unchanged.

Fresh frozen full and production-only installs contain 169 and 163 installed package instances, respectively, and both locked-tree audits are clean. The same nine external-tool license exceptions above remain; there are no new declared license terms. The real 17.12.0 schema/strategy/CLI qualifier still proves the first/next candidate, draft proposals, stable-override precedence and zero network writes. CI's existing unfiltered `bun audit` is the regression gate: the old locked tree reproduces the failure, and the updated tree passes without an advisory waiver.
