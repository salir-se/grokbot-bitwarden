# Solution generators: 69 techniques compressed into 16 reusable plays

Use this file when simple local reuse/defaulting does not close the gap. Pick the **smallest relevant combination**, not all plays in sequence. An investigation is useful only if it produces a recommended solution, actionable verification, or necessary decision gate.

## 16 proactive plays

| Play | Techniques | Trigger | What the agent must produce |
|---|---|---|---|
| 01. Reuse what already works | 01–05 | Project may already solve it | Closest proven local solution, divergence analysis, minimal adaptation |
| 02. Reconstruct intent | 06–10 | Request says what, not why/how | Inferred goal, constraints, minimal behavior, evidence trail |
| 03. Adopt proven external precedent | 11–16 | No useful local precedent | Appropriate domain baseline/standard/reference, suitability checks, adapted acceptance criteria |
| 04. Prevent known failures | 17–20 | Hidden security, reliability, quality gaps | Failure scenarios, established mitigations, must-test safeguards |
| 05. Small safe baseline | 21–27 | Large vague feature / unspecified defaults | Minimum useful proposal with explicit exclusions and fallback |
| 06. Defer values, not delivery | 28–30 | Value/policy unknown but changeable | Later-bound parameter or conditional behavior, gate for activation |
| 07. Generate evidence | 31–35 | Feasibility/performance not known | Timeboxed PoC/benchmark, hypothesis, measurement plan, decision rule |
| 08. Derive executable behavior | 36–39 | Edge cases/behavior incomplete | Example mapping, boundaries, states, decision table, acceptance tests |
| 09. Experiment with alternatives | 40 | Multiple plausible low-risk choices | Test design, preferred candidate, success/stop metric |
| 10. Reduce required scope | 41–42, 46–48 | One unknown blocks an oversized task | Independent deliverable subset plus isolated follow-up |
| 11. Contain uncertainty | 43–45, 49–50 | Unknown implementation likely to evolve | Stable contract, adapter, flag or limited rollout *only if justified* |
| 12. Build best compromise | 51–56 | Conflicting expectations and trade-offs | Ranked options, elimination reasons, recommended compromise |
| 13. Escalate a prepared decision | 57–60 | Real authority/commitment needed | Decision owner, recommended answer, fallback, review deadline, affected gate |
| 14. Narrow probabilistically | 61–62 | Market/locale/context provides clues | Context-derived default, second candidate, evidence gaps and confidence qualifier |
| 15. Minimize correction cost | 63–67 | Uncertain choice might be expensive to change | Late binding/reversible decision, comparison of configuration costs |
| 16. Spectrum + direction | 68–69 | Artificial Yes/No question about a scalable capability | At least four meaningful implementable levels, recommended starting level and optional evolution vector |

## Catalog of source methods

