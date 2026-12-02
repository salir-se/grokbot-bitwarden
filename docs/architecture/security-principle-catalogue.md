# Software Architecture Security & Resilience Principle Catalogue

**Version:** 0.1 draft  **Generated:** 2026-07-02  **Format:** Markdown  **Audience:** software architects, engineering leads, security, platform, operations, product owners, and audit/compliance stakeholders.

> **Repo note:** Adopted verbatim from `salir-se/salir` (`docs/architecture/security-principle-catalogue.md`) on 2026-12-02 for org-wide traceability (`MET-07`). Applied to `grokbot-bitwarden` alongside [`security-principles.md`](./security-principles.md) and [`../spec/04-requirements.md`](../spec/04-requirements.md).

---
## 1. Purpose
This document converts security, resilience, and compliance expectations into practical software architecture principles. It is intended to help teams design SaaS, cloud, API, data, and AI systems that are easier to align with ISO/IEC 27001, DORA, NIST Cybersecurity Framework v2, CIS Critical Controls v8, and internal ICT security standards.
This is **not** a legal opinion or a complete formal control matrix. It is an architecture-oriented catalogue that helps teams translate control requirements into design, engineering, operating, and evidence practices.
---
## 2. Source basis
The catalogue is based on the following reference families:

- ISO/IEC 27001: information security management system, risk-based controls, governance, monitoring, continual improvement.
- DORA: ICT risk management, digital operational resilience, incident handling, continuity, third-party ICT risk, resilience testing.
- NIST Cybersecurity Framework v2: Govern, Identify, Protect, Detect, Respond, Recover.
- CIS Critical Controls v8: practical safeguards for inventory, secure configuration, access control, vulnerability management, logging, recovery, and secure software.
- Uploaded reference: *Information and Communication Technology Security Standard*, valid from 2026-04-24, including organisational, technical, staff, physical, and AI-specific control requirements.

The uploaded standard is especially important because it defines control requirements as **what must be achieved**, not exactly **how** to implement them, and applies controls proportionally based on **Confidentiality, Integrity, and Availability** classification.
---
## 3. How to use this catalogue
Use this catalogue in four steps:

1. **Classify the asset.** Determine confidentiality, integrity, availability, business criticality, exposure, and third-party dependency level.
2. **Select relevant principle sections.** Not every principle applies equally to every asset. Critical or regulated systems need deeper evidence.
3. **Translate principles into controls.** Create concrete implementation tasks, acceptance criteria, runbooks, monitoring rules, and tests.
4. **Collect evidence automatically.** Prefer pipeline output, configuration scans, logs, tickets, reports, dashboards, and signed approvals over manual statements.

Recommended principle record format for internal implementation:

```text
ID:
Principle:
Purpose:
Architecture impact:
Engineering or operations requirement:
Evidence expected:
Applicability: Confidentiality / Integrity / Availability / Criticality:
Owner:
Review cadence:
Exceptions or compensating controls:
Related standards or control families:
```

---
## 4. Applicability model
Controls should be applied proportionally. Use this simple model unless your organization already has a stronger classification scheme.

| Dimension | Low | Medium | High |
|---|---|---|---|
| Confidentiality | Public or low sensitivity | Internal or customer-relevant | Sensitive, personal, regulated, contractual, or strategic |
| Integrity | Errors are tolerable and easy to fix | Errors affect users, reporting, or decisions | Errors affect money, legal duties, safety, access, or critical operations |
| Availability | Downtime has limited impact | Downtime harms users or internal operations | Downtime affects critical business services, regulated operations, or major customers |
| Exposure | Internal only | Partner or limited external exposure | Public internet, privileged admin, broad API, or high-value target |
| Third-party dependency | Optional or replaceable | Important dependency | Critical provider, data processor, or operational bottleneck |

When in doubt, design for the higher classification until risk owners approve a lower requirement.
---
## 5. Architecture lenses
Many controls describe the same topic from different perspectives. Use the following lenses to avoid gaps:

| Lens | Main question | Typical evidence |
|---|---|---|
| Governance | Who owns this, who approves it, and which rules apply? | RACI, policy mapping, approval record |
| Architecture | How is the system designed to reduce risk and blast radius? | ADR, diagrams, data-flow maps, threat model |
| Engineering | How is the design implemented safely? | Code review, tests, scans, CI/CD gates |
| Operations | How is the system run, monitored, restored, and changed? | Runbooks, dashboards, deployment logs, incident records |
| Audit and evidence | How can we prove the control exists and works? | Reports, logs, tickets, review records, remediation evidence |
---
## 6. Core architecture principles

1. Classify every asset by confidentiality, integrity, availability, and business criticality before selecting controls.
2. Assign accountable owners to every service, data store, integration, AI system, and infrastructure component.
3. Use secure-by-design and resilience-by-design from the first architecture decision.
4. Make the reference architecture the default path and exceptions explicit.
5. Prefer least privilege, default deny, and explicit authorization at every boundary.
6. Separate human identities, machine identities, service accounts, and emergency access.
7. Separate production from non-production across accounts, data, secrets, networks, and access.
8. Do not expose internal assets directly to the internet unless designed and approved for that purpose.
9. Encrypt sensitive data in transit and at rest using approved and current cryptography.
10. Manage keys, certificates, tokens, and secrets through controlled lifecycle processes.
11. Use explicit API, event, file, and data schemas with safe versioning and migration paths.
12. Validate external and internal input at system boundaries and before privileged actions.
13. Make changes traceable from requirement to approval, code, build, deployment, monitoring, and rollback.
14. Use formal emergency change procedures without allowing emergency paths to become permanent bypasses.
15. Maintain a complete, accurate, and regularly reviewed inventory of ICT and information assets.
16. Document dependencies, data flows, network flows, and third-party service relationships.
17. Use security testing across the full lifecycle, not only before release.
18. Continuously monitor vulnerabilities and patch based on risk, exposure, and exploitability.
19. Centralize logs and protect them from tampering, deletion, and unauthorized access.
20. Log security-relevant events with enough detail to support incident investigation and audit.
21. Test anomaly detection, alerting, backup, restore, failover, and incident response regularly.
22. Define RTO, RPO, degraded modes, and continuity scenarios for critical business services.
23. Preserve security controls during disruption or document compensating controls before disruption occurs.
24. Treat third-party ICT providers as part of the architecture, not outside it.
25. Require critical providers to support incident reporting, continuity testing, monitoring, audit, and exit strategy.
26. Track findings from scans, tests, audits, incidents, and reviews until remediation or risk acceptance.
27. Design AI systems with explicit boundaries, data-use restrictions, input/output validation, monitoring, and human oversight.
28. Avoid production data in lower environments unless approved, time-limited, protected, and risk-managed.
29. Automate evidence generation wherever possible to make compliance observable, repeatable, and auditable.
30. Review principles, controls, and evidence at least annually and after major business, threat, or architecture changes.

