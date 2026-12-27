# ADR-045: Owner-authorized hosted fill allowances and private account discovery

**Date**: 2026-12-06
**Status**: Proposed; owner approved implementation and staging qualification
**Technology Radar**: TRIAL
**Supersedes**: None; refines Proposed staging consent behavior
**Superseded by**: None

## Context and Problem Statement

The owner successfully completed a real Grok Bot Docker Hub login using username, password and TOTP, but reported that the existing one-hour allowance still asked for every fill. That behavior followed the earlier decision-only contract and did not meet the approved hosted journey. Multiple Bitwarden logins also need a safe way for the agent to request the intended account without learning its credentials.

The owner explicitly approved timed fill authorization and website-scoped account discovery. This changes consent for the trusted staging browser profile only. The protected native provider still requires fresh approval for every credential release. The agent browser and destination website remain trusted with inserted values; this is exclusion from our MCP/chat surface, not protection from that browser runtime.

## Decision Drivers

- Honor an explicit owner choice for repeated fills without repeated prompts.
- Stop authorization on expiry, Stop allowing, lock, suspension or disconnect.
- Never convert an old decision-only allowance into secret-release authority.
- Select one account without exporting usernames, vault IDs or item titles.
- Keep automatic requests visible and notifications factual.

## Considered Options

### Keep per-fill prompts (rejected)

Preserves the previous staging contract, but fails the approved product behavior.

### Scoped owner-authorized allowance and opaque account handles (chosen)

Reuses the existing policy controls and encrypted delivery. Adds revision-bound consent checks and ephemeral metadata without a second vault index.

### Export usernames or select the first matching item (rejected)

Leaks private metadata or silently chooses an unintended account.

## Decision

For this hosted staging profile, an unlocked source may explicitly enable the existing timed or until-disconnect policy as a fill allowance. Its current revision and deadline must be checked at readiness and again before encryption/delivery. Automatic operations carry that revision; stopping or expiring it invalidates their unused authority. All normal saved-URI, same-item field availability, exact destination, target, receiver and source-generation checks still apply. An allowance cannot unlock a vault or resurrect a suspended source. Lock or suspension invalidates that source's in-flight consent and handles; after fresh unlock a new source may use the still-current owner policy only until its original expiry. Stop and Disconnect clear the policy. Previously stored grants require re-enabling once.

The account discovery MCP method asks only the current unlocked source for eligible personal logins for one exact HTTPS website. Results expose at most twenty temporary UUID handles, generic Account labels or owner-entered non-secret aliases, available field roles and an absolute expiry of at most three minutes. The source retains handle-to-item mappings only in memory and binds them to the website and generation. A handle never authorizes release. Ambiguous automatic requests return `needs_account`; the agent discovers accounts and asks for a choice rather than guessing. TOTP always belongs to the selected item.

Automatic requests appear as read-only activity. Informational push uses factual copy and the existing focus-only notification navigation; it never offers or performs approval. Manual requests keep Allow fill and Deny. Notification payloads carry no website, account label or credential.

Extension distribution publishes version-and-commit filenames, retains identical stable aliases and displays the installed version/commit. Setup instructions compare builds and explicitly reload an unpacked extension; downloading a ZIP is not installation or automatic updating.

## Consequences

### Positive Consequences

Repeated approved work can proceed while the owner observes it. Account choice is explicit and metadata remains bounded. Artifact names support actionable update instructions.

### Negative Consequences

During an active allowance the trusted agent may request eligible credentials without another gesture. Owner-entered aliases are intentionally shared metadata and must not contain secrets. Removing an allowance cannot undo fields already inserted or existing website sessions.

### Neutral Consequences

Passkeys, USB key-removal cutoff and production activation remain separate work. Actual phone push presentation and Grok's unpacked-extension update require device testing. Automated Docker fixtures supplement, but do not replace, the owner's reported real-site proof.

## Validation

Strict message contracts, server/source race and expiry tests, informational-push tests, packaging checks and the Docker Chrome/Vaultwarden journey cover manual consent, account selection, automatic login/TOTP, read-only status and Stop restoring manual consent. Staging delivery must retain exact source and archive provenance. No automated test alone establishes a security audit or universal browser erasure.

## Staging addendum — one website and account until disconnect

The owner approved an independent [website approval rollout](../reference/feature-flags/hosted-site-approvals.md) for staging. The unlocked page remembers an explicit choice in memory for the current source, exact origin, local item and displayed roles. It issues a separate approval for each matching request. The relay receives no reusable authority. The revisioned global allowance remains separate and activating it clears local website approvals. Mandatory manual exceptions and native approval rules still apply.
