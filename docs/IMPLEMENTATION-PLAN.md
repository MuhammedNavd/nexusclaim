# Implementation plan — from reference build to production

**Baseline:** this repository (working SPA + API + seeded data, 14/14 smoke checks).
**Target:** a production tenant that can take real claims, with PostgreSQL, real auth, stored documents and a live payment adapter.
**Shape:** 5 phases, 14 weeks with a team of 5–6. Every phase ends with an explicit exit criterion; nothing advances on "demo looked fine".

---

## 1. Team and ownership

| Role | Responsibility | Phases |
| --- | --- | --- |
| Forward Deployed Engineer (lead) | architecture, API, workflow, integration, pilot support | 0–4 |
| Frontend engineer | SPA, portal, mobile behaviour, accessibility | 1–3 |
| Backend engineer | Postgres, RLS/triggers, documents, payments | 0–2 |
| Data/AI engineer | Beacon tuning, OCR/forensics, anomaly/rings, evals | 2–4 |
| Compliance & security lead | DPIA, DPAs, SSO/MFA, pen test, DSR runbook | 0–4 |
| Product owner / claims SME | UAT, wording, authority limits, go-live sign-off | 1–4 |
| SRE / platform (part-time) | CI/CD, observability, DR drills | 1–4 |

RACI: engineering is **R** for technical deliverables; Compliance is **A** for anything touching personal data; the claims SME is **C** for workflow wording and **A** for UAT exit.

---

## 2. Phase 0 — Foundation hardening (2 weeks)

| Workstream | Deliverable | Exit criterion |
| --- | --- | --- |
| Database | Neon schema for the 50 tables, versioned migrations, RLS policies, workflow/ledger/separation-of-duty triggers | Integration tests run against real Postgres; inserting a bad transition fails at the DB |
| Repository layer | Replace the in-memory store with a query layer behind the same service API; seed script | API contract unchanged, all smoke checks green against Postgres |
| Auth | httpOnly session cookies, refresh rotation, MFA-required flag for privileged roles; IdP dev tenant | Cookie-only sign-in works; a stolen bearer token is no longer a valid path |
| Secrets/CI | GitHub Environments, split DB roles, pipeline with migration dry-run | Production deploy blocked without two approvals |
| Observability | Sentry + structured logs with request ids; 7 alerts | Alerts fire in a staged failure |
| Audit | Wire audit writes into every mutation; verify endpoint over the real table | Chain verifies after 10k synthetic writes |

**Do not start real data here.** Test data only.

---

## 3. Phase 1 — Documents and communication (3 weeks)

- Object storage with pre-signed uploads, content sniffing, SHA-256 dedupe, malware scan hook, versioning, write-once.
- Real OCR pipeline (Beacon template OCR + optional managed OCR behind a flag), forensics checks, relevance classifier.
- Artifact requests + reminder drafts + approval-to-send, email adapter with Resend sandbox and templates.
- Notification preferences and in-app parity.
- **Exit:** a policyholder uploads from a phone, receives a request, uploads again, and a reviewer accepts/ rejects with forensics evidence attached. Attachment content never appears in logs.

---

## 4. Phase 2 — Money, AI hardening, integrations (3 weeks)

- Payment adapter behind the existing interface (sandbox first), webhook signature verification, idempotent attempts, failure/retry, reconciliation export.
- Payee verification UX with name-match score and block resolution.
- Beacon tuning on anonymised real documents: OCR accuracy, false-positive rate on relevance, fraud-ring precision; evaluation set with thresholds (OCR ≥ 90% field accuracy, forensic false positives ≤ 5%).
- Anomaly model refresh job + fraud-ring review queue.
- Integration adapters (policy admin read-only first), cross-reference matching, precedence rules, sync-run telemetry.
- **Exit:** end-to-end claim from FNOL to paid and closed in staging with a simulated portal, no manual DB edits; Auto-Pilot handles a clean claim and escalates a suspicious one with evidence.

---

## 5. Phase 3 — Assurance and pilot (3 weeks)

