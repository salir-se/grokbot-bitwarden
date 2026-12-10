# Grok Bot Bitwarden CLI (Preview)

Optional decision-only local owner source. Requires Bun 1.4.5 or later, interactive input/output, and an operator-enabled `local_cli_source` Preview flag. Start from **Use local CLI** on your unlocked, connected access page; then type its private 30-second handoff into `grokbot-bitwarden connect` in your own terminal. Never enter owner credentials or handoff/session material into agent tools, chat, shell arguments or environment variables.

```mermaid
flowchart LR
  page[Owner page] -->|Private one-use handoff| cli[Owner terminal source]
  cli <-->|Direct classic US or EU unlock| vault[Bitwarden Cloud]
  cli <-->|Decisions and bounded source proofs| service[Access Service]
  service -->|Decision records only| agent[Grok Bot]
```

Bare launch and `--version` print the version; `--help` describes controls. Within `connect`, use `status`, `requests`, `approve <request>`, `deny <request>`, `mode ask|10_minutes|1_hour|1_day|until_disconnect`, `lock`, `unlock`, `disconnect` or `quit`. Approval and allowing modes require explicit private-terminal confirmation. Separate status/lock/disconnect invocations have no connection in their process; there is no daemon, saved session or background IPC.

The foreground process must stay running and unlocked. Heartbeats run every 1.5 seconds; loss suspends access within five seconds. A still-running unlocked source may resume a short outage under one minute, preserving the original allowance expiry and withdrawing expired pending work. At one minute the owner must unlock again; restart needs a new page handoff. **Use this page instead** fences the CLI before restoring page authority.

No CLI credential delivery, custom servers, API-key unlock, background service or native protected-fill authority is supplied. The package contains one ESM executable with an embedded cancellable KDF worker and permissive notices; no Bun runtime binary is redistributed. Tests include real PTY, packed consumer installation and a disposable Docker Vaultwarden/page/CLI/Worker journey. Those are local fixture checks, not real Cloud, production, publication or cross-platform qualification. See the [source journey and evidence limits](https://github.com/salir-se/grokbot-bitwarden/tree/main/packages/cli) and [Preview graduation issue](https://github.com/salir-se/grokbot-bitwarden/issues/148).