---
## 7. Detailed principle catalogue (190 principles)

### Section overview

| # | Section | Principle IDs | Count |
|---:|---|---|---:|
| 1 | Governance, ownership, risk, and policy | GOV-01 - GOV-10 | 10 |
| 2 | Asset inventory, classification, and data labelling | AST-01 - AST-10 | 10 |
| 3 | Secure architecture and secure SDLC | SDLC-01 - SDLC-12 | 12 |
| 4 | Change, release, and configuration management | CHG-01 - CHG-12 | 12 |
| 5 | Identity, access, privileged access, and segregation of duties | IAM-01 - IAM-12 | 12 |
| 6 | Data protection, cryptography, keys, and certificates | DAT-01 - DAT-12 | 12 |
| 7 | Logging, monitoring, detection, and audit trails | LOG-01 - LOG-12 | 12 |
| 8 | Incident management, evidence, communication, and reporting | INC-01 - INC-12 | 12 |
| 9 | Backup, restore, continuity, disaster recovery, and resilience | RES-01 - RES-12 | 12 |
| 10 | Network, infrastructure, segmentation, and platform hardening | NET-01 - NET-12 | 12 |
| 11 | Vulnerability, patch, dependency, and legacy-system management | VUL-01 - VUL-12 | 12 |
| 12 | Third-party, outsourced development, vendor risk, and exit strategy | TPR-01 - TPR-10 | 10 |
| 13 | Testing, independent assurance, remediation, and compliance review | TST-01 - TST-12 | 12 |
| 14 | Operations, runbooks, capacity, scheduling, and time integrity | OPS-01 - OPS-10 | 10 |
| 15 | Endpoint, physical, remote-work, and staff-supporting controls | EPS-01 - EPS-10 | 10 |
| 16 | AI security, AI governance, AI boundaries, and human oversight | AI-01 - AI-12 | 12 |
| 17 | Metrics, control effectiveness, evidence, and audit reporting | MET-01 - MET-08 | 8 |

### 1. Governance, ownership, risk, and policy

**Primary alignment:** ISO 27001 ISMS governance; DORA ICT risk governance; NIST CSF Govern; CIS governance and control ownership; ICT standard organisational controls O.1.* and O.8.*.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| GOV-01 | Governance | Every software system must have a named business owner, technical owner, security owner, and operational owner. | Owner registry, service catalogue, RACI, escalation matrix. |
| GOV-02 | Risk | Security and resilience controls must be proportional to the system's confidentiality, integrity, availability, business criticality, and threat exposure. | Asset classification, risk assessment, control applicability decision. |
| GOV-03 | Policy | Architecture must trace back to approved information security policies, secure engineering principles, and reference architecture. | ADR links, architecture review minutes, approved reference architecture. |
| GOV-04 | Compliance | Legal, statutory, regulatory, contractual, and customer security requirements must be identified before design decisions are finalized. | Requirement register, contract clauses, compliance mapping. |
| GOV-05 | Architecture | High-risk architecture decisions must be recorded, justified, reviewed, and revisitable. | Architecture Decision Records, risk acceptance record, review history. |
| GOV-06 | Accountability | No system, API, data store, job, queue, AI model, or integration may run without accountable ownership. | Inventory ownership fields, orphan-asset reports. |
| GOV-07 | Exception | Exceptions to required controls must be explicit, time-limited, risk-accepted, and assigned to an owner. | Exception register, approval, expiry date, compensating controls. |
| GOV-08 | Segregation | Conflicting duties must be separated for approval, implementation, production access, and audit where feasible. | Access model, approval workflow, compensating controls. |
| GOV-09 | Operating model | Security, resilience, and compliance responsibilities must be embedded in project, product, and operating models. | Definition of Done, project templates, product governance checklist. |
| GOV-10 | Review | Policies, standards, architecture principles, and control mappings must be reviewed at least annually and after major changes. | Review calendar, version history, approval record. |

### 2. Asset inventory, classification, and data labelling

**Primary alignment:** ISO 27001 asset management and information classification; DORA ICT asset and dependency awareness; NIST Identify; CIS asset inventory; ICT standard O.3.*, O.1.7-O.1.9, T.3.1, T.12.7.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| AST-01 | Inventory | Maintain a complete inventory of applications, services, APIs, databases, queues, scheduled jobs, infrastructure, endpoints, certificates, and AI assets. | CMDB, service catalogue, cloud inventory, AI inventory. |
| AST-02 | Metadata | Every inventory record must include owner, classification, business function, location, configuration, environment, dependencies, and relationships. | Inventory schema, required metadata validation. |
| AST-03 | Currency | Inventory must update automatically or procedurally whenever assets are created, changed, retired, or integrated. | IaC tags, CI/CD registration, change-linked inventory updates. |
| AST-04 | Quality | Inventory accuracy must be reviewed regularly and discrepancies must be remediated. | Inventory review report, stale-asset report, remediation tickets. |
| AST-05 | Classification | Data and ICT assets must be classified by confidentiality, integrity, and availability, not only by confidentiality. | CIA classification record, BIA, risk profile. |
| AST-06 | Labelling | Data classification must be visible through labels, metadata, schemas, storage policies, or handling rules. | Data catalogue labels, database tags, object metadata. |
| AST-07 | Lineage | Important data flows must show source, transformation, storage, access, transfer, retention, and deletion path. | Data-flow diagrams, lineage maps, integration documentation. |
| AST-08 | Transfer | Rules or agreements must govern electronic, API, batch, file, and physical media transfers internally and with external parties. | Data transfer agreement, API contract, file transfer procedure. |
| AST-09 | Lifecycle | ICT and information assets must have a controlled lifecycle for acquisition, use, maintenance, return, reuse, and disposal. | Lifecycle procedure, disposal record, asset return reconciliation. |
| AST-10 | Acceptable use | Acceptable use rules must exist for ICT equipment, data, accounts, collaboration tools, cloud resources, and development tools. | Acceptable use policy, employee acknowledgement. |

