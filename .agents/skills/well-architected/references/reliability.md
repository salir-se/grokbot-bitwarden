# Reliability

The ability of a workload to perform its intended function correctly and consistently when
it is expected to. A reliable workload is resilient (withstands faults), recoverable (restores
operations within targets), and available (accessible at the promised quality level).

## Design principles

1. **Design for business requirements** — Set clear availability and recovery targets
   per user flow, not system-wide. Define RTO (recovery time objective) and RPO (recovery
   point objective) based on business impact. Anchor design around realistic time horizons
   and factor in dependencies outside your control.

2. **Design for resilience** — Distinguish critical-path components from those that can
   degrade. Identify potential failure points via failure mode analysis (FMA). Build
   self-preservation with fault isolation, graceful degradation, and circuit breakers.
   Add capability to scale out critical components. Build redundancy across zones and regions.

3. **Design for recovery** — Have structured, tested, documented recovery plans aligned
   with RTO/RPO targets. Ensure you can repair stateful data to a trusted recovery point.
   Implement automated self-healing. Replace stateless components with immutable ephemeral
   units.

4. **Design for operations** — Build observable systems that correlate telemetry. Predict
   malfunctions via prioritised, actionable alerts. Simulate failures in production and
   pre-production. Automate testing, deployment, and operations. Continuously learn from
   incidents.

5. **Keep it simple** — Avoid overengineering. Add components only if they help achieve
   target business value. Keep the critical path lean. Establish and enforce standards.
   Take advantage of platform-provided features. Simplicity reduces the surface area for
   misconfigurations and unexpected interactions.

## Key practice areas

### Foundations
- Know your service quotas/limits and plan around them
- Monitor quotas and automate increases where possible
- Plan network topology for multi-environment and hybrid connectivity
- Use highly available connectivity for public endpoints
- Ensure IP allocation accounts for expansion

### Workload architecture
- Segment workloads using SOA or microservices architecture
- Build services focused on specific business domains
- Provide service contracts per API
- Implement loosely coupled dependencies
- Do constant work (steady-state over spiky, reactive patterns)
- Make mutating operations idempotent

### Change management
- Monitor all components; send notifications on threshold crossings
- Design for automatic scaling to adapt to demand changes
- Implement controlled change processes with automation
- Deploy using immutable infrastructure
- Integrate functional and resiliency testing in deployment pipelines

### Failure management
- Back up all data that needs backing up; test restore regularly
- Secure and encrypt backups; perform periodic recovery drills
- Deploy across multiple locations (zones, regions) for fault isolation
- Use bulkhead architectures to limit blast radius
- Automate healing on all layers
- Rely on data plane (not control plane) during recovery
- Use static stability to prevent bimodal behaviour
- Define and test disaster recovery plans
- Regularly test reliability via chaos engineering and game days

## Key reliability patterns

- **Static stability**: Pre-provision capacity so the system continues working even when
  a dependency is unavailable. Avoids dangerous mode switches under stress.
- **Bulkhead isolation**: Partition into cells/shards so failure in one doesn't cascade.
- **Graceful degradation**: Convert hard dependencies to soft ones; serve reduced
  functionality instead of total failure.
- **Circuit breaker**: Stop calling a failing dependency; fail fast rather than queuing.
- **Retry with exponential backoff**: Handle transient failures with controlled retries.
- **Throttling**: Protect services from being overwhelmed by controlling request rate.
- **Queue-based load levelling**: Buffer requests to smooth demand spikes.
- **Health endpoint monitoring**: Expose health checks for load balancers and orchestrators.
- **Self-healing**: Detect failures automatically and trigger recovery without human
  intervention.

## Failure mode analysis (FMA)

A structured technique to identify and mitigate reliability risks during design:

1. **Identify all components and their dependencies** in each user flow.
2. **For each component, list potential failure modes** (crash, timeout, data corruption,
   quota exhaustion, misconfiguration, dependency unavailable).
3. **Rate each failure** by probability and impact on the user experience.
4. **Design mitigations** — redundancy, retry, fallback, circuit breaker, manual override.
5. **Document residual risk** — some risks are accepted; make this explicit.
6. **Review regularly** — FMA should be updated as the architecture evolves.

## Trade-offs

- **Reliability vs Cost**: Multi-region, active-active deployments are expensive.
  Right-size redundancy per flow based on business impact.
- **Reliability vs Performance**: Data replication across regions adds latency.
  Choose replication strategy (sync vs async) based on RPO requirements.
- **Reliability vs Simplicity**: Redundancy and fallback logic increase complexity.
  Only add resilience where the business case justifies it.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| Auto scaling | Auto Scaling, Lambda | VMSS, AKS autoscaler | Managed Instance Groups, GKE |
| Load balancing | ALB/NLB, Global Accelerator | Azure Load Balancer, Front Door | Cloud Load Balancing |
| Backup | AWS Backup, S3 versioning | Azure Backup, Blob versioning | Cloud Storage, Backup & DR |
| DR | Elastic Disaster Recovery | Site Recovery | Cross-region replication |
| Multi-region | Route 53 failover | Traffic Manager, Front Door | Global LB, Cloud DNS |
| Chaos testing | Fault Injection Simulator | Azure Chaos Studio | Litmus, Gremlin (third-party) |
