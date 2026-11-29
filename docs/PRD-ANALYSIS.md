# PRD analysis — NexusClaim / Enterprise Claims Operations Hub

**Input:** `NexusClaims — PRD v1.0.docx` (29 Nov 2026, as-built review). **Output:** requirement inventory, non-functional targets, ambiguities and the assumptions this delivery makes.

---

## 1. What the product is

A claims operations hub for an insurer: one workspace where claims staff see status, missing artifacts, task ownership, reverse-review checkpoints and payment state, and where policyholders file and track claims. The value is replacing re-keying across legacy systems and email chasing with a single owned, audited workflow.

**Note on the brief.** The brief calls NexusClaim "a daily companion application that helps users build and digitally transform their work". The attached PRD defines a concrete insurance claims hub. This delivery treats the PRD as the product of record and the brief's framing as the operating thesis: staff open the hub daily; the transformation is measured in cycle time, missing-artifact turnaround, reserve latency and AI-assisted throughput.

**Users:** 8 staff roles + policyholders.
**Core object:** a claim with 9 stages, 18 statuses, 67 transitions, reserves, approvals, payments, recoveries.

---

## 2. Functional requirements

### 2.1 Lifecycle and workflow

| ID | Requirement | Priority | Status in this build |
| --- | --- | --- | --- |
| FR-01 | FNOL via a guided wizard with draft save, eligibility check, duplicate warning and idempotent submission | Must | Wizard (3 steps) + duplicate flag + `Idempotency-Key`; draft persistence is phase 2 |
| FR-02 | Nine stages, 18 statuses, one state machine enforced in API and DB | Must | API state machine with guards/reasons; DB trigger is phase 0 |
| FR-03 | Illegal transitions rejected with a reason the UI can explain | Must | `422 WORKFLOW_REJECTED`, reasons surfaced on each next step |
| FR-04 | Hold/resume, compliance hold, withdrawal, reopen with reason | Must | hold/resume, compliance hold, reopen; withdrawal not built |
| FR-05 | Every transition creates tasks with owner (person or role queue), due date, blocking flag | Must | task on creation + completion on transition; full per-stage template set is phase 2 |
| FR-06 | SLA clocks per status and segment, escalation notifications | Must | SLA computed per segment, breach surfaced, escalation sweep is phase 2 |
| FR-07 | Reverse-review checkpoints (reserve, evaluation, closure, compliance) immutable once decided | Must | approval immutability enforced in store; DB trigger phase 0 |

### 2.2 Intake, documents and coverage

| ID | Requirement | Priority | Status |
| --- | --- | --- | --- |
| FR-08 | Policy eligibility snapshot (status, period, cover, limits, deductibles) with SHA-256 | Must | eligibility checks + clauses; hash snapshot phase 0 |
| FR-09 | Coverage verification with hard checks that can never be overridden by AI | Must | `coverage-checker`; `COVERED` blocked when a hard check fails |
| FR-10 | Required artifacts per segment/claim type with request, reminder and waiver | Must | artifact checklist, waiver (MGR), review accept/reject |
| FR-11 | Upload PDF/JPEG/PNG/WebP, content sniffed, 10 MB cap, versioned, write-once | Must | metadata + review flow; real upload/scan is phase 1 |
| FR-12 | OCR extraction with per-field confidence; forensics (duplicate file, edit metadata, date mismatch) | Should | deterministic agent output and forensics risk on seeded documents; real vision pipeline is phase 2 |
| FR-13 | Document relevance ("unnecessary / non-claim document") with one-click reject | Should | relevance flag + auto-reject in Auto-Pilot |
| FR-14 | Customer reminder drafts prepared but sent only after human approval | Should | phase 2 |

### 2.3 Investigation and money

