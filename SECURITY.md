# Security Policy

## Reporting a Vulnerability

We take security vulnerabilities in `grokbot-bitwarden` seriously — especially any defect affecting:

- Secret isolation or leakage into LLM context, logs, transcripts, or diagnostics (`SEC-1`, `INV-1`, `INV-3`)
- Human-in-the-loop approval enforcement (`SEC-2`, `RES-01`)
- Browser CDP / Fill Executor trust-boundary isolation (`SEC-3`, `ADR-008`)
- Cryptographic transport (`Noise_NNpsk2`), key management (`ADR-003`), or pairing token redaction (`SEC-5`)
- Origin / eTLD+1 validation (`SEC-6`, `SEC-7`, `SEC-13`)
- CI/CD supply-chain integrity or encrypted secrets handling (`SEC-15`, `sops`/`age`)

### How to Report Privately

**Do NOT open a public GitHub issue for a security vulnerability.**

1. Use GitHub's private vulnerability reporting: **Security → Advisories → Report a vulnerability** on [`salir-se/grokbot-bitwarden`](https://github.com/salir-se/grokbot-bitwarden/security/advisories).
2. Include a clear description of the crossed trust boundary, reproduction steps (using dummy/canary credentials only — never real vault secrets), and affected files/commits.
3. We aim to acknowledge reports within **48 hours** and provide an initial triage and remediation plan within **5 business days**.

## Security Architecture & Verification

- Security requirements & invariants: [`docs/spec/04-requirements.md`](docs/spec/04-requirements.md) (`SEC-1..SEC-20`)
- Engineering security principles (OWASP ASVS 5.0 / CASA Tier 2): [`docs/architecture/security-principles.md`](docs/architecture/security-principles.md)
- Latest boundary-driven security audit: [`docs/reviews/security-audit/design-and-foundation-verification.md`](docs/reviews/security-audit/design-and-foundation-verification.md)
- Application and repository dependencies remain permissive-only, enforced by `bun run check:licenses` in the full local/CI gate. The owner-requested, separately installed TruffleHog executable has a narrow AGPL-3.0 development-tool exception; it must never be imported, bundled or redistributed with application binaries or the extension. Gitleaks is MIT-licensed. [Why the exception is limited](docs/adr/0019-offline-secret-scanners-in-git-hooks.md).
- Normal Git hooks run both pinned scanners locally against added/modified staged file blobs before commits and outgoing blobs/messages/history before pushes. They retain unverified findings, disable credential verification/update checks, and print only fixed status/counts. [Investigation and recovery procedure](docs/architecture/environment-and-secrets.md#offline-secret-scanning-in-git-hooks).
