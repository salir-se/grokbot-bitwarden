# Sustainability

The ability to continually improve sustainability impacts by reducing energy consumption
and increasing efficiency across all components of a workload. Sustainability is not a
trade-off against other business objectives — optimising for sustainability often improves
performance, cost, and reliability simultaneously.

## Design principles

1. **Understand your impact** — Measure the energy, carbon, and water impact of your
   cloud workload. Include all sources: compute, storage, networking, customer use of
   your products, and eventual decommissioning. Compare productive output with total
   impact. Establish KPIs per unit of work (per transaction, per user).

2. **Establish sustainability goals** — Set long-term goals like reducing compute and
   storage per transaction. Model ROI of sustainability improvements. Plan for growth so
   that scaling results in reduced impact intensity, not linear increase.

3. **Maximise utilisation** — Right-size workloads for high utilisation and energy
   efficiency. Two hosts at 30% utilisation are less efficient than one at 60% due to
   baseline power consumption per host. Reduce idle resources, processing, and storage.

4. **Anticipate and adopt efficient offerings** — Monitor and evaluate new, more efficient
   hardware and software. Design for flexibility to rapidly adopt energy-efficient
   instance types, architectures, and managed services.

5. **Use managed services** — Shared services across a broad customer base maximise
   resource utilisation and reduce per-tenant infrastructure. Managed services also
   benefit from provider-level efficiency optimisations.

6. **Reduce downstream impact** — Reduce the energy and resources required for customers
   to use your services. Minimise the need for device upgrades through backward-compatible
   code and efficient payload sizes.

## Key practice areas

### Region selection
- Choose regions based on both business requirements and sustainability goals
- Consider the carbon intensity of the energy grid powering each region
- Some providers indicate greener regions (e.g., GCP's leaf icon, AWS sustainability
  data, Azure emissions dashboard)

### Alignment to demand
- Scale infrastructure dynamically to match actual demand
- Identify periods of low/no utilisation and scale down or terminate resources
- Align SLAs with sustainability — don't over-provision for targets that aren't needed
- Analyse application assets for redundancy and decommission unused assets
- Optimise geographic placement to reduce network distance for users
- Implement buffering or throttling to flatten demand curves

### Software and architecture
- Optimise for asynchronous and scheduled jobs to maintain even resource utilisation
- Remove or refactor components with low or no use
- Profile and optimise the hottest code paths (most time or resource consuming)
- Implement backward-compatible code to minimise customer device upgrades
- Manage payload sizes to respect target device constraints
- Choose data access and storage patterns that minimise resource usage

### Data management
- Classify data to understand its business value and retention requirements
- Match storage technology to access patterns (SSD for active, magnetic/archival for cold)
- Automate lifecycle policies to move data to efficient tiers and delete when no longer needed
- Right-size block storage; use elastic volumes to grow without over-provisioning
- Deduplicate data at file and block level for backups
- Use shared file systems and single sources of truth to avoid duplication
- Minimise data movement across networks
- Only back up data with business value or compliance requirements

### Hardware and services
- Use the minimum amount of hardware to meet needs; update frequently as needs change
- Monitor new instance types and adopt energy-efficient options (e.g., ARM-based instances
  like AWS Graviton, Azure Ampere, GCP Tau)
- Use managed services to distribute sustainability impact across all tenants
- Only run GPU instances when actively needed; decommission with automation when idle

### Process and culture
- Communicate and cascade sustainability goals across the organisation
- Test and validate improvements before deploying; account for cost of testing
- Keep workloads up to date — modern OS, libraries, and frameworks are more efficient
- Increase utilisation of build and pre-production environments:
  - Schedule availability to coincide with working hours
  - Use hibernation to preserve state and bring instances online only when needed
  - Use spot/preemptible instances and burst-capable types for dev/test
- Use managed device farms for testing to spread hardware impact across tenants

## The sustainability-performance virtuous cycle

Systems optimised for performance inherently consume fewer resources. An application
that completes a task faster requires compute for a shorter duration, consuming less
energy. Optimised performance also leads to lower latency and better user experience.
Time and energy are not wasted by resources waiting on inefficient processes.

This means sustainability improvements often deliver cost savings and performance
gains simultaneously — they are not competing objectives.

## Trade-offs

- **Sustainability vs Reliability**: Multi-region redundancy increases carbon footprint.
  Right-size redundancy to actual business needs rather than defaulting to maximum.
- **Sustainability vs Performance**: Over-provisioning for peak performance wastes
  resources during low-usage periods. Use auto-scaling to match supply to demand.
- **Sustainability vs Speed-to-market**: Optimising for efficiency takes engineering
  effort. Start with quick wins (right-sizing, scheduling, lifecycle policies) and
  iterate.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| Carbon data | Customer Carbon Footprint Tool | Emissions Impact Dashboard | Carbon Footprint dashboard |
| Efficient compute | Graviton instances | Ampere-based VMs | Tau VMs, C3A |
| Auto scaling | Auto Scaling, Lambda | VMSS autoscale, Functions | Managed Instance Groups, Cloud Run |
| Storage lifecycle | S3 Lifecycle, Glacier | Blob tiers, lifecycle mgmt | Storage classes, lifecycle |
| Region sustainability | Region sustainability data | Sustainability calculator | Carbon-free energy % per region |
| Right-sizing | Compute Optimizer | Azure Advisor | Recommender |
