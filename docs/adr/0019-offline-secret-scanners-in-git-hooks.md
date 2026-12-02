# ADR-019: Offline secret scanners in Git hooks

Status: **Proposed** — implementation requested by the repository owner; production credential-release gates are unchanged.

Date: 2026-12-02

## Context

The SOPS guard validates encrypted operator-secret files, but does not detect credentials accidentally added elsewhere or hidden in an outgoing intermediate commit. The owner explicitly requested Gitleaks and TruffleHog in Git hooks. Both tools must inspect Git-owned content without sending candidate credentials to providers or exposing them in diagnostics.

## Decision

- Pin Gitleaks 8.30.1 and TruffleHog 3.100.1 in `.mise.toml`. Run one shared wrapper in both normal Lefthook hooks. Missing or mismatched tools, malformed reports, unsupported Git state and scanner failures block the action.
- Run pre-commit sequentially. The existing formatter completes and stages its fixes before the scanner snapshots only added, copied, modified or type-changed staged paths from the index. Unchanged tracked files, deletions, untracked files and unstaged working-tree bytes are excluded; renames are scanned as additions. This also covers an initial unborn branch. The scanner never changes the index. The existing formatter can stage working-tree changes in selected files; review partial staging before committing.
- For pre-push, run scanners first in an explicitly ordered sequential hook before application checks, and consume the actual four-field Git ref updates through Lefthook stdin. Scan every changed blob in every outgoing commit, including comparisons against all merge parents, plus commit messages and annotated-tag payloads. New remote branches conservatively scan all reachable history. Deleted refs publish no content. Missing remote ancestry fails closed: fetch it before retrying. No remote fetching or provider access occurs during scanning.
- Materialize immutable blobs incrementally into private scratch directories under the system `TMPDIR`; deduplicate by blob and repository path. Symlink blobs become regular target-text files, so the scanners cannot follow them outside the snapshot. Reject unsupported submodule/conflicted index states, incomplete shallow history and tags targeting non-commit objects. Remove scratch state on success and failure.
- Preserve scanner provider rules. Disable repository ignore comments/ignore files. TruffleHog runs with `--no-verification`, `--no-update` and `--no-verification-cache`, and retains verified, unverified and unknown findings. Scanner stdout/stderr is captured privately and discarded; hook output exposes only fixed status and counts, never candidate values, filenames, subjects or raw scanner errors.
- Allow only reviewed public fixtures by the intersection of scanner, detector rule, exact repository path and SHA256 of the candidate. The checked-in allowlist explains each public source/fixture, including historical paths. A different value, rule or path blocks. Never exempt whole fixture directories or arbitrary tests.
- Gitleaks is MIT-licensed. **TruffleHog's AGPL-3.0 license is a narrowly authorized exception for this user-requested, separately installed development executable.** Do not import it, bundle it, or redistribute it with the application, standalone binaries or extension. The permissive dependency-license gate stays unchanged. Accepted architecture records remain immutable.

## Consequences

Commits and pushes take additional local scan time. A new branch may scan substantial history; there is no silent history cap. Git hooks remain local safeguards, not proof that a credential is inactive or that production activation is approved. A blocked candidate must be investigated without printing it. If it is real, rotate/revoke it and remove it from the index and outgoing history before retrying; deletion in a later commit is insufficient.

The scanners do not replace SOPS encryption, runtime redaction, canary tests, private vulnerability reporting, or fresh human approval for each real credential release. Installing the scanners may access official release servers; **hook scanning** performs no update check or credential verification.

## Validation

Actual pinned scanners and installed Lefthook hooks must block synthetic credentials in both modified staged content and outgoing history, without printing them. Tests also cover formatter restaging order, partial index/working-tree separation, untracked exclusion, merge-only changes, commit messages, new branches, deletion, symlink safety, missing tools, malformed/error reports, narrow allowance boundaries and secret-bearing filenames. Full formatting, typecheck, coverage, documentation, permissive dependency-license, SOPS and audit gates remain required.

## References

- [Gitleaks CLI and default configuration](https://github.com/gitleaks/gitleaks)
- [TruffleHog offline flags and licensing](https://github.com/trufflesecurity/trufflehog)
- [Lefthook stages fixes after the formatter command](https://github.com/evilmartians/lefthook/blob/v2.1.1/docs/mdbook/configuration/stage_fixed.md)
- [Scanner wrapper](../../scripts/scan-secrets.ts), [precise public-fixture allowances](../../scripts/secret-scanner-allowlist.json), [secret handling runbook](../architecture/environment-and-secrets.md)
