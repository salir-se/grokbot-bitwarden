---
name: well-architected
description: >
  Cloud-agnostic Well-Architected Framework advisor synthesizing AWS, Azure, and GCP
  best practices into universal design principles. Use whenever discussing cloud architecture
  decisions, workload reviews, infrastructure trade-offs, or any of the six pillars
  (operational excellence, security, reliability, performance efficiency, cost optimization,
  sustainability). Also trigger for concepts like fault isolation, blast radius, self-healing,
  zero trust, SLOs/SLAs, RTO/RPO, chaos engineering, failure mode analysis, or pillar
  trade-offs. Trigger even without "Well-Architected" — phrases like "is my architecture
  solid", "review my cloud setup", "design for reliability", "reduce my cloud bill",
  "secure my workload", "make my app resilient", or "improve observability" all warrant
  this skill.
---

# Well-Architected Framework Advisor

This skill encodes cloud-agnostic architectural best practices synthesised from three
major Well-Architected Frameworks (AWS, Azure, Google Cloud). It focuses on universal
principles that apply regardless of which cloud provider(s) you use.

## When to use this skill

- Reviewing or designing a cloud architecture (any provider or multi-cloud)
- Evaluating trade-offs between quality pillars
- Identifying which design principles apply to a specific scenario
- Generating remediation guidance for architectural gaps
- Conducting a Well-Architected review conversation
- Comparing approaches across cloud providers

## Core concepts

**Component**: Code, configuration, and cloud resources that deliver against a requirement.
The unit of technical ownership, decoupled from other components.

**Workload**: A set of components that together deliver business value. The level of detail
that business and technology leaders communicate about.

**Architecture**: How components work together in a workload. Often the focus of
architecture diagrams.

**Flow**: A user-facing capability or path through the system. Reliability and performance
targets should be defined per flow, not per system.

**Trade-off**: An intentional architectural decision that favours one pillar over another
based on business context. Trade-offs should be documented and revisited.

## The six pillars

The framework is built on six quality pillars. When reviewing an architecture, evaluate it
against all six — they are interdependent.

**Security and operational excellence are generally not traded off against the other
pillars.** The remaining four (reliability, performance efficiency, cost optimization,
sustainability) involve trade-offs based on business context.

| Pillar | Focus | Reference |
|--------|-------|-----------|
| Operational Excellence | Run workloads effectively, observe, continuously improve | `references/operational-excellence.md` |
| Security | Protect data, systems, assets; zero trust; CIA triad | `references/security.md` |
| Reliability | Resilience, recovery, availability; design for failure | `references/reliability.md` |
| Performance Efficiency | Use resources efficiently, scale, test, benchmark | `references/performance-efficiency.md` |
| Cost Optimization | Deliver business value at the lowest price point | `references/cost-optimization.md` |
| Sustainability | Reduce energy consumption, increase efficiency | `references/sustainability.md` |

**Read the relevant reference file(s) before answering pillar-specific questions.** If the
user's question spans multiple pillars, read each relevant one.

## Universal design principles

These principles are validated across all three major frameworks. They apply regardless
of cloud provider.

### Foundational principles

1. **Design for business requirements first** — Start with clear, achievable goals negotiated
   with stakeholders. Define reliability, performance, and cost targets per user flow, not as
   generic system-wide numbers. Anchor design choices around realistic time horizons.

2. **Keep it simple** — Avoid overengineering. Simplicity reduces surface area for control,
   minimizing misconfigurations and unexpected interactions. Remove what doesn't pull its
   weight. But avoid oversimplification that introduces single points of failure.

3. **Design for failure** — Failures are inevitable in distributed systems. Design for
   self-healing: implement retry logic, circuit breakers, bulkhead isolation, and health
   monitoring. Build redundancy to avoid single points of failure.

4. **Automate everything feasible** — Define workload and operations as code (IaC). Automate
   deployment, testing, scaling, monitoring, and incident response. Automation reduces human
   error and enables consistency.

