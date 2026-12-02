# Worked first-pass cases (synthetic examples, not asserted market benchmarks)

These are behavior demonstrations. Evidence claims must be verified in the target repository before applying a recommendation.

## Case A — Payment currency and amount

**Input:** "Users should pay for our service. Currency? Amount?" Project context: first release probably in Sweden, possible later EU expansion.

**First-pass recommendation:**

- `PROVISIONAL`: Default billable currency = **SEK** for an initial Sweden-focused release, EUR as next candidate. This is a context inference (C), not a checked customer contract.
- `RESOLVED (technical design only)`: Use an existing provider price catalog if present; otherwise represent `(plan, currency, amount-in-minor-units, billing interval, version, lifecycle status)`. Prefer draft/active price versions if existing subscriptions or contracts can be affected.
- `APPROVAL_REQUIRED`: Actual amount remains **unset** and unchargeable. Any $/SEK value invented solely for design belongs only in test fixtures, never in production settings.
- Continue now: implement server-side price lookup, test-mode checkout, subscription transitions, no-amount disabled state and historical price linking. Keep real charges disabled.
- Gate: authorized owner approves product packaging, price, tax treatment and customer-facing disclosure before live activation.
- Adjustments: change initial currency; activate EUR later; create new price version without mutating historical amounts.

**Human question:** Only if imminent to charge: "Approve the proposed first live SEK price/plan and commercial terms? Current value remains unset; payment activation is blocked until then." Do not ask for an amount while constructing the test-mode integration.

## Case B — "The API must be fast"

**First-pass:** Find measured latency and accepted NFRs; reuse if applicable (A). Without a real workload baseline, **do not announce p95=500 ms as an industry fact**. Draft an SLI: `p95 request latency for named endpoints under a representative workload`. Run a representative baseline benchmark, propose a candidate target, and validate with owner where it becomes a release commitment. Implement instrumentation and load-test harness immediately. No upfront clarification unless a contractual SLO must be set now.

**Verification:** Given the defined dataset, load and environment, when benchmark executes, then capture p50/p95/p99 and error rate, and identify capacity-limiting operations.

## Case C — "Should users export data? Yes/No"

The Boolean hides scope. Offer implementable spectrum:

- 0: No general export (only existing retention/access obligations still apply).
- 1: Admin-assisted limited CSV export upon request.
- 2: Self-service CSV export for authorized users with safe file/row limits (**recommended if export demand is confirmed**).
- 3: CSV/XLSX, async exports, and documented export APIs.

Direction example: start at 2, optimize for future 3 only if demand emerges; do not automatically build all integrations. Confirm any applicable data portability law separately; it cannot be reduced to "mostly compliant".

## Case D — Conflicting retention requirements

One approved source says 30 days; another says 90. Do not choose 60 as a compromise and do not delete data using either unverified interpretation. Research source priority, scope (data class/region/contract), and owner. Propose a policy-by-data-class design only if justified. Work now on retention scheduling/test harness with destructive action disabled; produce one narrow owner decision explaining affected data classes and risks. `APPROVAL_REQUIRED` until reconciled.

## Case E — Missing approval workflow

Request: "Managers approve expense reports." No rejection, reminders, or delegation rules.

Use existing state transition conventions. Propose `DRAFT → SUBMITTED → APPROVED` and `SUBMITTED → REJECTED` with a comment field if consistent with local design; only permitted managers can transition. Defer reminder automation and delegation as non-goals unless evidenced. Test unauthorized transitions, duplicate approvals, resubmission, and auditable status history. If the approval permits disbursement, keep payment execution behind its separate gate.

## Case F — "Use Kubernetes" for a single small service

Do not blindly implement a technology mandate if underlying goal is unknown; first check whether "Kubernetes" is contractual/organizational or just an initial suggestion. Find the existing platform and deployment standards. Recommend the simplest solution meeting HA, deployment, security and scaling constraints, and present Kubernetes as an option if required. Human correction should focus on the exact constraint/organization rule, not on choosing a stack from scratch.

## Case G — Unknown third-party API retry policy

Inspect provider rate limits and idempotency contract. If unavailable, recommend bounded retries only for known safe transient errors, capped backoff with jitter, idempotency protection and observability; no automatic retry of non-idempotent operations without safety evidence. Make backoff configurable only if operational needs justify it; implement tests for 429/5xx/timeouts. Escalate only the unsafe operation/contract.

## Case H — Optional notifications

Question: "Should we notify users by email?" Spectrum when policy permits:

0. No email notifications; in-app status remains visible.
1. Critical transactional email only (security/receipt), if authorized and compliant.
2. Transactional email plus opt-in operational alerts (**possible baseline, dependent on product context**).
3. Rich notification preferences and multiple delivery channels.

Do not treat marketing consent, security notifications, and transactional messages as a single legal Yes/No. Start with category-specific requirements and a defensible baseline.

## Case I — Missing NFR availability

First recover the customer's contract and existing SLOs. If none, implement metrics and operational health checks, model downtime cost and dependency reliability, then propose candidate availability objectives for approval. Avoid fabricated guarantees and unrealistic 100% promises. Engineering can proceed while an external SLA commitment remains unresolved.

## Case J — "The app must be secure"

Use applicable project threat model and standards; derive concrete authentication, authorization, input validation, secret management, dependency hygiene, logging and testing criteria. Do not reduce a security obligation to a 4-level "mostly secure" spectrum. Provide a baseline security control list appropriate to the actual data/risks, with explicit gates for sensitive handling.

## EARS transformation illustrations

Apply `references/ears-syntax.md` after choosing the recommended baseline. The following are **proposed**, not authorized production obligations:

- Payment (event): `When an authorized administrator activates a validated price version, the Pricing Service shall use that version for new checkout sessions.`
- Payment (unwanted): `If no approved active price exists for a selected plan, then the Checkout Service shall refuse to create a payable session.`
- Export (event): `When an authorized user requests a CSV export, the Report Service shall generate a CSV containing only the user's permitted report rows.`
- Export (unwanted): `If a CSV export request exceeds the configured row limit, then the Report Service shall reject the request with a limit-exceeded error.`
- Optional feature: `Where email notifications are included in the deployed product variant, the Notification Service shall provide an opt-out control for nonessential operational emails.` Check applicable legal policy before adoption.
- NFR measurement: `When the benchmark runs with the documented reference workload, the Benchmark Harness shall record request latency percentiles and error rate for the selected endpoints.`

Each emitted EARS statement requires an ID, decision status, traceable reason, and a test or measurement route. Do not invent the price amount, SLA target, or legal retention period to fill a template.
