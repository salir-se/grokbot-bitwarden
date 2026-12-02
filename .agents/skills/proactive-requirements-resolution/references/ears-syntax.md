# EARS authoring rules for proactive requirements resolution

EARS = **Easy Approach to Requirements Syntax**, originally developed at Rolls-Royce. This reference defines how to express selected solution behaviors **after** PSRE discovers evidence, evaluates alternatives, and recommends a baseline. EARS structures requirements; it does not discover missing business facts or authorize decisions.

Primary reference: <https://alistairmavin.com/ears/>. Original publication: Mavin, Wilkinson, Harwood, Novak (2009), *Easy Approach to Requirements Syntax (EARS)*, IEEE RE'09.

## Five core templates

Use the simplest fitting pattern, in the prescribed order. Put the exact system/component name in the statement (one system of responsibility per statement). Use **shall** to express a required observable response; avoid vague **should/will/may**, value judgments, and untestable adjectives.

| Pattern | Template | When to choose |
|---|---|---|
| Ubiquitous | `The <system> shall <response>.` | Always required; no trigger or state |
| Event-driven | `When <event>, the <system> shall <response>.` | Discrete input/trigger |
| State-driven | `While <state>, the <system> shall <response>.` | Throughout an identifiable state |
| Unwanted behavior | `If <unwanted condition>, then the <system> shall <safe response>.` | Invalid inputs, error, fault, abuse, unavailable dependency |
| Optional feature | `Where <feature is included>, the <system> shall <response>.` | Product/configuration variants that include a feature |

**Complex EARS:** If necessary combine clauses in temporal order, e.g. `While <state>, when <trigger>, the <system> shall <response>.` Add a `Where` clause when the requirement genuinely applies to a product variant, not merely because a setting happens to be on. Prefer separate simple statements rather than one long multi-branch sentence. Use `If ..., then ...` for unwanted situations, not as a substitute for every normal event.

The generic form `While ..., when ..., the ... shall ...` is **not required for every statement**. Both preconditions and trigger are optional; the five simple patterns are legitimate EARS statements on their own.

## Where EARS belongs in the PSRE workflow

1. **Discover before drafting.** Search existing local requirements and test conventions. Reuse already-approved behavior rather than generating alternate requirements.
2. **Recommend a solution.** Select low-regret baseline, alternatives, and adjustment points; define authority and release gate.
3. **Write EARS requirement(s).** One coherent requirement per observable obligation. Use a specific actor/component boundary and measurable response. Use temporary identifiers `REQ-001`, etc. unless the project already specifies IDs.
4. **Mark decision status outside the EARS sentence.** `APPROVED`, `PROVISIONAL`, `APPROVAL_REQUIRED`, or `BLOCKED_SCOPE_ONLY` (as appropriate). A grammatically valid EARS `shall` statement can still be an **unapproved draft**.
5. **Add verification.** Link each REQ to an observable test, Given/When/Then scenario, measurable performance test, or inspection. Cover happy paths and at least the applicable unwanted-behavior cases. Label uncertain targets as placeholders and determine them through measurement/approval before asserting a numeric SHALL requirement.
6. **Validate.** Check source evidence, scope, contradiction, completeness, feasibility, testability, and ambiguity. Reject syntactically correct but substantively wrong statements.
7. **Implement only authorized work.** Do not translate a provisional commercial, security, privacy, deletion, or irreversible requirement into live behavior without the required approval.

## Authoring quality gate

- One **named system or component** is responsible; each sentence has an explicit system response.
- Preconditions, trigger, and outcome are observable and unambiguous; no invented trigger or guarantee.
- Use clear STE-like technical English. Avoid `fast`, `secure`, `easy`, `etc.`, `as appropriate`, `normally`, `where possible`, or `user-friendly` without a separate operational definition.
- Each requirement can be verified independently. Split unrelated actions or policy choices into separate requirements.
- All terms, thresholds, timing, payloads, authorization roles, and state transitions are specified or explicitly referenced by a versioned named configuration/policy. Do not substitute `TBD` inside a binding active requirement.
- For NFRs use a measurable window, boundary, percentile (if relevant), workload, and measurement method. If unknown, first specify a measurement requirement and separately present a candidate target pending validation.
- Treat **MUST NOT / SHALL NOT** consistently with local convention; prefer a positive explicit safe response in unwanted-behavior statements.
- Where human approval is required, EARS may define non-destructive draft/test-mode behavior now. Keep production activation separately gated.
- Status, rationale, evidence tier, alternatives, confidence and open decisions belong in record metadata, not buried inside the EARS sentence.

## Examples: vague input -> resolved solution -> EARS

### Payment: first rollout Sweden; actual price undecided

**Proposed solution:** SEK first; EUR later if needed; amount remains UNSET until approved; price is immutable/versioned for committed subscriptions. `PROVISIONAL` initial currency; `APPROVAL_REQUIRED` live amount.

- `PAY-001 [PROVISIONAL]` **Where Swedish-market billing is configured, the Billing Service shall use SEK as the default checkout currency.**
- `PAY-002 [PROVISIONAL]` **When an authorized administrator activates a validated price version, the Pricing Service shall make that version available for new checkouts.**
- `PAY-003 [PROVISIONAL]` **If a plan has no active approved price, then the Checkout Service shall refuse to create a payable checkout session.**
- `PAY-004 [PROVISIONAL]` **When a new price version becomes active, the Subscription Service shall retain each existing subscription's agreed price until an authorized change takes effect.**

**Not an EARS requirement:** `The Checkout Service shall charge 299 SEK/month` when neither the amount nor the commercial authority exists. Amount-setting remains an approval gate; test amounts are fixtures only.

**Verification:** Given Swedish-market billing and an active approved SEK price, when an authorized user starts checkout, then the checkout is priced in SEK. Given no approved active price, when checkout starts, then no payable session is created.

### Missing NFR: "API must be fast"

- `PERF-001 [PROVISIONAL]` **When the performance benchmark runs against the reference workload, the Benchmark Harness shall record p50, p95, p99 latency and failure rate for the named endpoints.**

Do **not** assert a numeric latency target without a meaningful workload, measurement boundary, evidence or approved target. After measurement and decision, write e.g.:

- `PERF-002 [DRAFT UNTIL MEASURED/APPROVED]` **While the API serves the documented reference workload, the API Service shall respond to at least 95% of requests within the approved latency limit measured at the public API boundary.**

The approved limit must refer to a concrete named configuration/value before this can become an active verification gate. Do not claim it is already testable with an undefined number.

### Export: limited CSV as a reversible baseline

- `EXP-001 [PROVISIONAL]` **When an authorized user requests an export of a report, the Report Service shall generate a CSV containing the user's permitted report rows.**
- `EXP-002 [PROVISIONAL]` **If an export request exceeds the configured row limit, then the Report Service shall reject the request with a limit-exceeded error.**

Potential later XLSX support is a direction of evolution, **not** a present obligation.

### Security-critical failure state

- `SEC-001 [REQUIRES LOCAL POLICY CHECK]` **If a requester lacks permission to read a report, then the Report Service shall reject the report request without returning report data.**

Do not manufacture nuanced authorization exceptions from the EARS syntax alone.

## Mini checklist for a single requirement

1. Named responsible system?
2. Correct EARS pattern and clause order?
3. Observable response with `shall`?
4. Defined states/triggers/roles/values, no unsupported invention?
5. Exactly one coherent obligation?
6. Traceable to the recommended solution and evidence?
7. Test/measurement linked?
8. Status and approval gate separate and honest?