### 3. Secure architecture and secure SDLC

**Primary alignment:** ISO 27001 secure development; DORA secure ICT acquisition and change; NIST Protect; CIS application software security; ICT standard O.1.1.a-c, T.1.1-T.1.12.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| SDLC-01 | Requirements | Technical and security requirements must be identified and approved before developing or acquiring ICT assets. | Security requirements, stakeholder approval, acceptance criteria. |
| SDLC-02 | Reference architecture | Systems must follow documented secure ICT architecture and engineering principles unless a formal exception is approved. | Architecture review, reference patterns, exception record. |
| SDLC-03 | Threat modelling | Material systems and significant changes must include threat modelling before implementation. | Threat model, abuse cases, mitigation backlog. |
| SDLC-04 | Secure coding | Secure coding principles must be applied consistently across application, infrastructure, automation, and test code. | Secure coding standard, code review checklist, training record. |
| SDLC-05 | Security acceptance | Every new asset, upgrade, and major version must define security acceptance criteria before release. | Release gate, acceptance test evidence, risk sign-off. |
| SDLC-06 | Static review | Static security code review must run before production deployment for relevant software changes. | SAST results, peer review, merge protection. |
| SDLC-07 | Dynamic review | Dynamic security testing must be used where system exposure, criticality, or data sensitivity justifies it. | DAST reports, API scan, authenticated scan evidence. |
| SDLC-08 | OSS control | Open-source packages, internal packages, and security functions must be analysed and tested before production use. | SCA report, license review, dependency approval. |
| SDLC-09 | Environment separation | Development, test, staging, and production environments must be separated across accounts, data, secrets, network paths, and access rights. | Environment architecture, account structure, access matrix. |
| SDLC-10 | Test data | Non-production environments should use synthetic, anonymized, pseudonymized, or randomized data; exceptions must be approved and time-limited. | Test data policy, exception approval, expiry ticket. |
| SDLC-11 | Outsourced development | Development performed outside the core IT function or by third parties must meet the same control requirements as internal development. | Vendor SDLC evidence, contract clauses, delivery review. |
| SDLC-12 | Shift-left and shift-right | Security testing must occur throughout the lifecycle: design, implementation, acceptance, deployment, and runtime. | Pipeline checks, architecture review, runtime monitoring. |

### 4. Change, release, and configuration management

**Primary alignment:** ISO 27001 change and configuration management; DORA change risk and operational resilience; NIST Govern/Protect/Recover; CIS secure configuration; ICT standard O.1.1.e-f, T.2.1-T.2.11, T.3.2-T.3.3.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| CHG-01 | Process | All production-impacting changes must follow a formal change management process. | Change tickets, workflow logs, approval records. |
| CHG-02 | Impact | Changes must be assessed for business impact, security impact, urgency, importance, complexity, and affected dependencies. | Impact assessment, dependency map, risk rating. |
| CHG-03 | Approval | Changes must be approved by appropriate stakeholders before production deployment. | Approval log, CAB record, product owner sign-off. |
| CHG-04 | Segregation | Requesting, approving, and implementing changes must be independent where feasible; otherwise compensating controls are required. | Workflow permissions, peer review, compensating control record. |
| CHG-05 | Testing | Changes must be tested in controlled environments using relevant test plans and data. | Test report, test data record, release gate evidence. |
| CHG-06 | Rollback | Every material change must have fallback, rollback, or fall-forward steps before deployment starts. | Rollback plan, runbook, deployment checklist. |
| CHG-07 | Emergency | Emergency changes must use a dedicated process with adequate safeguards and fast traceability. | Emergency change ticket, approval path, incident link. |
| CHG-08 | Post-review | Emergency and high-impact changes must be documented, reviewed, and approved after implementation in a timely manner. | Post-implementation review, retrospective, validation report. |
| CHG-09 | Documentation | Asset, user, operational, and architecture documentation must be updated when changes are implemented. | Updated runbook, architecture diagram, user documentation diff. |
| CHG-10 | Audit trail | All changes to software packages, source code, security functions, infrastructure, and configuration must be logged with who, what, when, and why. | Git history, CI/CD logs, cloud audit logs. |
| CHG-11 | Unauthorized change detection | Production change logs must be periodically reviewed to detect unauthorized or unapproved changes. | Monthly or quarterly review evidence, exception tickets. |
| CHG-12 | Release traceability | A release must be traceable from requirement to code, build artifact, approval, deployment, monitoring, and rollback evidence. | Traceability matrix, artifact hash, deployment record. |

### 5. Identity, access, privileged access, and segregation of duties

**Primary alignment:** ISO 27001 access control; DORA ICT access governance; NIST Protect; CIS account and access controls; ICT standard O.4.*, T.4.*.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| IAM-01 | Access model | Access to data, ICT assets, source code, infrastructure, and tools must be based on business and security requirements. | Access control policy, role catalogue, access matrix. |
| IAM-02 | Least privilege | Users, workloads, services, AI agents, and automation must receive only the access necessary for their task. | Role definitions, entitlement review, policy-as-code. |
| IAM-03 | Default deny | No access should be granted by default; access must be explicitly authorized. | IAM policy, network policy, deny-by-default tests. |
| IAM-04 | Identity lifecycle | The full lifecycle of human and machine identities must be managed from creation to deprovisioning. | Joiner-mover-leaver workflow, identity audit log. |
| IAM-05 | Verified issuance | Authentication information and devices must be issued only after identity verification. | Onboarding record, device/token issuance log. |
| IAM-06 | Revocation | Access rights must be revoked without undue delay when no longer necessary. | Offboarding automation, revocation SLA, audit evidence. |
| IAM-07 | Review | User access must be reviewed at least annually; high-risk or privileged access should be reviewed more often. | Access review campaign, certification evidence. |
| IAM-08 | Privileged access | Privileged, emergency, and administrator access must be need-to-use, time-limited, monitored, and justified. | PAM logs, JIT access request, session recording. |
| IAM-09 | MFA | Privileged accounts and administrative interfaces must use strong authentication or MFA where feasible. | MFA enforcement report, exception register. |
| IAM-10 | Source code | Read and write access to source code must be restricted, reviewed, and monitored. | Repository permissions, branch protection, audit logs. |
| IAM-11 | Machine identity | Service accounts, workload identities, robots, and tokens must have owners, scopes, rotation rules, and expiry where possible. | Service account inventory, secret metadata, owner field. |
| IAM-12 | Break-glass | Emergency access must be controlled, logged, reviewed, and tested without becoming a permanent bypass. | Break-glass procedure, test record, post-use review. |

