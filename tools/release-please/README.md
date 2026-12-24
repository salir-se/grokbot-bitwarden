# Locked release automation tool

This isolated directory pins **release-please 17.12.0**, with **Ajv 8.18.0** and **ajv-formats 3.0.1** for offline schema/behavior qualification. It is not a Bun app workspace, application dependency or shipped artifact. Never import it into application packages, a standalone binary or the extension. The [candidate operator runbook](../../docs/architecture/release-candidates.md) explains the proposal-only boundary.

The independent Bun lock records every transitive version and registry integrity. The fresh write job downloads only this manifest and lock at its source SHA, validates their SHA256 digests pinned in the reviewed verifier, and installs with `--frozen-lockfile --production --ignore-scripts` without a token. The job materializes only three reviewed release helpers from the workflow commit, with checkout credentials disabled. It installs no application dependencies and runs no lifecycle scripts or cached project state. Trusted setup writes Bun 1.4.5 directly into that tool directory’s `mise.toml`, persists only its scoped trust path and leaves action environment loading disabled; it does not rely on the action’s workspace-relative inline configuration. Later Bun consumers run from that configured directory so shims resolve its pin. The wrapper and actual release-please CLI both explicitly run with Bun, without a Node fallback. Only the final supported `release-pr` CLI invocation receives write identity. Updating either input requires updating the two digests in `scripts/ci/verify-release-tool-inputs.py`; direct verifier tests reject stale digests.

## Local qualification

```bash
bun install --cwd tools/release-please --frozen-lockfile --ignore-scripts
bun run qualify:release-please
(cd tools/release-please && bun audit)
```

The qualifier validates the actual pinned upstream JSON schemas and drives the real CLI handler against synthetic SCM methods. It proves first/next RC selection, draft PRs, and workflow-owned RC precedence over both commit and pull-request-body stable-version overrides. Unexpected SCM methods fail the fixture; no real token or network write is used. Unit/workflow tests additionally reject human overrides and execute the actual verifier/adapter scripts under tampering and error cases. The trusted-source allowlist and built-in-only imports are checked separately.

## External tool license inventory

release-please itself is Apache-2.0. Its already-adopted external release-automation dependency tree is treated separately from the unchanged, stricter application dependency gate. This is a narrow boundary for this tool, not a general exemption for repository dependencies. The qualified full tool install contains 173 package instances; these nine instances declare terms outside the application's six-term allowlist:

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

## Selector audit remediation (2026-12-10)

The isolated audit now rejects `css-what@6.2.2`, reached through release-please's HTML parser and `css-select@5.2.2`. Upstream release-please remains at 17.12.0. This tool directory therefore pins an override to `css-what@8.1.0`, which fixes [escaped delimiter serialization](https://github.com/advisories/GHSA-4x64-245j-54h4), [nested selector parsing](https://github.com/advisories/GHSA-2xp8-p559-r942), and [nested selector serialization](https://github.com/advisories/GHSA-9j36-46c5-8qff). This crosses the caller's declared major-version range and must be requalified on future tool updates; remove the override when upstream adopts a patched parser.

The offline qualifier resolves the parser through the real installed HTML/selector callers. It checks delimiter escaping, a 10,000-level parse/stringify round trip, HTML selection with attributes, combinators and pseudo selectors, and the release library's component/version/notes round trip. The escaping assertion fails against the old lock. The existing real schema, candidate and CLI checks also pass under pinned Bun 1.4.5. Both trusted-verifier input hashes move with the manifest and lock. The audit remains unfiltered, and the application dependency tree and license gate remain unchanged. The full tool inventory still contains 169 package instances with the same nine external-tool license exceptions; the replacement parser declares BSD-2-Clause.

## DOM traversal audit remediation (2026-12-24)

The isolated audit flagged six advisories in `domutils@3.2.2`, including [excessive processing during node selection](https://github.com/advisories/GHSA-42h4-gpjh-8xhf). The tool pins `domutils@4.1.2` beyond the range declared by `css-select@5.2.2`. Requalify HTML selection and the release notes round trip on updates. Remove the override when the upstream dependency chain selects a patched version.

The frozen full and production installs contain 173 and 167 package instances respectively, with the same nine external-tool license exceptions. The unfiltered audit, trusted input digest checks and offline release qualifier pass.
