# Compliance, privacy and data governance

**Scope:** NexusClaim processes insurance claim data (identity, contact, policy, loss, health documents on health lines, bank details) for policyholders in India, the EU/UK and the US. This document maps obligations to controls, states residency and retention, and lists what is still open. It is an engineering control map, not legal advice: Legal sign-off is an explicit go-live gate.

---

## 1. Regulatory mapping

| Regime | Key obligation | Control in NexusClaim | Where |
| --- | --- | --- | --- |
| **GDPR (EU/UK)** | Lawful basis + records of processing | Purpose-bound consent register + contract/legal-obligation basis per purpose | `consents`, portal toggles, `/consents` |
| | Data minimisation & purpose limitation | Role-based field masking; clients never see fraud scores or internal notes | `maskFor()` serializers |
| | Art. 15–20 rights | DSR export (CSV) with identity check, audit-logged | `/customers/export` |
| | Art. 17 erasure | Erasure outside statutory claim retention; evidence retained with legal basis | retention matrix §7 |
| | Art. 30 records | This document + schema catalogue | `docs/` |
| | Art. 32 security | TLS, AES-256-GCM field encryption, RBAC + RLS, audit chain | §6 |
| | Art. 33 breach (72 h) | Breach runbook, on-call, notification templates | §9 |
| | Art. 22 automated decisions | No solely automated decision that produces legal effect; AI advises only | agent contract, `beacon.js` |
| | Art. 44 transfers | Region pinning; SCC/IDTA only if a sub-processor leaves the region | §5 |
| **CCPA / CPRA (US-CA)** | Notice at collection | Portal consent + privacy notice in the FNOL wizard | portal |
| | Right to know / delete / correct / opt-out of sale | DSR export, deletion workflow; **no sale or sharing** of personal data | `/customers`, §8 |
| | Sensitive PI limits | Bank details encrypted, masked, access-logged | payee module |
| | Service-provider contracts | Sub-processor DPAs before real data | §10 |
| **India DPDP Act 2023** | Notice + consent, purpose limitation | Consent per purpose, withdrawal as easy as grant | portal, `/auth/me/consents` |
| | Data principal rights | Access, correction, erasure, grievance officer | §8 |
| | Data Protection Board breach reporting | Incident runbook with 72-hour internal SLA | §9 |
| | Significant Data Fiduciary duties (if designated) | DPIA, audit, residency — partially ready | §11 |
| **HIPAA (US health, only if applicable)** | BAA, minimum necessary, audit controls, encryption | Health documents classified sensitive; encryption + audit exist; **BAA and full HIPAA programme do not** | §12 |
| **PCI DSS** | Card data | Out of scope: no card data is stored or processed; payments go through a portal adapter | — |
| **Insurance conduct** | Claims-handling timelines, denial letters, Ombudsman notice | SLA clocks, denial-letter agent, approval gate | workflow |

---

## 2. Roles and lawful basis

| Processing | Data | Basis (India DPDP / GDPR) | Retention |
| --- | --- | --- | --- |
| Assess and settle a claim | identity, policy, loss, documents, bank details | contract / legitimate interest (GDPR), consent + contract (DPDP) | 7 years after closure |
| Fraud prevention and detection | claim features, device/document metadata, payee hashes | legal obligation / legitimate interest; **not consent-dependent** | 7 years |
| Regulatory and audit records | action log, approvals | legal obligation | 7 years |
| Service notifications | contact details | contract | life of claim + 30 days |
| Product marketing | contact details | consent (withdrawable) | until withdrawal + 30 days |
| AI assistance | document text, claim facts | contract; documents treated as untrusted input, text not logged | runs 24 months, derivatives 90 days |

NexusClaim is a **data processor** for insurer clients and a **controller** for its own staff accounts and product telemetry. Where deployed directly by an insurer, the insurer is controller.

---

## 3. Data inventory and classification