### 6. Data protection, cryptography, keys, and certificates

**Primary alignment:** ISO 27001 information protection and cryptography; DORA data integrity and availability; NIST Protect; CIS data protection; ICT standard T.5.*, T.6.*, O.1.1.h.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| DAT-01 | Minimization | Systems must collect, process, and retain only the data required for approved business purposes. | Data inventory, purpose mapping, retention rules. |
| DAT-02 | Need-to-know | Data must be used and disclosed only to users, systems, and processes that need it to perform their tasks. | Access review, API authorization rules, data-sharing approvals. |
| DAT-03 | Deletion | Data must be deleted when it is no longer required by business, legal, regulatory, or contractual needs. | Retention schedule, deletion job logs, disposal record. |
| DAT-04 | Sensitive data | Sensitive data should be masked, anonymized, pseudonymized, tokenized, or randomized whenever feasible. | Masking design, DLP policy, test data evidence. |
| DAT-05 | Leak prevention | Systems handling sensitive data must include data leakage prevention measures appropriate to the risk. | DLP configuration, egress controls, alert records. |
| DAT-06 | Storage choice | Storage solutions must protect data according to classification and retrieve it within acceptable time and format requirements. | Storage design, RTO/RPO alignment, restore test. |
| DAT-07 | Transit encryption | Data must be protected in transit over external and internal networks using approved cryptographic procedures. | TLS configuration, mTLS design, scan results. |
| DAT-08 | At-rest encryption | Personal data and sensitive business data must be encrypted at rest unless a justified exception exists. | Encryption settings, key policy, exception record. |
| DAT-09 | Crypto currency | Cryptographic algorithms, protocols, and configurations must be based on reliable current practices and kept up to date. | Crypto standard, configuration scan, algorithm review. |
| DAT-10 | Key lifecycle | Keys must be created, stored, rotated, replaced, revoked, and destroyed through controlled lifecycle processes. | KMS policy, rotation log, key ownership. |
| DAT-11 | Key separation | Encryption keys must be protected separately from encrypted data and access must be restricted. | KMS access review, vault policy, separation diagram. |
| DAT-12 | Certificates | Certificates and certificate-storing devices must be registered, monitored, and renewed before expiry. | Certificate inventory, renewal automation, expiry alert. |

### 7. Logging, monitoring, detection, and audit trails

**Primary alignment:** ISO 27001 logging and monitoring; DORA incident detection; NIST Detect; CIS audit log management; ICT standard T.7.*, O.5.2.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| LOG-01 | Generation | Information and ICT assets must generate logs sufficient for operations, security monitoring, investigations, and audit. | Logging standard, service logging configuration. |
| LOG-02 | Core fields | Logs should include user or service identity, event source, timestamp, event description, and source/destination where applicable. | Log schema, sample events, SIEM parser. |
| LOG-03 | Access | Successful and failed access attempts must be logged for relevant assets and sensitive flows. | Authentication logs, alert rules, dashboard. |
| LOG-04 | Privileges | Use of privileges by administrators, operators, automation, and emergency accounts must be logged. | PAM logs, admin activity reports. |
| LOG-05 | Identity changes | Creation, modification, deletion, and privilege changes for identities must be logged. | IAM audit logs, entitlement change reports. |
| LOG-06 | Configuration changes | Configuration, firewall, infrastructure, feature flag, and security-control changes must be logged. | Cloud audit logs, GitOps history, config snapshots. |
| LOG-07 | Data events | Modification of important data and access to personal or sensitive data must be logged where justified by risk and law. | Database audit logs, data access logs, privacy review. |
| LOG-08 | Network events | Network and ICT asset traffic activities should be logged where useful for detection and investigation. | Flow logs, WAF logs, IDS logs. |
| LOG-09 | Protection | Logs, logging devices, and log pipelines must be protected against unauthorized access, tampering, and destruction. | Immutable storage, RBAC, retention lock. |
| LOG-10 | Retention | Log retention must match regulatory, business, security, privacy, and investigation needs. | Retention policy, SIEM retention settings, deletion rules. |
| LOG-11 | Review | Log settings must be reviewed regularly to ensure enough data is retained for anomaly detection and investigation. | Logging review report, gap ticket, settings diff. |
| LOG-12 | Monitoring | Logs and events must be continuously monitored to detect suspicious activity, performance issues, and potential incidents. | SIEM rules, alert runbooks, monitoring dashboards. |

### 8. Incident management, evidence, communication, and reporting