- Load test at 5× projected peak; publish p95 results; fix the top three bottlenecks.
- Accessibility audit (WCAG 2.2 AA) and remediation; keyboard-only run through every role.
- Penetration test and remediation; threat model review.
- UAT with the claims SME using scripted scenarios per role (see README manual), including separation-of-duties attempts that must fail.
- DPIA sign-off, DPAs, sub-processor list, retention jobs running, DSR drill.
- **Exit:** UAT signed, no open critical/high findings, DSR completed within SLA in a drill.

---

## 6. Phase 4 — Go-live and operate (3 weeks, overlapping)

- Production tenant in the correct region, migration cut-over window, rollback rehearsed.
- Runbooks: DB down, adapter down, audit chain broken, secret leak, mass upload, wrong Auto-Pilot action (reversal), breach.
- Hypercare: daily triage for 2 weeks, weekly KPI review, error-budget policy active.
- Roadmap handover: PWA/offline capture, managed OCR at scale, multi-region, per-tenant sharding.

**Exit:** two consecutive weeks inside SLO, zero Sev-1, KPI dashboard reviewed with the business.

---

## 7. Testing strategy

| Layer | What | Gate |
| --- | --- | --- |
| Unit | workflow guards, permissions, Beacon decisions, money arithmetic | every PR |
| Integration | real Postgres per suite: auth, claims, documents, approvals, payments, RLS, audit | every PR |
| Contract | OpenAPI vs implementation | every PR |
| E2E | 3 scripted journeys (clean STP, fraud escalation, separation-of-duties denial) | pre-release |
| Non-functional | load (5× peak), accessibility, pen test | phase 3 |
| UAT | role-based scripts, signed off by claims SME | phase 3 |

The reference build ships `scripts/smoke.mjs` (auth, RBAC, state machine, audit chain) as the fast contract check.

---

## 8. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Regulatory scope confirmed late | High | Rework of notices/retention | Legal engaged in phase 0; configuration-driven policy text |
| Beacon OCR limited to trained typefaces | High | Manual review load | unreadable files escalate, never auto-accept; managed OCR flag ready |
| Auto-Pilot wrong routine action | Medium | Trust damage | capped STP value, no approve/pay/deny, full audit, reversal runbook, switch |
| Fraud-ring false positives | Medium | Blocked clean claims | corroborating-signal requirement, Compliance review, dismissable rings |
| Free-tier limits during pilot | Medium | Outage | budget alerts, documented upgrade path, object storage offload |
| Separation-of-duties bypass | Low | Regulatory breach | three layers (API, RLS, triggers) + explicit negative tests |
| Single-region failure | Low | Downtime | PITR + 2 h RTO, quarterly restore drill, multi-region in phase 4+ |
| Key-person dependency | Medium | Delay | runbooks, pair on modules, ADRs |

---

## 9. Go-live checklist

- [ ] All phase exit criteria met and evidenced.
- [ ] No critical/high pen-test findings open.
- [ ] RLS + triggers verified with negative tests in production configuration.
- [ ] SSO/MFA enforced for all staff; break-glass account sealed and monitored.
- [ ] Backups restored successfully into a branch within the last 30 days.
- [ ] Audit chain verified; retention jobs running; DSR drill passed.
- [ ] Secrets injected, no `.env` in the image, rotation calendar set.
- [ ] Alerts and on-call rotation live; runbooks linked in the incident tool.
- [ ] Authority limits, SLA hours, required artifacts and Auto-Pilot switches reviewed with the business.
- [ ] Rollback rehearsed on staging with the same artefact.
- [ ] Support model agreed: hours, channels, severity matrix, escalation.

---

## 10. Open decisions to close before phase 0

1. Production region and tenancy model (single insurer vs multi-tenant).
2. Hosting: Vercel + Neon, or container + managed Postgres (affects cost and CPU ceiling).
3. AI provider per environment and whether managed OCR/LLM is permitted at all.
4. Auto-Pilot default state, STP ceiling and enabled stages per segment.
5. Payment adapter choice and who owns the merchant relationship.
6. Retention periods and denial-letter/Ombudsman wording (Legal).
7. HIPAA scope: are US health claims in scope at launch?
