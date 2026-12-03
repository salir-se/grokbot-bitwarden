# `@salir/grokbot-bitwarden-cli`

Public command that prints its own published version. It does not read vault data, session keys, or Cloudflare tokens.

```mermaid
flowchart LR
  operator[Operator] --> command[grokbot-bitwarden-cli]
  command --> line[Version line]
```

The publishable tarball is assembled by `scripts/public-packages.ts` and checked by `scripts/test/public-packages.test.ts`. This directory stays out of the Bun workspace so the lockfile notices do not change.