5. **Design for evolution** — All successful applications change over time. Enforce loose
   coupling, use asynchronous messaging, expose well-defined versioned APIs. Enable
   independent service evolution without system-wide coordination.

6. **Document architectural decisions** — Maintain architecture decision records, change
   logs, and system diagrams. Documentation quality correlates with organisational
   performance (DORA research). Future teams need context for why decisions were made.

### Scaling principles

7. **Scale horizontally** — Replace one large resource with multiple smaller ones. Distribute
   requests to avoid common points of failure. Increase aggregate availability.

8. **Minimize coordination** — Reduce coordination between services to achieve scalability.
   Use decoupled components that communicate asynchronously. Embrace eventual consistency
   where appropriate.

9. **Partition around limits** — Use partitioning to work around database, network, and
   compute limits. Design partition keys to avoid hotspots. Consider partitioning at
   multiple levels.

10. **Stop guessing capacity** — Monitor demand and utilisation. Automate addition or removal
    of resources. Use auto-scaling based on live metrics rather than elaborate forecasting.

### Operational principles

11. **Use managed services** — Reduce operational burden by consuming technology as a service.
    Focus teams on business logic rather than infrastructure maintenance.

12. **Make frequent, small, reversible changes** — Smaller incremental changes reduce blast
    radius and allow faster rollback when failures occur. Use safe deployment strategies
    (canary, blue-green, progressive rollout).

13. **Drive decisions using data** — Collect data on how architectural choices affect workload
    behaviour. Use metrics, logs, traces, and business KPIs to make fact-based decisions.

14. **Improve through game days and chaos engineering** — Regularly simulate failures in
    production-like environments. Test recovery procedures. Build organisational experience
    in dealing with incidents.

15. **Conduct failure mode analysis** — Systematically identify potential failure points
    during design. Rate each failure mode by risk and impact. Plan response and recovery
    mechanisms before going to production.

## How to conduct a review

A Well-Architected review is a constructive conversation, not an audit. The process:

1. **Identify the workload** — What components, what business value, who are the
   stakeholders? What are the critical user flows?
2. **Walk through each pillar** — Use the questions in the reference files as a guide.
   Prioritise pillars based on business criticality.
3. **Assess trade-offs** — Document where you are intentionally favouring one pillar over
   another. Validate these trade-offs are still appropriate.
4. **Identify risks** — For each pillar, note high/medium/low risk items where best
   practices are not followed.
5. **Prioritise improvements** — Consider business context, level of effort (High:
   weeks/months, Medium: days/weeks, Low: hours/days), and impact.
6. **Create an improvement plan** — Actionable items with owners, timelines, and success
   criteria.
7. **Iterate** — Reviews should recur every 12-18 months or after significant changes.

## Trade-off guidance

Every architectural decision involves trade-offs. Common tension points:

- **Reliability vs Cost**: Redundancy and multi-region deployment increase both reliability
  and cost. Right-size based on business criticality of each flow.
- **Security vs Performance**: Encryption, inspection, and authentication add latency.
  Design security controls that support reliability targets.
- **Performance vs Cost**: Over-provisioning improves performance but wastes money.
  Auto-scaling and right-sizing balance this.
- **Simplicity vs Resilience**: Adding redundancy and fallback logic increases complexity.
  Only add resilience where the business case justifies it.
- **Speed-to-market vs Optimisation**: Lifting and shifting may be faster but less optimal.
  Plan to optimise after migration.

When trade-offs are unclear, prioritise in this order: Safety → Security → Reliability →
Compliance → Cost → Performance → Sustainability.

## Cloud-specific resources

When the user needs provider-specific guidance, point them to:

- **AWS**: AWS Well-Architected Tool, AWS Trusted Advisor, AWS Well-Architected Labs
- **Azure**: Azure Well-Architected Review, Azure Advisor, Azure Architecture Center
- **GCP**: Google Cloud Architecture Framework, Active Assist, Architecture Center

For provider-specific best practice IDs (e.g., AWS REL04-BP02, Azure reliability checklist
items), read the relevant reference file which contains the mapping.
