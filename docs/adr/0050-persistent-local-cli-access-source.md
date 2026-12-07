# ADR-050: Persistent local CLI access source

**Date**: 2026-12-07
**Status**: Proposed; owner resumed the CLI and approved the MVP scope and decisions below on 2026-12-07. By the owner's decision it supersedes the unmerged foreground-CLI proposal of open [pull request #84](https://github.com/salir-se/grokbot-bitwarden/pull/84).
**Technology Radar**: ASSESS
**Supersedes**: The CLI design proposed in open [pull request #84](https://github.com/salir-se/grokbot-bitwarden/pull/84) (`codex/public-cli-journey`), which was never merged; its draft decision record, requirement and story numbers were never adopted and are not live. In part [ADR-029](0029-browser-session-primary-and-local-cli-access.md), only its deferral of the optional CLI ("only after implementation is resumed"). In part Accepted [ADR-033](0033-owner-approval-modes-and-time-boxed-allowances.md) and Accepted [ADR-037](0037-owner-verified-login-requests-and-approval-modes.md), only their clauses that an allowance is set on, and changed only by, the access page. That narrowing applies while the local CLI is the authoritative source.
**Superseded by**: None

## Context and Problem Statement

[ADR-029](0029-browser-session-primary-and-local-cli-access.md) selected the open access page as the default source of Bitwarden access, and a local command-line program (CLI) as an optional source for owners who need access without keeping a tab open. The CLI part was deferred: the public package `@salir/grokbot-bitwarden-cli` only prints its version.

On 2026-12-07 the owner resumed the CLI and approved a minimum viable product (MVP) made of six pull requests. The owner also fixed how the page hands control to the CLI, which approval modes the CLI offers, and what happens when the CLI's network drops. This record keeps those decisions in one place so that the implementation pull requests can cite them.

An earlier proposal for a foreground CLI source, in open [pull request #84](https://github.com/salir-se/grokbot-bitwarden/pull/84), was never merged. It required fresh manual consent in the terminal for every fill and did not let an allowance authorize a CLI release. The owner chose the design below instead, with the page's approval modes in the terminal and a handoff from the page, and decided that this record supersedes that proposal. Nothing from it is part of the specification; where it and this record differ, this record governs.

Two facts constrain the design. First, the page source today is judged by socket state alone: a page that freezes without closing its socket keeps a connection marked active, so the five-second abrupt-loss rule of [UL-03](../spec/04-requirements.md#46-user-side-unlock-boundary) is not enforced by the server. Second, the shared decision module `packages/common/src/access-unlock.ts` already models one authoritative source, explicit CLI selection that fences the page first, and the five-second ceiling, but only tests call it.

## Decision Drivers

- **Same rules for both sources**: the CLI is a second way to supply the same source, not a separate credential engine.
- **No secrets at rest or in the process environment**: nothing typed by the owner lands in shell history, process listings, environment variables or files.
- **Bounded loss**: an unreachable source stops releases within five seconds, and a long outage needs the owner again.
- **Small, reversible delivery**: everything new is behind one server flag that is off by default.

## Considered Options

### Option 1: Handoff code shown on the unlocked page (Chosen)

The owner presses **Use local CLI** on the unlocked access page, reads a one-time code and types it into `grokbot-bitwarden connect`. The page already holds the owner's binding with Grok Bot, so the CLI inherits that binding without a second confirmation ceremony with Grok Bot.

### Option 2: A separate two-sided confirmation for the CLI

The CLI would mint its own six-digit code for Grok Bot to confirm. This repeats the binding ceremony of [ADR-035](0035-two-sided-binding-confirmation-code.md) and involves the agent in a change that only the owner should make.

### Option 3: Pairing secret passed as an argument or environment variable

Simple to script, but argument lists and environments are visible to other local processes and end up in shell history. Rejected by the owner.

## Decision

### 1. Scope

The MVP is six pull requests: (0) this record and the specification; (1) a server-side source lease for today's page; (2) a shared headless owner-source module extracted from the page; (3) server admission of the CLI and source-mode selection behind the `local_cli_source` flag; (4) local unlock in the CLI; (5) a decision-only CLI source that approves or denies login requests in the terminal.

Out of scope for now: sealed staging fill from the CLI, operating-system service files (launchd, systemd and similar) and install-site copy.

### 2. Handoff from the page to the CLI

- **Use local CLI** appears only on an unlocked, bound, non-passive copy of the access page, and only while `local_cli_source` is on.
- Pressing it shows a one-time **CLI handoff code**. The code expires 30 seconds after it is issued, is accepted at most once, allows at most five wrong attempts, and every refusal looks the same. Only its hash is stored. It is a different thing from the existing 30-second browser invitation, which admits another browser to the page.
- The owner types the code at the interactive prompt of `grokbot-bitwarden connect`. The CLI then asks for the master password and second factor, unlocks locally and presents its first unlock proof.
- **The page is fenced at selection.** Selection happens when the server accepts the handoff code. At that moment the server revokes the page's source generation, ends any page allowance and withdraws undecided page requests. Only after that can the CLI's first unlock proof make the CLI authoritative. This is the order `selectLongTermCli` already encodes. If the CLI never completes unlock, no source is authoritative and access is suspended; the owner can unlock the page again.
- **Use this page instead**, pressed on an unlocked copy of the page, is the explicit way back. The server fences the CLI generation first, then the page becomes the source. The CLI reports that it was replaced and stops asking.
- The page and the CLI are never authoritative at the same time. Closing the page after selection does not withdraw the CLI.

### 3. Approval modes: the same as the page

The CLI offers exactly the modes of the page: ask every time (the default), allow all for exactly ten minutes, one hour or one day, and allow all until disconnect. The owner chooses them only in the CLI's terminal while the CLI is the authoritative source.

This is a deliberate owner decision. [ADR-033](0033-owner-approval-modes-and-time-boxed-allowances.md) says an allowance is set on the access page and acts only while the page is open and unlocked, and the PRD non-goal G4 rules out unattended, approval-free access. With a persistent source, an allowance can now skip prompts while no page is open. The owner accepted that, bounded as follows:

- An allowance only skips the prompt. Every release still needs a current unlock proof from the authoritative source and a live source lease, and an access refusal still wins.
- An allowance ends on Disconnect, on lock, when the source is fenced by a mode switch, and when the source is unreachable for one minute or more (section 4). It never outlives the original absolute expiry, and nothing extends it.
- Handoff in either direction does not carry an allowance across. The new source starts at ask every time.
- Routines still receive no implicit grants.

### 4. Heartbeat, suspension and reconnect

- **Heartbeat**: an unlocked source sends a heartbeat every 1500 ms. The server records the time it received each one, on its own clock; the source's clock is never trusted. The page's existing poll is its heartbeat; PR 1 lowers it from 5000 ms to 1500 ms so that one late heartbeat does not suspend a healthy page.
- **Source lease**: a source is live while its last accepted heartbeat is at most 5000 ms old, and suspended from the next millisecond. While suspended the connection is treated exactly as a suspended one today: nothing is approved, neither by the owner nor by an allowance, hosted release stops, a new request is refused or waits as pending where a suspended connection may already queue one, and status reports suspended. For the CLI this ADR is stricter: requests made while it is suspended are refused (section 4, reconnect). The check happens when a decision is made, not when an alarm fires. A fresh heartbeat makes the source live again.
- **Reconnect under one minute**: if the still-running, still-unlocked CLI reconnects less than 60,000 ms after its last accepted heartbeat (59,999 ms still counts), it resumes the same generation without a new unlock. To resume it must present a resume proof that exists only in that process's memory. Allowances survive with their original expiry. Pending requests are **not** replayed: requests that were undecided when the CLI became unreachable are withdrawn when its lease expires, and Grok Bot must ask again. Requests made while the source was suspended are refused.
- **Loss of one minute or more**: at 60,000 ms the server invalidates the generation, ends every allowance and refuses resumption. The CLI must unlock again with the master password (and whatever second factor Bitwarden asks for) to start a fresh generation. While the process still runs, it may use its in-memory session credential for this connection with that fresh unlock; after the process exits, nothing survives on disk and the owner needs a new handoff code from an unlocked page.
- Note the different boundaries: the five-second lease includes its last millisecond (5000 ms is live, 5001 ms is not), while the one-minute window excludes it (59,999 ms resumes, 60,000 ms does not).

### 5. CLI defaults

- **Interactive terminal only.** The handoff code, master password, second factor and every approval or denial are read from an interactive terminal, with echo off for secrets. If standard input or output is not a terminal, `connect` refuses and no decision is made.
- **No secrets in arguments or the environment.** The CLI never accepts or reads a master password, second-factor code, handoff code, session key or resume proof from its command line, environment variables or files.
- **Unlock** uses the master password plus an authenticator-app or e-mail second factor, and the e-mailed new-device code when Bitwarden asks for it, as the page does under [ADR-036](0036-unlocking-bitwarden-on-the-access-page.md). SSO and other second factors are refused with a fixed message. Hardware key, Google authentication and Bitwarden Authenticator stay reserved and are refused without contacting any provider, as [UL-06](../spec/04-requirements.md#46-user-side-unlock-boundary) requires.
- **Direct vault access.** The CLI calls the Bitwarden US or EU cloud API directly. It does not use the page's narrow relay of [ADR-034](0034-narrow-vault-relay-for-the-access-page.md), which exists only because browsers enforce Bitwarden's CORS policy.
- **Nothing secret on disk.** Keys and the vault live in process memory and are wiped on lock, disconnect and exit, on a best-effort basis. The only file is an optional non-secret device identifier in `~/.config/grokbot-bitwarden/`, created with mode 0600.
- **Distribution.** One bundled ESM file in the existing npm package `@salir/grokbot-bitwarden-cli`. Running it bare or with `--version` prints the same version line as today. The subcommands are `connect`, `status`, `lock` and `disconnect`. `status` reports active, suspended or disconnected without any secret or account identity beyond the masked label.
- **Decision only.** In this MVP the CLI source approves or denies login requests and Grok Bot receives the decision record only, as with the page under [ADR-037](0037-owner-verified-login-requests-and-approval-modes.md). It does not seal or deliver credentials.

### 6. Feature flag and release status

A new server-side flag, `local_cli_source`, is off by default. While it is off, the server refuses CLI admission and handoff codes, and the page does not show **Use local CLI**. Its registration and removal criteria are in [the flag reference](../reference/feature-flags/local-cli-source.md). The documented flag lands with this record; its code registration lands with server admission in PR 3.

The CLI ships as a Preview, or only behind the flag, until its exact artifact passes the support qualification of [BSA-12](../spec/04-requirements.md#45-primary-browser-session-and-local-cli-access): supported terminals and operating systems, Bitwarden server and KDF profiles, licensed dependencies and measured lifecycle bounds.

## Consequences

### Positive Consequences

- Owners can keep access available without an open tab, using the binding and approval rules they already know.
- The source lease of PR 1 also closes today's gap for the page: a frozen page stops releases within five seconds.
- Secrets never touch argument lists, environments or disk.

### Negative Consequences

- An allowance can skip prompts while no page is open. This widens unattended release compared with ADR-033; the bounds above limit it but do not remove it.
- A heartbeat every 1500 ms raises socket traffic and Durable Object storage writes for open pages. Hidden-tab timer throttling may suspend a backgrounded page; this is not yet measured.
- After the process exits or the device restarts, the owner needs the page again to hand off. That is the cost of keeping nothing on disk.
- The server trusts the source's report that it is unlocked, as it already trusts the page. The source lease is server-observed liveness, not the source-signed, receiver-checked lease of BSA-05.

### Neutral Consequences

- The page remains the default journey. Grok Bot's tools and their results do not change.
- OS service files and install-site copy are separate later decisions.

## Implementation Requirements

- Requirement rows [CLI-01..13](../spec/04-requirements.md#423-persistent-local-cli-access-source) and the refined [US-27](../spec/05-user-stories-acceptance.md#us-27-persistent-local-cli-availability-optional) and [US-28](../spec/05-user-stories-acceptance.md#us-28-control-bitwarden-access-from-the-owner-webpage-m) criteria define acceptance. Each pull request adds its own tests first, with a controllable clock for every time boundary.
- Open the tracking issue for `local_cli_source` before PR 3 enables any code path.

## Related Decisions

- [Browser-session primary journey](0029-browser-session-primary-and-local-cli-access.md): this record resumes its optional CLI.
- [Owner approval modes](0033-owner-approval-modes-and-time-boxed-allowances.md) and [page-held requests](0037-owner-verified-login-requests-and-approval-modes.md): the CLI offers the same modes, narrowly superseding where they may be set.
- [Page unlock](0036-unlocking-bitwarden-on-the-access-page.md): the supported second factors and refusals carry over.
- [Browser admission](0039-browser-admission-and-pairing-deadlines.md): its browser invitation is unrelated to the CLI handoff code.

## References

- [Primary access design](../architecture/browser-session-access.md), [user-side unlock boundary](../spec/04-requirements.md#46-user-side-unlock-boundary) and [test plan](../spec/09-test-plan.md#primary-access-journey-qualification--proposed).
- Shared decision module: `packages/common/src/access-unlock.ts` (`decideBitwardenRelease`, `selectLongTermCli`, `ABRUPT_LOSS_CEILING_MS`).
