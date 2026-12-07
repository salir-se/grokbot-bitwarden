# ADR-019: Offline secret scanners in Git hooks

**Date**: 2026-12-02
**Status**: Proposed — implementation requested by the repository owner; production credential-release gates are unchanged.
**Superseded by**: None

## Context

The SOPS guard validates encrypted operator-secret files, but does not detect credentials accidentally added elsewhere or hidden in an outgoing intermediate commit. The owner explicitly requested Gitleaks and TruffleHog in Git hooks. Both tools must inspect Git-owned content without sending candidate credentials to providers or exposing them in diagnostics.

## Decision

- Pin qualified Lefthook 2.1.1, Gitleaks 8.30.1 and TruffleHog 3.100.1 in `.mise.toml`. Run one shared wrapper in both normal Lefthook hooks. Missing or mismatched tools, malformed reports, unsupported Git state and scanner failures block the action.
- Run pre-commit sequentially with fail-fast behavior. Native Bun formats private copies of only changed staged TS/JS/JSON blobs using the repository configuration and relative paths, preserving ignore patterns. The wrapper writes formatted blobs directly to the caller’s Git index, including a legitimate temporary index. It updates a working-tree file only when every path component is non-symlink, the file is regular and its bytes still match the original staged blob; unstaged edits remain untouched. Remove automatic whole-file restaging. The scanner then snapshots only added, copied, modified or type-changed staged paths. Unchanged tracked files, deletions and untracked bytes are excluded; renames scan as additions and unborn branches are supported.
- For pre-push, run scanners first in an explicitly ordered, fail-fast sequential hook before application checks, and consume the actual four-field Git ref updates through Lefthook stdin. Scan every changed blob in every outgoing commit, including comparisons against all merge parents, plus commit messages and annotated-tag payloads. New remote branches conservatively scan all reachable history. Deleted refs publish no content. Missing remote ancestry fails closed: fetch it before retrying. No remote fetching or provider access occurs during scanning.
- Materialize immutable blobs incrementally into private scratch directories under the system `TMPDIR`; deduplicate by blob and repository path. Symlink blobs become regular target-text files, so the scanners cannot follow them outside the snapshot. Reject unsupported submodule/conflicted index states, incomplete shallow history and tags targeting non-commit objects. Remove scratch state on success and failure.
- Preserve scanner provider rules. Disable repository ignore comments/ignore files. TruffleHog runs with `--no-verification`, `--no-update` and `--no-verification-cache`, and retains verified, unverified and unknown findings. Formatter filenames are read internally rather than interpolated into the hook command. Native formatter and scanner stdout/stderr is captured privately and discarded; wrapper output exposes only fixed status and counts, never candidate values, filenames, subjects or raw scanner errors.
- Allow only reviewed public fixtures by the intersection of scanner, detector rule, exact repository path and SHA256 of the candidate. The checked-in allowlist explains each public source/fixture, including historical paths. A different value, rule or path blocks. Never exempt whole fixture directories or arbitrary tests.
- Gitleaks is MIT-licensed. **TruffleHog's AGPL-3.0 license is a narrowly authorized exception for this user-requested, separately installed development executable.** Do not import it, bundle it, or redistribute it with the application, standalone binaries or extension. The permissive dependency-license gate stays unchanged. Accepted architecture records remain immutable.


Application checks use a small allowlisted wrapper for the existing format/type/test/docs/license/SOPS/actionlint commands. It drains and discards both diagnostic streams and reports only a fixed check name/status, with a ten-minute execution bound and fail-closed exit/signal handling. This also protects unstaged values: index/history scanners can correctly pass while a later working-tree check fails on an unstaged credential-bearing literal. No arbitrary command or bypass interface exists. Ordinary manual Bun/actionlint commands remain available for private investigation; never paste candidate-bearing diagnostics into shared logs or chat.

## Hook version qualification

Lefthook 2.2.4 failed the actual installed-hook contract under CI settings: its unconditional partial-change stash rejected an unborn first partial commit before any formatter/scanner job ran. The same contract passes with 2.1.1, including private diagnostics, unchanged unstaged bytes, temporary indexes, fail-fast ordering and real push stdin. Pin 2.1.1 rather than mutable `latest`; no hook/check is skipped and standard installation remains unchanged. Requalify all these cases before any upgrade. The rejected behavior follows the [2.2.4 automatic stash guard](https://github.com/evilmartians/lefthook/blob/v2.2.4/internal/run/controller/guard.go).

## Consequences

Commits and pushes take additional local scan time. A new branch may scan substantial history; there is no silent history cap. Git hooks remain local safeguards, not proof that a credential is inactive or that production activation is approved. A blocked candidate must be investigated without printing it. If it is real, rotate/revoke it and remove it from the index and outgoing history before retrying; deletion in a later commit is insufficient.

The scanners do not replace SOPS encryption, runtime redaction, canary tests, private vulnerability reporting, or fresh human approval for each real credential release. Installing the scanners may access official release servers; **hook scanning** performs no update check or credential verification.

## Validation

Actual pinned scanners and installed Lefthook hooks must block synthetic credentials in both modified staged content and outgoing history, without printing them. Tests also cover formatter diagnostic/filename privacy, fail-fast application-check markers, temporary-index commits, staged-only formatting and partial index/working-tree separation, untracked exclusion, merge-only changes, commit messages, new branches, deletion, symlink safety, missing tools, malformed/error reports, narrow allowance boundaries and secret-bearing filenames. Full formatting, typecheck, coverage, documentation, permissive dependency-license, SOPS and audit gates remain required.

## References

- [Gitleaks CLI and default configuration](https://github.com/gitleaks/gitleaks)
- [TruffleHog offline flags and licensing](https://github.com/trufflesecurity/trufflehog)
- [Lefthook fail-fast sequential execution](https://github.com/evilmartians/lefthook/blob/v2.1.1/docs/mdbook/configuration/piped.md)
- [Scanner wrapper](../../scripts/scan-secrets.ts), [precise public-fixture allowances](../../scripts/secret-scanner-allowlist.json), [secret handling runbook](../architecture/environment-and-secrets.md)
