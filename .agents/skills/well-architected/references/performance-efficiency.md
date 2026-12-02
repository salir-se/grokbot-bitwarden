# Performance Efficiency

The ability to use computing resources efficiently to meet system requirements, and to maintain
that efficiency as demand changes and technologies evolve.

## Design principles

1. **Democratise advanced technologies** — Consume complex technologies (databases, ML, media
   processing) as managed services rather than building and operating them yourself. Let your
   team focus on product development.

2. **Go global in minutes** — Deploy in multiple regions for lower latency and better user
   experience. Use edge locations and CDNs to bring content closer to users.

3. **Use serverless architectures** — Remove the need to manage servers for traditional
   compute. Use serverless compute, storage, and event services to reduce operational burden
   and align costs with actual usage.

4. **Experiment more often** — With virtual resources, quickly run comparative benchmarks
   using different instance types, storage configurations, or architectures. Measure before
   committing.

5. **Consider mechanical sympathy** — Understand how services are consumed and match
   technology to workload characteristics. Choose databases based on access patterns, compute
   based on workload shape, storage based on I/O requirements.

6. **Design to scale out** — Design for horizontal scaling by adding/removing instances.
   Avoid session stickiness. Identify bottlenecks. Decompose workloads by scaling
   requirements. Use autoscaling based on live metrics.

7. **Partition around limits** — Use partitioning to work around database, network, and
   compute limits. Partition data horizontally, vertically, or functionally. Design
   partition keys to avoid hotspots.

8. **Minimize coordination** — Reduce coordination between services for scalability. Use
   decoupled, asynchronous communication. Embrace eventual consistency where appropriate.
   Use domain events to synchronise state without tight coupling.

## Key practice areas

### Architecture selection
- Learn available cloud services and features; stay current with new releases
- Factor cost into architectural decisions alongside performance
- Evaluate trade-offs using benchmarks and data-driven approaches
- Use reference architectures and established patterns
- Avoid premature optimisation — measure first, then optimise

### Compute
- Select compute type (VMs, containers, functions) based on workload characteristics
- Right-size compute resources; start small and scale based on metrics
- Scale dynamically using autoscaling policies
- Use hardware accelerators (GPUs, TPUs, custom silicon) where workload-appropriate
- Collect and analyse compute-related metrics continuously

### Data management
- Choose purpose-built data stores based on access patterns, throughput, and consistency
- Implement caching strategies (CDN, in-memory cache, application-level cache)
- Optimise query performance through indexing, query design, and read replicas
- Monitor data store performance metrics

### Networking and content delivery
- Understand how networking impacts application performance
- Use CDNs and edge locations to reduce latency
- Choose appropriate connectivity (VPN, dedicated connections, peering)
- Use load balancing to distribute traffic efficiently
- Choose network protocols that match performance requirements
- Optimise network configuration based on monitoring data

### Process and culture
- Define workload as code (IaC) for repeatable, consistent deployments
- Use CI/CD pipelines with automated performance testing
- Establish KPIs that capture both technical and business metrics
- Automate load testing as part of the release pipeline
- Make performance metrics visible per build version
- Review and optimise architecture regularly; adopt a culture of continuous improvement

## Trade-offs

- **Performance vs Cost**: Over-provisioning improves performance but wastes money.
  Auto-scaling and right-sizing balance this dynamically.
- **Performance vs Reliability**: Synchronous replication ensures consistency but adds
  latency. Async replication is faster but risks data lag.
- **Performance vs Security**: Encryption, inspection, and WAF rules add latency.
  Design security that meets SLOs without crippling throughput.

## Design patterns

- **CQRS**: Separate read and write models for different performance characteristics.
- **Event sourcing**: Append-only event store for high-throughput write operations.
- **Cache-aside**: Load data into cache on demand; reduce database pressure.
- **CDN / Static content hosting**: Serve static assets from edge locations.
- **Competing consumers**: Process queue messages in parallel for throughput.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| Compute | EC2, Lambda, Fargate, EKS | VMs, Functions, AKS, Container Apps | Compute Engine, Cloud Run, GKE |
| CDN | CloudFront | Front Door, CDN | Cloud CDN |
| Caching | ElastiCache, DAX | Cache for Redis | Memorystore |
| Database | RDS, DynamoDB, Aurora | Cosmos DB, SQL Database | Cloud SQL, Spanner, Bigtable |
| Load testing | (third-party) | Azure Load Testing | (third-party) |
| Right-sizing | Compute Optimizer | Azure Advisor | Recommender |
