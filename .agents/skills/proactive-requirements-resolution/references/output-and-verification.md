# Output contract, acceptance tests, and minimal records

## Compact first-pass response

```markdown
### Recommended resolution
[Specific behavior/value/default or parameter UNSET; evidence tier A–D; one sentence why]

### Options (only if useful)
| Position | Implementable policy | Trade-off |
|---|---|---|
| Minimal | ... | ... |
| Recommended | ... | ... |
| Extended | ... | ... |

### Proposed EARS requirements
- REQ-001 [PROVISIONAL]: When <event>, the <named system> shall <observable behavior>.
- REQ-002 [PROVISIONAL]: If <unwanted condition>, then the <named system> shall <safe behavior>.

### Execution sequence
1. [Authorized work now; measurable outcome]
2. [Safe tests/verification]
3. [Later activation/approval task with trigger]

### Cheap adjustments
[Parameters, scope switches, sequence changes, versions; only when worthwhile]

### Essential decisions
[None, or ≤3 prioritized ready-to-answer choices with recommendation and owner.]
[Statuses: RESOLVED / PROVISIONAL / APPROVAL_REQUIRED / BLOCKED_SCOPE_ONLY]
```

## Requirements resolution record (for material uncertainty)

```yaml
id: REQ-RES-001
issue: "What is unspecified or conflicting?"
objective: "Which user/business outcome is needed?"
classification: [undefined, untestable]
evidence:
  tier: B
  sources: ["repo/path.md", "provider documentation URL"]
  verified: false # true only after actual inspection
constraints: ["...known non-negotiable..."]
options:
  - name: "Minimum"
    behavior: "..."
  - name: "Recommended"
    behavior: "..."
recommended: "Recommended"
assumptions: ["..."]
confidence: "medium" # verbal, avoid numeric probability
status: PROVISIONAL
authority: "service-owner" # if applicable
work_now: ["..."]
release_gate: "..."
ears_requirements:
  - id: REQ-001
    pattern: event-driven
    status: PROVISIONAL
    text: "When <trigger>, the <named system> shall <observable response>."
verification: ["REQ-001 -> Given/When/Then scenario or benchmark"]
change_mechanism: "..."
review_trigger: "..."
open_decisions: []
```

Do not create or persist a record for every trivial choice. Prefer existing ADR/issue/requirements conventions. Never modify tracked requirements silently if the current task does not authorize it.

## EARS requirements + acceptance specification

After choosing a concrete behavior, write its formal system requirement in EARS. Use `references/ears-syntax.md` for the five patterns, combined clauses, decision-status metadata and examples. EARS expresses **what the system shall do**; Given/When/Then demonstrates **how to verify it**. They are complementary. Preserve the original request and keep proposal/approval status separately; do not turn an assumed price or unverified SLA into an approved obligation.


For each implemented assumption or derived rule, at minimum specify:

- Given: relevant state, configuration, roles, inputs, and boundaries.
- When: action, transition or failure event.
- Then: observable outcome, no unintended side effect, and error behavior.
- And: what must remain unchanged if a provisional decision is later revised.

For NFRs define workload, environment, percentile/aggregation, time window, threshold, measurement point, exclusions and failure conditions. If there is not enough evidence for the threshold, use a measured baseline or label a candidate target and create measurement work. **Never present an unverified candidate as a contractual objective.**

## Self-audit for ready recommendation

- [ ] Evidence was actually consulted or clearly unavailable.
- [ ] Hard constraints and authority gates preserved.
- [ ] Recommended option clearly distinguished from alternatives.
- [ ] Lowest reasonable complexity; no speculative platform invented.
- [ ] Risk and negative surprise assessed.
- [ ] Work that can proceed is not blocked unnecessarily.
- [ ] Change-cost decision justified.
- [ ] Proposed behaviors expressed as testable EARS statements where appropriate; requirement status shown separately.
- [ ] Test/measure/review trigger concrete.
- [ ] Owner sees only necessary questions, with prepared answers.
- [ ] Status says provisional if not yet approved or verified.