01. Existing requirement inheritance — derive the nearest matching requirement from an established parent or sibling.
02. Project convention reuse — default to conventions already consistently used.
03. Previous decision reuse — find approved ADRs, issue resolutions and governing policy.
04. Implementation archaeology — inspect code/tests/schema/config for actual behavior, but distinguish observed from approved.
05. Historical behavior analysis — ground operational requirements in incidents and production measures.
06. Stakeholder intent reconstruction — infer minimal behavior from the known goal.
07. Dependency contract inheritance — derive API/SDK/protocol constraints from documented contracts.
08. Domain terminology reconstruction — reconcile names and meanings using the glossary and domain model.
09. Analogous feature comparison — map an implemented sibling feature to the new case.
10. Traceability reconstruction — tie a capability to a measurable business/user outcome.
11. Industry best-practice baseline — recommend a proven domain pattern, not a generic slogan.
12. Standards-based derivation — map applicable criteria to executable acceptance conditions.
13. Reference architecture adoption — reuse documented components and trade-offs suitable to scale.
14. Competitive benchmarking — compare like-for-like target customers, price/feature scope and constraints.
15. Technology default adoption — use documented library/provider defaults where safe.
16. Domain-specific baseline profiles — select realistic operating class and quality target.
17. Common failure-pattern analysis — transform incidents into explicit prevention and tests.
18. Expert recommendation synthesis — cross-check independent credible sources.
19. Quality model coverage analysis — inspect overlooked quality attributes.
20. Threat modeling / misuse cases — derive minimum protective behavior from abuse scenarios.
21. Assumption-first development — make a limited explicit assumption and proceed only if safe.
22. 80% target heuristic — scale a non-mandatory divisible aspiration with validated floors; never apply mechanically to compliance, data loss or security.
23. Good-enough baseline — meet minimum needs with low complexity.
24. Conservative default — optimize known downside without assuming every stricter option is safer.
25. Safe fallback behavior — define predictable handling for unset/unknown values.
26. Minimum viable requirement — deliver the smallest capability meeting intent.
27. Explicit non-goal — remove unjustified future scope.
28. Deferred commitment — retain optionality until there is enough evidence.
29. Configurable provisional target — externalize an uncertain value when economical.
30. Conditional requirement — vary policy by environment/role/region if legitimate.
31. Timeboxed research spike — investigate only the key unknown with a decision output.
32. Proof of concept — test feasibility at minimal cost.
33. Prototype-driven clarification — make UX alternatives concrete with a tested prototype.
34. Benchmark-driven requirements — derive feasible performance objectives from representative workloads.
35. Production baseline measurement — replace a guess with operational data.
36. Specification by Example — make input, behavior and output explicit.
37. Boundary-value exploration — cover zero/one/limit/invalid and transitions.
38. State-machine reconstruction — discover missing transitions and terminal states.
39. Decision-table analysis — define outcomes for combinations of conditions.
40. Experiment / A/B validation — test hypotheses without assuming the winner.
41. Requirement decomposition — split large questions into independent decisions.
42. Independent work extraction — continue tasks unaffected by unknowns.
43. Interface-first development — stabilize contract; defer internals.
44. Dependency isolation — contain unknown behind adapter, when cheaper than replacement.
45. Feature flag isolation — keep behavior unavailable to users until safe.
46. Scope reduction — implement useful subset first.
47. Progressive elaboration — refine only when new evidence arrives or commitment approaches.
48. Scenario partitioning — separate default and exceptional paths.
49. Incremental rollout — test at controlled exposure with rollback ability.
50. Disposable implementation — consciously optimize learning if low replacement cost.
51. Alternative-based clarification — present researched options and a preferred choice.
52. Trade-off analysis — compare fit, cost, complexity, maintainability and risks.
53. Constraint-based elimination — discard illegal, unsafe or impossible options first.
54. Priority-based negotiation — use known priority and severity to decide compromise.
55. Compromise construction — propose a third solution preserving high-value constraints.
56. Contextual variants — choose separate valid policies only for real distinctions.
57. Explicit decision ownership — direct commercial/contractual/safety approval to the owner.
58. Risk-based escalation — raise only consequences above delegated authority.
59. Decision deadline and fallback — set a trigger and safe hold; silence is not approval.
60. Decision record and scheduled review — preserve rationale and invalidation condition.
61. Contextual probability narrowing — rank likely defaults from known market/geography/product stage; no invented probabilities.
62. Minimum viable assumption — assume as little as needed, not the entire business model.
63. Decision deferral through parameterization — turn unknown value into later-set parameter.
64. Cost-of-change minimization — optimize cost of revising an assumption, not just initial speed.
65. Late binding — postpone a value until the latest safe stage.
66. Decision isolation — separate uncertain policy from stable functionality.
67. Reversible decision design — ensure rollback/correction without unexpected side effects.
68. Binary-to-spectrum expansion — four real levels if the capability is continuous; never fake a spectrum.
69. Directional baseline selection — define current scope and desired evolution, not automatic future behavior.

## Selection heuristics

- Small internal conventions: 01 + 05 + 08, then implement.
- Undefined numerical value: 02 + 14 + 15 + 07, defer activation if consequential.
- Weak NFR: 03 + 07 + 08, measure before promising SLOs.
- Binary scope: 05 + 16 + 10, recommend a real middle level if possible.
- Conflict: 01 + 12 + 13, never invent which owner won.
- Unknown external API behavior: 01 + 07 + 11, test behind contract.
- User-facing sensitive behavior: 04 + 13 + 08, don't hide the approval gate.

## Reasonable stopping rule

Stop exploring when one option clearly fits all constraints and the expected value of further research is smaller than its cost; or when the only missing fact is an authorized human commitment. If substantial external claims lack verifiable sources, report this honestly and downgrade the evidence tier.
