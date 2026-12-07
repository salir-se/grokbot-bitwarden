# Feature Flag Registration: `local_cli_source`

**Flag identifier:** `local_cli_source` (server-side, read by the Track 2 companion Worker `packages/mcp-plugin`)
**Planned environment variable:** `LOCAL_CLI_SOURCE_ENABLED` (strict `true`/`false`, as other flags)
**Default value:** `false`
**Configuration registry:** not yet in `.env.example.d/`. The environment entry, typed validator and its test land together with the first code that reads the flag (MVP PR 3, server CLI admission), because the [configuration rules](../../architecture/environment-configuration.md#13-config-changes-require-three-updates) treat a variable as incomplete until all three exist.
**Design decision:** [ADR-050: Persistent local CLI access source](../../adr/0050-persistent-local-cli-access-source.md)
**Requirements:** [CLI-01..13](../../spec/04-requirements.md#423-persistent-local-cli-access-source), [US-27](../../spec/05-user-stories-acceptance.md#us-27-persistent-local-cli-availability-optional)
**Tracking cleanup/graduation issue:** not yet opened. It must exist before PR 3 merges any code path that reads this flag; record its link here and in the [operator checklist](../../runbooks/operator-ga-checklists.md).

---

## 1. Purpose and Scope

The owner approved an optional local command-line source that keeps Bitwarden access available without an open access page. It adds a new way to approve logins, a handoff from the page and a reconnect window, so it stays switched off until it is qualified. This flag is the single server-side switch.

While the flag is off:

- the server refuses CLI admission, CLI handoff codes and CLI resumption with one fixed refusal;
- the access page does not show **Use local CLI**;
- the page source, its approval modes and the source lease behave exactly as without the CLI.

Turning the flag on never unlocks a vault, approves a request or creates an allowance by itself. Every release still needs the authoritative source's current unlock proof and a live source lease.

## 2. Current Implementation Status (as of 2026-12-07)

| Area | Status |
| --- | --- |
| Documentation | This registration, ADR-050 and the CLI requirement rows. |
| Code | None. No service reads the flag yet. |
| Default | Off. |
| Who may change it | Operators, per environment, through Worker configuration. No model tool, page message or CLI command can change it. |

## 3. Graduation or Removal Criteria

Close the tracking issue only with a reviewed change backed by evidence from the exact source being shipped.

- [ ] Tests for every CLI requirement row pass, including the controlled-clock boundaries (5000/5001 ms lease, 29,999/30,000 ms handoff code, 59,999/60,000 ms reconnect window).
- [ ] With the flag off, a regression test proves the fixed refusal and the absent page control.
- [ ] Packed-tarball smoke shows the unchanged version line and no secret in arguments, environment, files or `status` output.
- [ ] The [BSA-12](../../spec/04-requirements.md#45-primary-browser-session-and-local-cli-access) support qualification is recorded for the exact CLI artifact: terminals and operating systems, Bitwarden server, KDF and second-factor profiles, licensed dependencies and measured lifecycle bounds.
- [ ] In one PR, update the configuration docs, PRD ([`03-prd.md`](../../spec/03-prd.md)), acceptance criteria ([`05-user-stories-acceptance.md`](../../spec/05-user-stories-acceptance.md), US-27 and US-28), the capability support matrix and this file.
- [ ] Record the decision: **keep** the CLI as a supported source and remove the flag (the CLI stays an explicit owner choice), or **remove** the CLI admission path together with the flag.

## 4. Out of Scope

This registration authorizes no deployment, production activation, publication of a new CLI version or change to the page's default journey.
