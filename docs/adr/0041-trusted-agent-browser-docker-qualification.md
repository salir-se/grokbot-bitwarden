# ADR-041: Trusted agent browser and Docker credential-delivery qualification

**Date**: 2026-12-05
**Status**: Proposed
**Scope**: Receiver input, local qualification and explicit assurance limits
**Superseded by**: None

## Context

The owner clarified that the agent is trusted to operate its browser after being asked to sign in. The required boundary is to keep credentials out of our MCP results, chat output and diagnostics. Ordinary Chrome cannot prevent its privileged operator or the destination page from observing an inserted value. The existing protected-host receiver requires independent observation exclusion and remains a separate profile.

The previous vault outcome test used a real Vaultwarden account but a simulated input broker; the previous Chrome test used fixture values. Neither alone demonstrated that a real encrypted vault item reached the actual extension and website.

## Decision

Add an explicitly named trusted-browser receiver for local qualification. Reuse the pinned source signature, HPKE recipient encryption, five-second binding, source/receiver epochs, operation ID and replay protection. Reuse one selected-input parser and receiver-local TOTP generation across both profiles. Do not manufacture protected-broker or quarantine receipts.

The ordinary-browser profile inserts only into a locally prepared, immutable, one-time field selection. Discovery returns opaque handles, kinds and role hints, with no values, selectors, labels, names or raw vault identifiers. Actual Chrome tab/frame/document identities come from Chrome APIs and exact-document extension messages. Each selected element retains its document, form, action and type; changes invalidate the selection. This initial qualification supports same-origin nested frames and open shadow roots, with ancestor visibility checks. Cross-origin, opaque/sandboxed and inaccessible closed-shadow targets remain explicitly unsupported.

A dedicated command starts an owned, volatile, digest-pinned Vaultwarden container and two fresh Chrome containers. The source controller and owner delivery session run in the owner browser. The agent browser loads a private qualification extension containing the actual trusted receiver and field code. A local HTTP MCP handler and SQLite operation journal exercise metadata-only results, exact retries and disconnect refusal. An independent HTTPS website verifier accepts the submitted username, password and current TOTP. The local test driver scripts owner decisions and pins both public identities; it is not proof of a physical approval ceremony or production Grok identity.

Chrome inherits private debugging pipes, with no debugging TCP endpoint. Containers mount only owned scratch space, run as the caller and use host networking for disposable loopback fixtures. Vaultwarden `/data` uses RAM-backed tmpfs, overriding the image's implicit anonymous disk volume. Images must already exist locally; the runner never pulls or changes shared containers. Cleanup removes only its owned containers and scratch, including failed runs.

```mermaid
flowchart LR
  V[Vaultwarden container] -->|Encrypted item sync| O[Owner Chrome container]
  O -->|Signed recipient ciphertext| D[Private test driver]
  M[HTTP MCP test client] -->|Metadata request| D
  D -->|Signed recipient ciphertext| R[Agent Chrome extension]
  R -->|Native field input| W[HTTPS website verifier]
  D -->|Status and roles only| M
```

## Consequences and activation limits

This profile trusts the agent runtime and destination page. It does not claim that all other browser tools are technically unable to read the DOM, that JavaScript heap copies can be fully erased, or that a hostile agent cannot print a value it independently observes.

The test supervisor uses private fixture facades and an explicit fixture principal. These facades are excluded from published artifacts. The hosted installable extension and deployed MCP catalogue remain unchanged until real transport, owner enrollment and production authentication are wired and reviewed. Local Docker success does not qualify Chrome Web Store installation, production relay wiring, physical mobile push, passkeys, self-hosted product support or USB key removal detection. Existing stronger protected-host checks continue to fail closed without their independent broker.

## Validation

The local image prerequisites are `mcr.microsoft.com/playwright/mcp@sha256:2dfc17e08e8db54678ec965ce9ffb4100be0aa68135774d761bac9035ceb6668` (Chrome for Testing 159.0.8154.6) and `vaultwarden/server:alpine@sha256:bbe684a02d6b0db54256ff88eac9754f4519284a7b26314afc241fd7d0918191`. Operators may provision these images explicitly; neither test runner pulls images. No account from a real vault is needed.

Run `bun run test:docker-vault`. It must fail, rather than silently fall back to host Chrome or a fake vault, when the required Docker image, daemon, browser or vault is unavailable. The ordinary test pyramid explicitly skips the opt-in Docker journey; the dedicated command enables it and requires actual Docker execution. Deterministic unit/browser tests cover expiry, replay, epoch mismatch, field replacement, visibility and input uncertainty separately from this composed qualification.