| ID | Requirement | Priority | Status |
| --- | --- | --- | --- |
| FR-15 | Versioned evaluation with findings, checklist, pay/deny decision | Must | evaluation submit + versioning |
| FR-16 | Reserve ledger per coverage line, append-only, authority-routed | Must | ledger + authority limits + approve/modify/return |
| FR-17 | Settlement approval chain routed by amount; preparer ≠ approver | Must | approval + authority + separation of duties |
| FR-18 | Payee collection at intake, verification by a second person, block until verified | Must | payee card, verify, payment blocked when unverified |
| FR-19 | Payment issuance through an adapter, idempotent, approver ≠ issuer, failure + retry | Must | simulated adapter `SIM-…`, failure state, retry, separation of duties |
| FR-20 | Reconciliation view and client-visible payment state | Must | reconcile action, portal payments |
| FR-21 | Closure request/decision, reserve release, reopen, subrogation & salvage recovery | Must | close (releases reserve), recovery record via agent |

### 2.4 Work management, intelligence, governance

| ID | Requirement | Priority | Status |
| --- | --- | --- | --- |
| FR-22 | Unified claim workspace with role-aware tabs, timeline, next steps, blocking guards | Must | 6 tabs, stage rail, guard-aware next steps |
| FR-23 | Queues scoped by role/stage | Must | 7 queues |
| FR-24 | Agent contract: versioned prompt, JSON schema, confidence, human decision stored | Must | 8 agents, contract enforced in `beacon.js` |
| FR-25 | Auto-Pilot STP for routine intake/document/routing work with hard guardrails | Should | sweep with STP ceiling, escalation on fraud signals, never approves/denies/pays |
| FR-26 | Auto-Pilot metrics (automated, escalated, STP rate, minutes saved) | Should | summary endpoint + console |
| FR-27 | Segment configuration with four-eyes approval | Must | propose/approve, second person enforced |
| FR-28 | Users, roles, permission matrix, authority limits | Must | admin console + enforcement |
| FR-29 | Hash-chained audit with on-demand verification | Must | 72+ entries, `valid: true` in smoke checks |
| FR-30 | Customer records, consent register, DSR export | Must (compliance) | customers, consents, CSV export, audit logged |
| FR-31 | Integration data model (xref, precedence, sync runs) | Could | read-only views; adapters not built |
| FR-32 | Notifications in-app + email | Must | in-app; email adapter is console-only |
| FR-33 | Reports (cycle time, workload, fraud, STP, money) | Should | reports page + API |

### 2.5 Client portal

| ID | Requirement | Priority | Status |
| --- | --- | --- | --- |
| FR-34 | File a claim, upload documents, answer requests, track status, see payments | Must | portal with FNOL wizard, requests, payments, claim progress |
| FR-35 | Never expose fraud scores, internal notes or other customers' data | Must | serializers strip by role; smoke check confirms own-claims scoping |
| FR-36 | Manage consents per purpose | Must | toggles + API |
| FR-37 | Policy renewals | Could | not built (PRD has it; not requested in the brief) |

---

## 3. Non-functional requirements

| Area | Requirement | Target / design |
| --- | --- | --- |
| Scalability | Sustain growth without redesign | 50k claims/day, 200 req/s, stateless API, shard-by-client when exceeded |
| Latency | Staff actions feel instant | p95 read ≤ 250 ms, write ≤ 600 ms, AI suggestion ≤ 2 s local (async for model providers) |
| Availability | Claims work must not stop | 99.9% monthly, degraded read-only mode, no single write path |
| Durability | No lost claim, payment or audit record | PITR 5-min RPO, 2-h RTO, write-once documents, hash-chained audit |
| Security | Least privilege + defence in depth | SSO/MFA (prod), RBAC + claim scope + RLS + triggers, field encryption, rate limits, CSP |
| Privacy | Lawful, minimised, auditable | purpose-bound consent, role-based field masking, DSR export, retention clocks, residency by region |
| Auditability | Every action attributable | actor, role, entity, before/after, request id, IP, SHA-256 chain, 7-year retention |
| Explainability | A person can defend every AI suggestion | rationale, evidence, confidence, version, human decision stored |
| Usability | 8 roles, one product | role-aware nav and tabs, guard reasons in plain language, keyboard-accessible primitives, mobile-first responsive |
| Operability | Small team can run it | one deploy pipeline, 7 alerts, 6 runbooks, feature flags, no self-managed infra |
| Cost | Free until proven demand | all components have free-forever tiers with documented paid triggers |
| Localisation | INR, Indian numbering, global-ready | INR + `en-IN` formatting; currency/locale/date/timezone are configuration, not constants |
| Accessibility | WCAG 2.2 AA aspiration | semantic tables/labels, visible focus, 4.5:1 contrast on text; formal audit phase 3 |