**Primary alignment:** ISO 27001 incident management; DORA incident classification and reporting; NIST Respond; CIS incident response; ICT standard O.5.*.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| INC-01 | Process | Incidents affecting confidentiality, integrity, or availability must be detected, responded to, analysed, recorded, and closed through a documented process. | Incident process, tickets, post-incident report. |
| INC-02 | Roles | Incident roles and responsibilities must be defined before incidents occur. | Incident RACI, on-call rota, escalation matrix. |
| INC-03 | Mechanisms | Technical, organisational, and operational mechanisms must support detection, response, containment, recovery, and communication. | Incident tooling, runbooks, communication channels. |
| INC-04 | Contacts | Internal and external contacts relevant to ICT operations, threat detection, monitoring, vulnerability management, and third-party support must be maintained. | Contact list, vendor escalation details, authority contacts. |
| INC-05 | Evidence | Incident evidence must be retained for investigation and accountability, but not longer than necessary for the purpose and criticality. | Evidence storage, retention rule, chain-of-custody notes. |
| INC-06 | Classification | Incident severity must consider downtime, critical services affected, malicious activity, compromise, data loss, transaction impact, client impact, geography, reputation, and cost. | Severity matrix, incident impact assessment. |
| INC-07 | Third-party signals | Incidents or notifications from ICT service providers must be integrated into the incident process. | Vendor incident notices, linked internal incidents. |
| INC-08 | Communication | Incident communication plans must cover employees, management, customers, regulators, suppliers, and other external parties where necessary. | Communication plan, templates, approval workflow. |
| INC-09 | Cost and loss | Major ICT-related incidents should record direct and indirect costs and losses for reporting and learning. | Cost estimate, loss report, board or regulator pack. |
| INC-10 | Lessons learned | Knowledge from incidents, cyberattacks, exercises, and continuity activations must strengthen risk assessments and architecture. | Post-incident review, risk update, architecture backlog. |
| INC-11 | Forensics | Systems must be designed so forensic evidence can be preserved without destroying operational recovery options. | Forensic runbook, snapshot procedure, log preservation. |
| INC-12 | Exercises | Incident scenarios should be rehearsed through tabletop, technical, and cross-functional exercises. | Exercise report, action items, retest evidence. |

### 9. Backup, restore, continuity, disaster recovery, and resilience

**Primary alignment:** ISO 27001 business continuity; DORA digital operational resilience; NIST Recover; CIS data recovery; ICT standard O.7.*, T.5.4-T.5.7, T.9.4.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| RES-01 | Business impact | Continuity and disaster recovery plans must be based on business impact analysis, ICT risk analysis, threat scenarios, and lessons learned. | BIA, risk assessment, continuity plan. |
| RES-02 | Targets | Critical services must define RTO, RPO, availability objectives, capacity assumptions, and degradation modes. | Service-level objectives, RTO/RPO register. |
| RES-03 | Backups | Backups must include data, software, configurations, and information assets needed to rebuild or restore service. | Backup policy, backup inventory, backup job logs. |
| RES-04 | Separation | Backup solutions must be logically separated from source systems and protected from compromise or accidental deletion. | Backup architecture, access controls, immutability settings. |
| RES-05 | Restore testing | Restoration and recovery procedures must be documented and periodically tested. | Restore test report, recovery timing, defects. |
| RES-06 | Integrity | Recovered ICT assets and data must pass integrity checks before being trusted. | Checksum validation, reconciliation report, data quality checks. |
| RES-07 | Switchover | Critical services must define and test switchover from primary infrastructure to redundant capacity where applicable. | Failover test, DR drill, rollback notes. |
| RES-08 | Scenario coverage | Continuity plans should cover cyberattacks, provider failures, data centre or office failures, communication failures, key staff unavailability, natural disasters, pandemic, insider attack, political instability, and power outages. | Scenario catalogue, exercise schedule. |
| RES-09 | Security during disruption | Security controls must remain active during disruption; if not feasible, compensating controls must be pre-planned. | Disruption security plan, compensating control list. |
| RES-10 | Annual testing | Continuity procedures and plans must be tested at least annually and after significant changes. | Annual test evidence, major-change test record. |
| RES-11 | Graceful degradation | Systems should degrade safely and preserve critical functions when dependencies fail. | Resilience design, chaos test, degraded-mode runbook. |
| RES-12 | Containment | Architecture must allow incidents and failures to be contained without shutting down unrelated services. | Segmentation design, kill switch, blast-radius analysis. |

### 10. Network, infrastructure, segmentation, and platform hardening

**Primary alignment:** ISO 27001 network and infrastructure security; DORA infrastructure resilience; NIST Protect/Recover; CIS secure configuration and network monitoring; ICT standard O.1.1.g-i, T.3.*, T.9.*.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| NET-01 | Segmentation | Networks must be segmented based on criticality, asset classification, exposure, and trust boundaries. | Network diagram, segmentation policy, firewall rules. |
| NET-02 | Isolation | Network and infrastructure design must support prompt isolation or segmentation during suspected or confirmed cyberattacks. | Isolation runbook, quarantine controls, test record. |
| NET-03 | Internal exposure | Databases, queues, administrative interfaces, and internal APIs must not be directly exposed to the internet. | Exposure scan, firewall policy, private endpoint design. |
| NET-04 | Network services | Security mechanisms, service levels, and service requirements for network services must be identified, implemented, and monitored. | Network service catalogue, SLA/SLO, monitoring dashboard. |
| NET-05 | Data flows | All material network connections and data flows must be documented and kept current. | Data-flow map, network diagram, integration register. |
| NET-06 | Admin network | Sensitive platforms, infrastructure components, and administrative interfaces should be managed from a dedicated administrative network or equivalent control plane. | Privileged access path design, bastion logs. |
| NET-07 | Access control | Network access controls must prevent and detect unauthorized connections, devices, and endpoints failing security requirements. | NAC policy, device compliance reports. |
| NET-08 | Hardening | Infrastructure, platforms, network devices, containers, and operating systems must follow approved secure baselines. | Baseline policy, benchmark scan, hardening evidence. |
| NET-09 | Disable unused | Unnecessary services, ports, protocols, accounts, and features must be disabled. | Configuration scan, baseline diff, port scan. |
| NET-10 | Firewall review | Firewall rules and connection filters must be reviewed at least every six months or after major changes. | Firewall review report, removed-rule evidence. |
| NET-11 | Architecture review | Network architecture and security design must be reviewed annually and after major changes. | Review minutes, updated diagrams, risk actions. |
| NET-12 | Redundancy | Infrastructure supporting availability-critical services must have redundancy aligned to business availability requirements. | HA architecture, failover test, capacity evidence. |

### 11. Vulnerability, patch, dependency, and legacy-system management

