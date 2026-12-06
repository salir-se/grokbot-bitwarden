# Stage 01 — Feature Discovery

## Inputs
Request; repository; project instructions; tool access.

## Questions to resolve (investigate first)
What does the capability actually do? Why was it built? What changed from before? Which routes, flags, permissions, limits and dependencies matter? What can be demonstrated and verified? Which test or local demo can prove each claim? Which tools are actually available?

## Decision algorithm
Follow `references/principles/autonomous-discovery.md`. Search source/tests/docs/diffs/fixtures before asking. Establish revision and environment. Inspect existing capture assets. Run safe targeted checks where possible. Classify evidence; identify gaps and conflicting versions; select a demonstrable shortest valid workflow. Treat intended implementation and observed outcomes separately.

## Output
feature-facts.json (feature, workflow, prerequisites, constraints, claims and evidence_ids); evidence.json (ledger); capabilities.json (tool inventory and environment).

## Exit gate
Central claims have scoped support; missing evidence blocks unsupported claims, not independent work. Capture feasibility is known or explicitly unresolved.

## Rollback
Repeat discovery or narrow scope; request only indispensable facts/permission.

## Field-test extension (v1.4)
Apply FT02, FT06, FT07. Discover and write `reference-environment.json` from its template; scope actual entry URLs, account alias, roles, permissions, plan/entitlements, flags, locale, provider/model and commercial facts where relevant. Identify initial login choices, built-in versus manual configuration and external-effect controls. Verify code and observed demo/deployed behavior independently; record discrepancies and unknowns. No real charges, sends or live data. Include reference-environment.json in stage 01 artifacts.