| Class | Examples | Handling |
| --- | --- | --- |
| **Restricted** | bank account, government ID images, health reports | AES-256-GCM field encryption, masked in UI, access-audited, never in logs, never in AI prompts beyond the minimum |
| **Confidential** | claim narrative, documents, payee name, fraud score | role-scoped, encrypted at rest (disk + field), no external sharing |
| **Internal** | tasks, notes, SLA clocks, audit | staff roles only |
| **Public** | product names, published SLA targets | unrestricted |

Fraud scores and reason codes are visible only to Claims Managers and Compliance (band only to Ops and Adjusters). Clients never receive them.

---

## 4. Privacy by design (implemented)

1. **Purpose limitation** — each consent row names a purpose and a lawful basis; the portal toggles each independently; marketing withdrawal never affects a claim.
2. **Minimisation** — serializers remove fields per role (`maskFor`), Data Engineer sees headers only, clients see masked bank details.
3. **Default privacy** — no marketing opt-in by default; no third-party analytics in the app shell; no ad tech.
4. **Encryption** — TLS 1.2+ (HSTS in production), disk encryption at the provider, field-level AES-256-GCM for bank details and contacts (`FIELD_ENCRYPTION_KEY`), HMAC-SHA-256 for duplicate matching so plaintext account numbers never need to be compared.
5. **Pseudonymisation in analytics** — reports aggregate by segment/stage, not person.
6. **Data-subject rights built in** — export and deletion are product features, not manual scripts.
7. **Auditability** — hash-chained log with actor, role, entity, diff, request id and IP; `/audit-logs/verify` recomputes the chain.
8. **AI transparency** — every run stores agent version, confidence, rationale and the human decision; prompts treat documents as untrusted data; no agent can approve, deny, pay, verify a payee or hold a claim.

---

## 5. Data residency and international transfers

| Region | Deployment | Stores |
| --- | --- | --- |
| India (DPDP) | `sin1` functions + Neon Mumbai/Singapore + R2 APAC | all personal data for Indian policyholders |
| EU (GDPR) | `fra1` + Neon EU + R2 EU | EU policyholder data |
| US (CCPA) | `iad1` + Neon US + R2 US | US policyholder data |

Rules: a tenant is pinned to one region; documents and database backups stay in that region; no cross-region replication without a documented transfer mechanism (SCCs/IDTA) and a DPIA update; support staff access is logged and time-bound. Multi-region is a deployment pattern, not an active-active runtime, until the RTO requires it.

---

## 6. Security controls mapped to obligations

| Control | Implementation | Evidence |
| --- | --- | --- |
| Access control | RBAC + claim scope + monetary authority + conflict of interest; RLS as second layer | permission matrix, `/admin/permissions` |
| Separation of duties | preparer ≠ approver, issuer ≠ approver, bank changer ≠ verifier, uploader ≠ reviewer, no self-claim action | API checks + DB triggers (phase 0) |
| Authentication | SSO + MFA in production; rate-limited sign-in; session expiry; device-bound OTP for clients | login route, IdP config |
| Encryption in transit | TLS 1.2+, `sslmode=require`, HSTS | platform config |
| Encryption at rest | provider disk encryption + AES-256-GCM fields | `server/src/auth.js` helpers |
| Logging | structured, no PII/prompt/content, request ids | `env`, error middleware |
| Backups | PITR, monthly restore drill | runbook |
| Vulnerability mgmt | Dependabot, `npm audit`, SBOM, pen test before real data | CI |
| Vendor management | DPAs, sub-processor list, annual review | §10 |

---

## 7. Retention and deletion schedule

| Data | Retention | Deletion method |
| --- | --- | --- |
| Claim file + documents | 7 years after closure (IN), 6 years (EU where required), per client contract | hard delete after legal hold check; object storage lifecycle rule |
| Audit log | 7 years, monthly partitions | partition drop + WORM replica |
| AI runs | 24 months | partition drop |
| OCR text / forensics derivatives | 90 days | scheduled purge |
| Marketing contact data | withdrawal + 30 days | delete or anonymise |
| Session/refresh tokens | 8 h / 30 days | expiry + revocation |
| Application logs | 30 days | provider retention |
| Backups | PITR window (7–35 days) | provider expiry |

