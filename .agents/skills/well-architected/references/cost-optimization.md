# Cost Optimization

The ability to run systems to deliver business value at the lowest price point.

## Design principles

1. **Implement Cloud Financial Management** — Dedicate time and resources to build
   financial management capability. Establish ownership, partnership between finance and
   technology, cloud budgets and forecasts. Create a cost-aware culture.

2. **Adopt a consumption model** — Pay only for what you use. Scale resources based on
   business requirements, not elaborate forecasting. Shut down dev/test environments when
   not in use (potential 75% savings for 8hr/day usage).

3. **Measure overall efficiency** — Measure business output and the costs of delivering it.
   Use unit economics (cost per transaction, cost per user) to track improvement over time.

4. **Stop spending on undifferentiated heavy lifting** — Use managed services to remove
   operational burden. Focus team effort on business logic and customer value, not
   infrastructure maintenance.

5. **Analyse and attribute expenditure** — Accurately identify usage and cost per workload.
   Tag resources consistently. Attribute costs to workload owners to drive accountability
   and optimisation behaviour.

## Key practice areas

### Cloud Financial Management
- Establish ownership of cost optimisation (dedicated person or team)
- Build a partnership between finance and engineering
- Set cloud budgets and forecasts; monitor proactively
- Implement cost awareness in organisational processes
- Report and notify on cost trends; quantify business value from savings
- Keep up with new service releases that could reduce costs

### Expenditure and usage awareness
- Implement governance: policies, goals, account structure, groups, roles
- Implement cost controls and spending limits
- Configure detailed cost reporting and tagging
- Establish cost attribution categories (by team, project, environment)
- Monitor cost and usage at the right granularity (daily for trends, hourly for analysis)
- Track resources through their lifecycle; decommission unused resources
- Combine resource tagging with lifecycle tracking to find orphaned resources

### Cost-effective resources
- Evaluate cost during service selection (managed vs self-managed)
- Right-size resources based on actual utilisation data, not guesswork
- Use pricing models appropriate to each workload:
  - **On-demand**: For variable, unpredictable workloads
  - **Committed use / reservations**: Up to 60-75% savings for steady-state workloads
  - **Spot / preemptible**: Up to 90% savings for fault-tolerant, flexible workloads
- Plan for data transfer charges — small architectural changes can drastically reduce
  egress costs over time
- Select software with cost-effective licensing; consider open-source alternatives

### Manage demand and supply
- Analyse workload demand patterns (periodic, predictable, spiky)
- Implement auto-scaling using demand-based or schedule-based policies
- Use throttling, buffering, or queuing to smooth demand and serve with fewer resources
- Right-size correctly: over-utilisation degrades performance, under-utilisation wastes money

### Optimise over time
- Review existing architecture regularly against new service offerings
- Evaluate the cost of effort — automate expensive manual operations
- Develop a workload review process and schedule regular reviews
- Use advisor services to identify optimisation opportunities

## Trade-offs

- **Cost vs Reliability**: Reducing redundancy saves money but increases risk. Size
  redundancy to business criticality of each flow.
- **Cost vs Performance**: Cheaper resources may underperform. Use benchmarks to find
  the sweet spot.
- **Cost vs Speed-to-market**: Optimisation takes time. Sometimes lifting and shifting
  now and optimising later is the right business decision.

## Design patterns

- **Auto-scaling**: Match supply to demand automatically.
- **Queue-based load levelling**: Smooth demand to use smaller, cheaper compute.
- **Serverless**: Pay per invocation eliminates idle resource costs.
- **Reserved capacity**: Commit to steady-state usage for discounts.
- **Right-sizing**: Continuously match resource allocation to actual usage.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| Cost visibility | Cost Explorer, CUR | Cost Management, Advisor | Billing Reports, Recommender |
| Budgets/alerts | AWS Budgets | Azure Budgets | Budget Alerts |
| Rightsizing | Compute Optimizer, Trusted Advisor | Azure Advisor | Recommender |
| Commitments | Savings Plans, Reserved Instances | Reservations, Savings Plans | Committed Use Discounts |
| Spot/preemptible | Spot Instances | Spot VMs | Preemptible/Spot VMs |
| Governance | Organizations, SCPs | Management Groups, Policy | Organization Policy, Quotas |
