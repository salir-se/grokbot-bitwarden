# 8. Architecture Decision Records

The architecture decision records, their status, what supersedes what, the technology radar and the dependency graph are maintained in one place: the [ADR index](../adr/README.md). Read it for current decisions.

This chapter used to carry its own summaries of ADR-1 to ADR-9. Those summaries were not updated when the records changed and drifted from them, so they were removed rather than kept as a second, unreliable source.

Other chapters of this spec still use short references such as "ADR-3". They mean the matching numbered record:

| Short reference | Record |
| --- | --- |
| ADR-1 | [ADR-001: Base Credential Release on Bitwarden Agent Access Protocol v0](../adr/0001-agent-access-protocol-transport.md) |
| ADR-2 | [ADR-002: Extension receiver and opaque Fill Controller boundary](../adr/0002-fill-executor-and-backend-abstraction.md) |
| ADR-3 | [ADR-003: Receiver-bound bootstrap and encrypted connection keys](../adr/0003-kms-envelope-encryption-pairing-session-keys.md) |
| ADR-4 | [ADR-004: Human-in-the-Loop Approval UX via Bitwarden UserClient and Companion Card](../adr/0004-human-in-the-loop-approval-ux.md) |
| ADR-5 | [ADR-005: Bitwarden Secrets Manager for Headless Machine Secrets (P3)](../adr/0005-secrets-manager-machine-secrets.md) |
| ADR-6 | [ADR-006: Interim Credential Handling Strategy Prior to Native Bitwarden Support](../adr/0006-interim-workaround-pre-native-integration.md) |
| ADR-7 | [ADR-007: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension and Rate Limiting](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md) |
| ADR-8 | [ADR-008: Managed browser and extension control-plane isolation](../adr/0008-browser-cdp-control-plane-isolation.md) |
| ADR-9 | [ADR-009: Multi-Provider `CredentialProvider` Abstraction and `entry_id` Prefix Dispatch](../adr/0009-credential-provider-abstraction-and-dispatch.md) |

Later decisions (ADR-010 onward) are referenced by their full number.
