# `@salir/gbb-cli`

Preview local owner source for **decision-only** companion requests. It implements the [selected persistent CLI journey](../../docs/adr/0050-persistent-local-cli-access-source.md) behind the default-off server flag `LOCAL_CLI_SOURCE_ENABLED`. Browser and CLI share the headless owner session, heartbeat, approval-policy view and classic unlock engine. No CLI path seals, fills or returns credentials.

```mermaid
flowchart LR
  P[Unlocked owner page] -->|One-use private handoff| S[Access Service]
  T[Interactive owner terminal] --> C[Foreground CLI]
  C --> K[Owned in-memory KDF worker]
  C <-->|Fixed US or EU routes| B[Bitwarden Cloud]
  C <-->|Authenticated source decisions| S
  A[Agent MCP requests] <-->|Decision records only| S
  P -->|Explicit return to page| S
```

## Owner journey

1. Complete ordinary page unlock and six-digit Grok Bot confirmation. With the operator's Preview flag enabled, press **Use local CLI** on that unlocked page. Its private handoff expires after 30 seconds, permits one use and five wrong attempts. It is not a browser invitation or the agent's six-digit confirmation.
2. In your own trusted terminal run `grokbot-bitwarden connect` from the qualified package. Type the handoff code privately, then choose `us` or `eu` and enter your classic account email, master password and any supported authenticator/email or new-device challenge. Input and output must be terminals; all typed input is hidden. Never run owner unlock inside agent tools or put a code, password or key in arguments, environment variables, files or chat.
3. Accepting the handoff fences page authority and its allowance **before** CLI unlock. The existing Grok Bot binding is retained. Keep the terminal, device and vault running; the page may close.
4. `requests` lists ordinary `bitwarden_request_login` requests. Use `approve <request number>` or `deny <request number>` and confirm the exact destination. `mode ask`, `mode 10_minutes`, `mode 1_hour`, `mode 1_day` and `mode until_disconnect` use the page's policy rules; allowing mode requires terminal confirmation. Decisions never prove credential input, submission or sign-in.
5. `status` reports source/vault state and mode. `lock` withdraws unlock and allowances; `unlock` performs fresh local authentication. `disconnect` revokes the connection; `quit` locks and exits. Controls operate in this foreground process. Separate `status`, `lock` and `disconnect` invocations report that their process has no connection; no background IPC, session file or daemon is supplied.
6. An unanswered prompt keeps heartbeat and reconnect timers running. Heartbeats run every 1500 ms; the server suspends after more than 5000 ms without a current proof. A still-unlocked process can resume less than 60000 ms after the last accepted heartbeat with its in-memory proof. Allowances retain their original absolute expiry, old undecided requests are withdrawn once the lease expires, and suspended requests refuse. At 60000 ms a fresh unlock is required; a restarted process needs a new page handoff.
7. To return to the page, reopen it if needed, unlock locally and press **Use this page instead**. The server fences the CLI first and resets allowances. The CLI reports replacement and exits.

Keys, admission and resume material stay in memory; no device file is required. Reachable buffers are wiped on lock/exit, but JavaScript strings and runtime heaps cannot be universally erased. Linux PTY behavior is tested; other operating systems and real Bitwarden Cloud profiles require separate qualification. API-key/biometric/passkey/SSO unlock, custom vault servers, hardware cutoff, credential delivery, publication and deployment are outside this change.

## Verification

```bash
bun packages/cli/src/index.ts --help
bun test packages/cli/test
bun run test:docker-cli
bun run format
bun run verify
bun run audit
```

The public artifact is one bundled ESM executable with an embedded, cancellable worker and permissive notices; no Bun binary is redistributed. Consumer smoke verifies installation, entrypoints and refusal of redirected input. PTY tests cover hidden input, interruption, restoration and idle heartbeat delivery. Real-crypto component tests exercise current and stale terminal decisions. Clock-controlled server tests cover flag refusal, handoff use/attempt/expiry bounds, source exclusion, storage hashes, lease and reconnect boundaries. The opt-in Docker journey uses the actual page, packed process, private PTY, disposable Vaultwarden and real Worker/DO for handoff, approve/deny, allowances, page closure, network loss, resumption, lock, page return, Disconnect and secret canaries. Only fixed network destinations are mapped to local fixtures; no production test option or unlock fallback exists.

The Preview gate remains off until qualification and an owner graduation decision. [Cleanup and qualification tracking](https://github.com/salir-se/grokbot-bitwarden/issues/148) does not authorize publication or deployment.
