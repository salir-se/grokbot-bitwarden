# Operational Excellence

The ability to support development and run workloads effectively, gain insight into
operations, and continuously improve processes and procedures to deliver business value.

## Design principles

1. **Organise teams around business outcomes** — Align operating models, goals, and KPIs
   at all levels. Leadership should invest in cloud operations transformation. Use the right
   operating model for each team and workload.

2. **Implement observability for actionable insights** — Gain comprehensive understanding
   of workload behaviour, performance, reliability, cost, and health. Establish KPIs. Build
   health models per user flow. Correlate telemetry for end-to-end insights. Alert on
   meaningful operational conditions, not noise.

3. **Automate safely** — Define workload and operations as code (IaC). Automate in response
   to events with guardrails: rate control, error thresholds, approval gates. Replace manual
   effort with mechanisms that check for compliance.

4. **Make frequent, small, reversible changes** — Use automated deployment with smaller
   incremental changes to reduce blast radius. Employ safe deployment strategies (canary,
   blue-green, progressive rollout). Plan for unsuccessful changes with automatic rollback.

5. **Refine operations procedures frequently** — Evolve operations as workloads evolve.
   Hold regular reviews. Use runbooks for standard procedures and playbooks for investigation.
   Gamify to share best practices.

6. **Anticipate failure** — Drive failure scenarios to understand risk profiles. Test
   procedures and team response. Make informed decisions about open risks.

7. **Learn from all operational events** — Perform post-incident analysis and retrospectives.
   Share lessons across teams and the entire organisation. Drive continuous improvement.

8. **Use managed services** — Reduce operational burden. Build procedures around managed
   service interactions rather than undifferentiated infrastructure.

9. **Ensure operational readiness** — Define SLOs and perform comprehensive monitoring,
   performance testing, and capacity planning before going to production. Create support
   plans for production workloads.

## Key practice areas

### Organisation
- Define shared business goals and priorities across teams
- Ensure every component, process, and procedure has an identified owner
- Evaluate governance and compliance requirements
- Evaluate threat landscape and manage risks in a risk registry
- Empower team members to take action and escalate when outcomes are at risk
- Encourage experimentation, learning, and skill growth

### Prepare
- Implement application, user experience, and dependency telemetry
- Implement distributed tracing across the workload
- Use version control, configuration management, and CI/CD pipelines
- Perform patch management and share design standards
- Use multiple environments (dev, staging, prod)
- Ensure a consistent review of operational readiness (ORR)

### Operate
- Analyse workload metrics, logs, and traces
- Create actionable alerts (every alert should have a documented response)
- Build dashboards that communicate status and trends
- Use a process for event, incident, and problem management
- Define escalation paths and customer communication plans
- Automate responses to operational events where possible

### Evolve
- Have a process for continuous improvement
- Implement feedback loops from operations back to design
- Perform knowledge management and document lessons learned
- Allocate dedicated time for improvements
- Review operations metrics regularly to prioritise improvements

## Trade-offs

- **Operational Excellence vs Cost**: Extensive observability, automation, and safe
  deployment infrastructure cost money. Invest proportionally to workload criticality.
- **Operational Excellence vs Speed**: Safe deployment and thorough testing slow releases.
  The investment pays back through fewer production incidents and faster recovery.

## Design patterns

- **Health Endpoint Monitoring**: Expose health check endpoints for each component.
- **Circuit Breaker**: Prevent cascading failures by failing fast when a dependency is down.
- **Strangler Fig**: Incrementally replace legacy components without big-bang rewrites.
- **Blue-Green / Canary Deployment**: Safe rollout strategies.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| IaC | CloudFormation, CDK | ARM/Bicep, Terraform | Deployment Manager, Terraform |
| CI/CD | CodePipeline, CodeBuild | Azure DevOps, GitHub Actions | Cloud Build, Cloud Deploy |
| Monitoring | CloudWatch, X-Ray | Azure Monitor, App Insights | Cloud Monitoring, Cloud Trace |
| Operations | Systems Manager | Azure Automation | Cloud Operations Suite |
| Advisor | Trusted Advisor, DevOps Guru | Azure Advisor | Active Assist |