---

## 4. Ambiguities in the PRD and the assumptions made

| # | Ambiguity | Assumption used | Needs decision by |
| --- | --- | --- | --- |
| A1 | Title says "NexusClaims", brief says "NexusClaim"; brief describes a "daily companion" product | Product name **NexusClaim**; domain = insurance claims operations per PRD | Product owner |
| A2 | "v1.0 described a target design. v1.0 describes the system as built" — two versions share a number | Treat the attached text as **as-built v1.0**; this repo is v1.0 reference + v1.1 plan | Author |
| A3 | Money is INR but the design reference shows USD | INR everywhere, `en-IN` grouping; the layout follows the reference image | Design |
| A4 | Storage: PRD stores PDFs in Postgres | Object storage + DB reference; 1 GB free DB cannot hold documents | Architecture |
| A5 | Hosting: "Vercel or long-running Node" | Vercel functions for the API at MVP; container when jobs exceed cron granularity | Platform |
| A6 | AI provider: Beacon default, Ollama/Anthropic optional | Beacon only in this build; provider stays configurable | AI owner |
| A7 | Regulatory scope "to be confirmed by Legal" (DPDP, retention, limitation periods) | Design assumes India DPDP primary, GDPR/CCPA-aligned controls, 3-year subrogation limitation flagged | Legal |
| A8 | HIPAA: health claims exist, but no BAAs or PHI map | Treat health documents as sensitive; HIPAA readiness requires BAA + audit controls before US health data | Compliance |
| A9 | Authority limits: adjuster ₹15k/₹30k; payment operator limits "configured but not used" | Limits enforced for reserve and settlement; payment operator approval stays unimplemented | Business |
| A10 | Auto-Pilot default state and STP ceiling (₹25,000) | Enabled in the demo, ceiling configurable, off by default for real data until UAT | Risk |
| A11 | "Native iOS/Android apps" out of scope; "PWA not built" | Responsive web only; mobile manual flow documented for the browser experience | Product |
| A12 | 67 transitions listed but only ~24 shown | Implement the shown transitions; remaining ones are extension points in the table | Author |
| A13 | Roles: v1.0 split Ops Manager into Claims Ops Manager + Claims Manager | Both roles implemented, with the matrix from §2.2 | Author |
| A14 | Multi-tenancy (one insurer or many) not stated | Single-tenant per deployment; schema is tenant-ready via `org_id` when needed | Business |
| A15 | Notification channels: push and SMS "not built" | In-app now; email console adapter; Resend/SMS are phase 2 | Product |
| A16 | Data residency not specified | Region chosen per deployment; no cross-region replication initially | Legal |

---

## 5. Success metrics (instrumented)

| KPI | Definition in this build | Where |
| --- | --- | --- |
| Systems consulted per claim | 1 (the hub) | by design |
| Missing-artifact turnaround | artifact `requestedAt` → document received | artifacts |
| Reserve escalation latency | status entered `RESERVE_APPROVAL` → reserve decision | reserve history |
| Payment-block resolution | block opened → resolved | payment blocks |
| AI acceptance | `ACCEPTED / (ACCEPTED + DISCARDED)` over `aiRuns` | automation summary |
| Straight-through rate | routine steps automated ÷ all seen | Auto-Pilot summary |
| Estimated time saved | per-action minute weights, summed | Auto-Pilot summary |

---

## 6. Out of scope for this delivery

Underwriting, billing, policy servicing, real payment rails, real email/SMS delivery, legacy adapters, native apps, offline field capture, managed OCR, and any autonomous approval, denial or payment. These remain PRD §8.2 items and are sequenced in the [implementation plan](./IMPLEMENTATION-PLAN.md).
