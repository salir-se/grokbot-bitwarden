# Security

Protect data, systems, and assets by maintaining confidentiality, integrity, and availability.
A secure workload is resilient to attacks and incorporates the interrelated security principles
of the CIA triad.

## Design principles

1. **Adopt zero trust** — Never trust, always verify. Grant access based on continuous
   verification of trust. Every request is authenticated and authorised regardless of
   network location. Assume breach.

2. **Implement a strong identity foundation** — Centralise identity management. Enforce
   least privilege and separation of duties. Eliminate long-term static credentials. Use
   temporary, scoped credentials for programmatic access. Enforce MFA everywhere.

3. **Apply security at all layers (defense in depth)** — Apply controls at network edge,
   VPC/VNet, load balancers, compute instances, operating systems, applications, and data.
   No single layer is sufficient on its own.

4. **Protect confidentiality** — Classify data by sensitivity. Use encryption, tokenisation,
   and access control. Keep people away from data — reduce direct access and manual processing.
   Maintain audit trails for all data access.

5. **Protect integrity** — Prevent tampering of business logic, deployment processes, data,
   and infrastructure. Validate software integrity. Use immutable infrastructure and
   signed artefacts.

6. **Protect availability** — Balance availability architecture with security architecture.
   Security controls should stop bad actors without blocking legitimate users. Design
   security to support (not undermine) reliability targets.

7. **Automate security best practices** — Create secure architectures defined and managed as
   code. Automate security testing, compliance checking, and incident response. Software-based
   security scales better than manual processes.

8. **Prepare for security events** — Have incident management plans, forensic capabilities,
   and tested playbooks. Pre-provision access and tools. Run security game days. Assume
   incidents will happen; measure time to detect and respond.

9. **Sustain and evolve your security posture** — Security is not a one-time effort.
   Continuously improve defences. Stay up to date with threats and new security services.
   Align improvements with industry maturity models.

10. **Shift left** — Implement security controls early in the software development lifecycle.
    Use threat modeling in the design phase. Automate security testing in CI/CD pipelines.
    The earlier defects are found, the cheaper they are to fix.

## Key practice areas

### Security foundations
- Separate workloads by account/subscription/project based on sensitivity
- Secure root/admin accounts with MFA and restrict usage
- Identify and validate control objectives via threat modelling
- Automate deployment of standard security controls
- Establish a security baseline and measure against it

### Identity and access management
- Manage human identities (admins, developers, end users) via centralised IdP
- Manage machine identities (services, functions, containers) with auto-rotating credentials
- Grant least privilege access; reduce permissions continuously
- Establish emergency access processes
- Define permission guardrails at the organisation level
- Manage access based on lifecycle (joiner/mover/leaver)

### Detection
- Configure comprehensive service and application logging
- Centralise logs, findings, and metrics in standardised locations
- Correlate and enrich security alerts
- Initiate automated remediation for non-compliant resources
- Use threat detection services for continuous monitoring

### Infrastructure protection
- Create network layers (perimeter, DMZ, application, data)
- Control traffic flow within and between layers
- Implement inspection-based protection (WAF, IDS/IPS)
- Provision compute from hardened, immutable images
- Reduce interactive/manual access to production

### Data protection
- Classify data and apply protection controls based on sensitivity
- Encrypt data at rest and in transit by default
- Implement secure key and certificate management
- Automate data lifecycle management
- Automate identification and classification of sensitive data

### Incident response
- Identify key personnel and external resources before incidents occur
- Develop and test security incident response playbooks
- Prepare forensic capabilities (clean rooms, isolated environments)
- Pre-provision access and tools needed during incidents
- Run regular incident response game days

### Application security
- Embed security ownership in workload teams
- Automate security testing throughout the SDLC
- Conduct code reviews and regular penetration testing
- Centralise dependency management; track and patch vulnerabilities
- Use threat modelling in design phase to find flaws early

## Trade-offs

- **Security vs Reliability**: Security controls (firewalls, inspection) can introduce
  failure points and latency. Design security components to match the reliability targets
  of the workload.
- **Security vs Performance**: Encryption, token validation, and deep packet inspection
  add overhead. Choose controls that balance protection with performance requirements.
- **Security vs Cost**: Comprehensive security monitoring and logging are expensive.
  Prioritise based on data classification and threat model.

## Design patterns

- **Gatekeeper**: Protect back-end services via a dedicated host for request validation.
- **Valet Key**: Use time-limited tokens for direct resource access.
- **Federated Identity**: Delegate authentication to an external identity provider.
- **Bulkhead / Segmentation**: Isolate components so a breach in one doesn't cascade.

## Provider-specific tooling

| Capability | AWS | Azure | GCP |
|-----------|-----|-------|-----|
| Identity | IAM, IAM Identity Center | Entra ID, RBAC | Cloud IAM, Workload Identity |
| Threat detection | GuardDuty, Security Hub | Defender for Cloud, Sentinel | Security Command Center |
| Network security | VPC, WAF, Shield | NSG, Azure Firewall, WAF | Cloud Armor, VPC Service Controls |
| Key management | KMS | Key Vault | Cloud KMS |
| Data protection | Macie, S3 encryption | Purview, Storage encryption | DLP, CMEK |
| Audit | CloudTrail, Config | Activity Log, Policy | Audit Logs, Organization Policy |