**Primary alignment:** ISO 27001 vulnerability management; DORA vulnerability and patch processes; NIST Identify/Protect; CIS continuous vulnerability management; ICT standard O.1.1.j-k, T.10.*, O.8.11.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| VUL-01 | Intelligence | Information about technical vulnerabilities, ICT incidents, cyberattacks, and third-party library risks must be obtained from internal and external sources. | Threat feed, vendor advisories, SCA alerts. |
| VUL-02 | Scanning | Information and ICT assets must be subject to automated vulnerability scanning and assessment at least monthly. | Monthly scan reports, coverage dashboard. |
| VUL-03 | External exposure | Externally exposed assets must be scanned and assessed more frequently, at least weekly where required by risk. | External scan evidence, internet exposure inventory. |
| VUL-04 | Ranking | Vulnerabilities must be ranked by severity, exploitability, exposure, business impact, asset classification, and available threat intelligence. | Risk-based vulnerability score, triage notes. |
| VUL-05 | Deadlines | Remediation must follow deadlines aligned to risk ranking and trigger escalation if deadlines cannot be met. | SLA policy, overdue report, escalation ticket. |
| VUL-06 | Patches | Patches and updates for software, hardware, infrastructure, and third-party libraries must be identified and evaluated using automation where possible. | Patch report, dependency bot PRs, vendor notice. |
| VUL-07 | Testing | Patches and updates should be tested in non-production before deployment; direct production patching must be justified and approved. | Patch test evidence, emergency approval. |
| VUL-08 | Emergency patching | Urgent patching that cannot follow normal procedures must use a defined emergency patch process. | Emergency patch ticket, retrospective review. |
| VUL-09 | Open source | Open-source components must be monitored for vulnerabilities, malicious packages, license risk, abandonment, and transitive dependencies. | SCA dashboard, SBOM, dependency policy. |
| VUL-10 | SBOM | Critical systems should maintain a software bill of materials or equivalent dependency inventory. | SBOM artifact, build metadata, dependency snapshot. |
| VUL-11 | Legacy | Unsupported or legacy ICT assets must be risk-assessed at least annually. | Legacy risk assessment, compensating control plan. |
| VUL-12 | New connections | Legacy or unsupported systems must not receive new connections, APIs, integrations, or network exposure without a risk review. | Integration approval, risk acceptance, segmentation evidence. |

### 12. Third-party, outsourced development, vendor risk, and exit strategy

**Primary alignment:** ISO 27001 supplier relationships; DORA ICT third-party risk; NIST Supply Chain Risk Management; CIS service provider management; ICT standard O.6.*, T.1.12, T.12.11.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| TPR-01 | Due diligence | ICT service providers must undergo risk-based due diligence based on relationship type, criticality, data access, and service dependency. | Vendor risk assessment, due diligence questionnaire. |
| TPR-02 | Contractual controls | Contracts must include clear security, resilience, audit, incident, data, and continuity obligations relevant to the service. | Contract clauses, security addendum, DPA. |
| TPR-03 | Secure configuration | Vendor-recommended secure settings and organization-required settings must be implemented or exception-approved. | Configuration baseline, vendor hardening evidence. |
| TPR-04 | Incident reporting | ICT providers must be required to report major or relevant ICT incidents affecting the organization. | Contract clause, notification process, incident test. |
| TPR-05 | Continuity testing | Critical providers must support regular security and continuity testing relevant to the service they operate. | Provider test report, shared DR evidence. |
| TPR-06 | Threat sharing | Providers should share relevant cyber threat, vulnerability, and security event information. | Threat-sharing clause, advisory records. |
| TPR-07 | Monitoring | Provider compliance with security requirements and contractual obligations must be monitored and audited using a risk-based approach. | Vendor review, audit report, SLA dashboard. |
| TPR-08 | Exit strategy | Critical ICT providers must have documented, reviewed, and tested exit strategies. | Exit plan, portability plan, exit-test report. |
| TPR-09 | Outsourced engineering | Third-party engineering deliverables must follow the same secure SDLC, testing, review, and evidence requirements as internal work. | Supplier pipeline evidence, code review, acceptance checklist. |
| TPR-10 | Subcontractors | Critical subcontractors and fourth-party dependencies should be visible enough to assess concentration, jurisdiction, continuity, and security risk. | Subprocessor list, dependency map, risk assessment. |

### 13. Testing, independent assurance, remediation, and compliance review

**Primary alignment:** ISO 27001 performance evaluation and internal audit; DORA resilience testing; NIST Identify/Protect/Detect; CIS penetration testing and control validation; ICT standard O.8.*, O.1.1.d, O.1.1.c.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| TST-01 | Programme | A security testing programme must be established, maintained, and reviewed annually or after major changes. | Testing strategy, annual test plan, approval record. |
| TST-02 | Independence | Tests should be conducted by independent parties or internal testers with conflict-of-interest controls. | Tester independence statement, conflict review. |
| TST-03 | Critical assets | Critical business and regulated activity assets must receive appropriate security and resilience tests at least annually. | Critical asset test coverage report. |
| TST-04 | Vulnerability tests | Vulnerability assessments and scans must be part of the assurance programme. | VA reports, remediation tickets. |
| TST-05 | Source and OSS | Source code reviews and open-source analyses should be included where feasible and risk-justified. | Code review evidence, SCA report. |
| TST-06 | Network tests | Network security assessments should validate segmentation, exposure, firewall rules, and administrative paths. | Network assessment report, firewall evidence. |
| TST-07 | Scenario tests | Scenario-based, compatibility, performance, end-to-end, and resilience tests must be used for critical business flows. | Scenario test report, performance baseline. |
| TST-08 | Penetration testing | Penetration testing must be applied risk-based for externally exposed, sensitive, or critical systems. | Pen test report, retest evidence. |
| TST-09 | Anomaly detection | Anomaly detection mechanisms must be regularly tested to verify they identify suspicious events. | Detection test report, alert validation. |
| TST-10 | Issue tracking | Weaknesses, deficiencies, and gaps found by testing must be tracked until remediation or risk acceptance. | Findings register, remediation tickets, closure evidence. |
| TST-11 | Compliance review | Managers and asset owners must regularly review procedural and technical compliance within their responsibility area. | Control self-assessment, technical compliance report. |
| TST-12 | Independent review | The security framework, people, processes, and technologies must be independently reviewed or audited at planned intervals. | Internal audit report, external assessment, board-approved report. |

### 14. Operations, runbooks, capacity, scheduling, and time integrity