Legal hold overrides deletion and is itself audited. Erasure requests are honoured for everything outside a statutory obligation, with the refusal reason recorded and communicated.

---

## 8. Data-subject rights runbook

| Right | SLA | How |
| --- | --- | --- |
| Access / copy | 30 days (GDPR), 45 days (CCPA) | Compliance runs DSR export; identity verified out-of-band; export logged |
| Correction | 30 days | Compliance edits the record; claim evidence corrections require a note |
| Erasure | 30 days | delete or anonymise outside retention; document refusal where law requires retention |
| Portability | 30 days | machine-readable CSV/JSON export |
| Restriction / objection | immediate for marketing; reviewed for claims | consent toggle + compliance review |
| Automated decision explanation | 30 days | `ai_runs` rationale + human decision record |
| Grievance | acknowledged 72 h, resolved 30 days | named grievance officer (India), DPO contact (EU) |

Every DSR action writes an audit entry. There is no charge for the first request per person per year.

---

## 9. Breach response (72-hour)

1. **Detect** (alert: audit-chain failure, anomalous export, secret leak, mass download) → on-call acknowledges in 15 min.
2. **Contain** — revoke sessions/keys, disable the affected integration, snapshot evidence, preserve logs.
3. **Assess** — data categories, number of principals, likelihood of harm; classify severity.
4. **Notify** — regulator within 72 h where required (GDPR/DPDP); affected principals without undue delay if high risk; insurer clients per contract; CCPA notice if >500 CA residents.
5. **Remediate** — fix, rotate credentials, add a detection rule, update the DPIA.
6. **Review** — blameless post-mortem within 5 working days; board summary if severity high.

Contact list and templates live in the on-call runbook, not in this repository.

---

## 10. Sub-processors

| Sub-processor | Purpose | Region | DPA | Notes |
| --- | --- | --- | --- | --- |
| Vercel / Cloudflare | hosting, CDN, WAF | chosen region | required | no training on data |
| Neon | PostgreSQL | chosen region | required | PITR, encryption at rest |
| Cloudflare R2 | document storage | chosen region | required | lifecycle rules, write-once keys |
| Resend | transactional email | EU/US | required | no marketing without consent |
| Upstash | rate limiting/cache | chosen region | required | no PII in keys |
| IdP (Entra/Auth0/CF Access) | authentication | region | required | MFA |
| Sentry | error monitoring | EU/US | required | PII scrubbing enabled, no request bodies |
| Optional LLM/OCR provider | document extraction | region | required + explicit opt-in | off by default (Beacon is local) |

Adding a sub-processor requires a DPIA update, 30-day client notice where contracted, and a security review.

---

## 11. DPIA summary and open items

**High-risk processing identified:** fraud scoring (profiling), health documents, bank details, AI-assisted document review, cross-border staff access.

**Mitigations in place:** human decision on every AI output, no automated denial, restricted visibility of scores, field encryption, purpose-bound consent, audit chain, retention limits, separation of duties.

**Open before real data:**
1. Legal confirmation of regulatory scope, retention periods, denial-letter and Ombudsman language.
2. Signed DPAs and a published sub-processor list.
3. SSO + MFA for privileged roles; remove the reference build's session-storage bearer token.
4. RLS and trigger enforcement in PostgreSQL (currently API-level in the reference build).
5. DPIA sign-off for health-line processing; HIPAA BAA decision if US health data is in scope.
6. Penetration test and remediation.
7. Grievance officer / DPO appointment and published contact.
8. Record-of-processing register populated per deployment.

---

## 12. HIPAA readiness (only if US health data is in scope)

| Requirement | Status |
| --- | --- |
| Signed BAA with hosting, DB, storage, email, observability | **Not started** |
| Minimum-necessary access | Partially (role masking) |
| Audit controls | Yes (hash-chained) |
| Encryption at rest and in transit | Yes |
| Access termination procedure | Partial (disable account, session revocation) |
| Contingency plan / DR | Documented, untested at scale |
| Workforce training | Not started |

Until a BAA and training exist, US health claims must not be loaded into a US production tenant.