**Primary alignment:** ISO 27001 operations security; DORA operational resilience; NIST Protect/Detect/Recover; CIS operations safeguards; ICT standard O.2.*, T.3.5, T.8.1.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| OPS-01 | Runbooks | Operating procedures must be documented for ICT assets and available to people who need them. | Runbook repository, owner, review date. |
| OPS-02 | Installation | Secure installation, maintenance, configuration, and deinstallation procedures must be documented. | Installation guide, decommission checklist. |
| OPS-03 | Information handling | Manual and automated handling of information assets must be documented for processing, storage, transfer, and deletion. | Data handling procedure, job documentation. |
| OPS-04 | Backup procedure | Backup and restoration requirements must be documented at the asset and service level. | Backup runbook, restore runbook, test record. |
| OPS-05 | Scheduling | Scheduling requirements and interdependencies among ICT assets must be documented. | Job schedule, dependency map, calendar ownership. |
| OPS-06 | Audit trail procedure | Protocols for audit trails and system log information must be documented. | Logging procedure, audit trail specification. |
| OPS-07 | Safe testing | Audits and tests must be planned with owners and stakeholders to minimize business disruption. | Test plan, maintenance window, stakeholder approval. |
| OPS-08 | Error handling | Error handling procedures must include handling steps, support contacts, escalation paths, restart, rollback, and recovery. | Error runbook, escalation list, recovery drill. |
| OPS-09 | Capacity | Resource usage must be monitored and adjusted against current and expected capacity requirements. | Capacity dashboard, forecast, scaling policy. |
| OPS-10 | Clock synchronization | Systems must synchronize to trusted time sources to support operations, log correlation, and investigations. | NTP configuration, clock drift monitoring. |

### 15. Endpoint, physical, remote-work, and staff-supporting controls

**Primary alignment:** ISO 27001 people and physical controls; DORA operational continuity dependencies; NIST Protect; CIS endpoint safeguards; ICT standard S.1-S.4, P.1-P.5, T.11.*.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| EPS-01 | Endpoint baseline | Workstations, mobile phones, tablets, and other user endpoints must use secure configuration baselines. | MDM/EDR policy, compliance report. |
| EPS-02 | Remote management | Endpoint management must support remote security management of configuration, software, security tools, authentication, encryption, and wipe. | MDM capability evidence, remote wipe test. |
| EPS-03 | Software control | Only software authorized by the asset or platform owner may be installed on managed systems and endpoints. | Application control policy, install approval log. |
| EPS-04 | Privileged tools | Powerful utility programs and diagnostic tools must be restricted and monitored. | Admin tool inventory, usage logs, approval record. |
| EPS-05 | Remote work | Secure remote-work measures must protect company resources, data, devices, networks, and credentials. | Remote work guideline, VPN/ZTNA policy, device compliance. |
| EPS-06 | Awareness | Employees and relevant third-party staff must receive periodic role-relevant security awareness and training. | Training records, phishing simulation, acknowledgement. |
| EPS-07 | Reporting | Employees and contractors must know how to report security events, threats, and vulnerabilities. | Reporting channel, awareness material, submitted reports. |
| EPS-08 | Physical | Data centres, offices, secure areas, and areas containing information or ICT assets must have appropriate physical security controls. | Access logs, physical security design, visitor procedure. |
| EPS-09 | Clear desk/screen | Rules must protect paper, screens, whiteboards, removable media, and devices that display or store company data. | Clear desk policy, inspection record, training. |
| EPS-10 | Storage media | Storage media must be managed through acquisition, use, transport, reuse, and disposal according to classification and handling rules. | Media register, disposal certificate, transport record. |

### 16. AI security, AI governance, AI boundaries, and human oversight

**Primary alignment:** AI-specific additions from the uploaded ICT standard T.12.1-T.12.12, plus ISO/NIST/CIS principles for access, data protection, testing, monitoring, and third-party risk.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| AI-01 | Inventory | All AI systems, models, agents, prompts, tools, vector stores, datasets, and provider integrations must be registered with an accountable owner. | AI asset inventory, owner field, data-flow map. |
| AI-02 | Intended use | AI systems must document intended use cases, known limitations, bias tendencies, prohibited uses, and operating assumptions. | AI system card, model card, usage policy. |
| AI-03 | Disclosure | End users must be clearly informed when they are interacting with an AI system where relevant. | UI disclosure, product copy, audit screenshot. |
| AI-04 | Boundaries | AI systems must define and enforce operational boundaries and flag or reject requests outside intended use or training distribution. | Guardrail design, refusal tests, boundary policy. |
| AI-05 | Input/output validation | All input and output crossing the AI boundary must be validated and sanitized to reduce prompt injection, data exfiltration, and unsafe action risk. | Prompt injection tests, sanitizer rules, red-team report. |
| AI-06 | Least privilege | AI agents and tools must execute with the minimum permissions needed and must never inherit broad user, admin, or system privileges by default. | Tool permission matrix, scoped tokens, action logs. |
| AI-07 | Human handover | AI systems involved in critical decision-making must fail safe or hand over to a trained human when uncertainty, abnormal values, or failure is detected. | Fallback design, escalation flow, uncertainty threshold. |
| AI-08 | Human validation | AI outputs that significantly affect individuals must require human validation before action. | Human-in-the-loop workflow, approval log. |
| AI-09 | Performance drift | AI systems must monitor performance degradation, drift, and quality changes against established baselines. | Baseline metrics, drift dashboard, alert rules. |
| AI-10 | Adversarial testing | Business-critical AI changes must undergo adversarial testing scaled to risk and significance before deployment. | AI red-team report, adversarial test cases, release gate. |
| AI-11 | PII handling | PII must be anonymized or removed from training datasets and inference payloads unless there is a specific business justification and legal basis. | PII scan, data minimization review, legal basis record. |
| AI-12 | Provider restrictions | Business data sent to third-party model providers must not be used for public base-model training or secondary use unless explicitly authorized. | Provider contract, data-use settings, privacy review. |

### 17. Metrics, control effectiveness, evidence, and audit reporting

**Primary alignment:** ISO 27001 monitoring, measurement, analysis, internal audit, and management review; DORA reporting and digital resilience oversight; NIST Govern; CIS implementation governance; ICT standard O.8.8-O.8.10, sections 7-10.

| ID | Lens | Principle | Evidence examples |
|---|---|---|---|
| MET-01 | Evidence | Controls must produce evidence automatically where possible instead of relying only on manual attestations. | Evidence repository, pipeline artifacts, automated reports. |
| MET-02 | KPI/KRI | Security and resilience must be measured with indicators such as patch SLA, scan coverage, access review completion, backup success, restore time, incident MTTA/MTTR, and test pass rate. | Metrics dashboard, monthly report. |
| MET-03 | Effectiveness | Control effectiveness, ICT risks, incidents, cyberattacks, and resilience strategy must be assessed regularly. | Control effectiveness report, risk trend analysis. |
| MET-04 | Reporting | Senior ICT/security staff must report material findings, risks, incidents, and recommendations to management or the board at defined cadence. | Board report, management review minutes. |
| MET-05 | Remediation | Audit, testing, incident, and risk findings must have owners, due dates, status, and closure evidence. | Findings tracker, closure report, retest evidence. |
| MET-06 | Communication | Relevant security requirements must be communicated to employees, contractors, suppliers, and partners involved with company or third-party information. | Communication plan, acknowledgements, supplier notices. |
| MET-07 | Version history | Security standards, principle catalogues, and implementation rules must keep version history and approval evidence. | Version log, approver, change summary. |
| MET-08 | Annual review | The catalogue and underlying standards must be reviewed and decided at least annually or after major regulatory, business, architecture, or threat changes. | Annual review record, updated catalogue, approval. |

---
## 8. Evidence model
A principle is useful only when teams can show evidence that it is implemented and working. Use the following evidence types.

| Evidence type | Examples | Good practice |
|---|---|---|
| Design evidence | ADRs, diagrams, threat models, data-flow maps | Store close to source repository or architecture repository |
| Implementation evidence | Pull requests, code review, test results, SAST/DAST/SCA scans | Generate automatically in CI/CD |
| Configuration evidence | IaC, policy-as-code, cloud config snapshots, baseline scans | Prefer version-controlled and machine-readable evidence |
| Operational evidence | Runbooks, dashboards, on-call records, deployment logs, backup jobs | Link evidence to service catalogue entries |
| Assurance evidence | Pen tests, audits, independent reviews, control self-assessments | Track findings to closure |
| Incident evidence | Incident tickets, timelines, impact analysis, cost/loss reports, post-incident reviews | Preserve chain of custody for high-impact events |
| Review evidence | Access reviews, firewall reviews, inventory reviews, policy reviews | Use planned cadence and version history |

Recommended evidence repository structure:

```text
/security-evidence/
  /assets/
  /architecture-decisions/
  /threat-models/
  /access-reviews/
  /change-reviews/
  /vulnerability-management/
  /backup-restore-tests/
  /incident-reports/
  /third-party-risk/
  /ai-governance/
  /audit-and-compliance/
```

---
## 9. Definition of Done extension
For systems with medium or high CIA classification, a story, epic, or release should not be considered done until the relevant items below are satisfied.

- Asset inventory updated.
- Data classification and data-flow documentation updated.
- Threat model reviewed for material changes.
- Security acceptance criteria passed.
- Static, dependency, and relevant dynamic security tests completed.
- Secrets, certificates, and keys handled through approved stores and lifecycle rules.
- Access model and least-privilege permissions reviewed.
- Logs and alerts added or updated.
- Rollback, recovery, and operational runbooks updated.
- Backup/restore impact assessed where data or configuration changed.
- Third-party, AI, or data-use risks reviewed where applicable.
- Evidence stored or linked from the ticket/release record.
---
## 10. Implementation roadmap

### First 30 days: establish control foundations
- Create asset inventory schema and owner model.
- Define CIA classification rules.
- Define secure reference architecture and minimum release gates.
- Establish evidence repository and naming convention.
- Start vulnerability scanning and dependency scanning coverage.
- Define incident severity model and core runbooks.

### Days 31-90: make controls operational
- Integrate security checks into CI/CD.
- Formalize change, emergency change, and release traceability.
- Implement access review process and privileged access logging.
- Centralize logs and define alert ownership.
- Run first restore test and incident tabletop exercise.
- Build third-party risk register and critical provider list.

### Days 91-180: build resilience and assurance
- Run independent testing for critical systems.
- Test continuity scenarios and failover paths.
- Review firewall rules, network diagrams, and data-flow maps.
- Establish AI inventory, AI intended-use documentation, and AI guardrail tests.
- Start management reporting for control effectiveness and remediation status.

### Ongoing
- Review the catalogue annually and after major changes.
- Track all exceptions and compensating controls.
- Convert incidents, audit findings, and test failures into architecture improvements.
---
## 11. Quick cross-framework view

| Catalogue domain | ISO/IEC 27001 intent | DORA intent | NIST CSF v2 intent | CIS Controls v8 intent |
|---|---|---|---|---|
| Governance | ISMS, policies, roles, risk treatment | ICT risk governance and accountability | Govern | Governance and management safeguards |
| Asset inventory | Asset ownership and classification | ICT asset and dependency awareness | Identify | Enterprise and software asset inventory |
| Secure SDLC | Secure development and change | ICT acquisition and secure change | Protect | Secure application software |
| Change/configuration | Controlled change and configuration | Operational stability and change risk | Govern/Protect | Secure configuration management |
| IAM | Access control and privileged access | Controlled ICT access | Protect | Account and access control |
| Data/crypto | Information protection and cryptography | Data confidentiality, integrity, availability | Protect | Data protection |
| Logging/monitoring | Event logging and monitoring | Detection of ICT incidents | Detect | Audit log management |
| Incident response | Incident management and learning | ICT incident classification and reporting | Respond | Incident response management |
| Resilience/recovery | Continuity and recovery | Digital operational resilience | Recover | Data recovery |
| Third-party | Supplier relationship controls | ICT third-party risk and exit strategy | Supply chain risk | Service provider management |
| Testing/assurance | Internal audit and review | Resilience testing | Govern/Identify/Protect | Control validation and penetration testing |
| AI governance | Extends data, access, testing, and monitoring controls | ICT and operational risk for AI-enabled services | Govern/Protect/Detect | Secure software, access, and data safeguards |
---
## 12. Final note
The goal is not to create paperwork. The goal is to make architecture decisions produce secure, resilient, testable, reviewable, and auditable systems by default.

The strongest operating model is: **classify everything, own everything, restrict everything, log what matters, test recovery, track remediation, and keep evidence automatically.**
