# NexusClaim — Enterprise Claims Operations Hub

One hub where claims staff see status, missing documents, task ownership, reserve and settlement checkpoints and payment state — and where policyholders file and track claims in plain language. Built from `NexusClaims — PRD v1.0` (HarborPoint General Insurance), with Beacon AI advising and **people deciding**.

This repository is both a **working reference implementation** (React SPA + Express API, runnable in one command) and the **production architecture pack** (data, compliance, secrets, cost, delivery plan, OpenAPI).

```bash
npm install
npm run dev        # API on :8787, web on :5173
```

Open **http://127.0.0.1:5173** and sign in with any demo account (password `Nexus@2026`).

---

## 1. What is in the box

| Deliverable | Where |
| --- | --- |
| Operations SPA: dashboard, claims register, claim workspace, queues, tasks, automation, payments, reports | `web/` |
| Policyholder portal: file a claim, upload, requests, payments, consent | `web/src/pages/Portal.tsx` |
| API: RBAC, workflow state machine, reserves/approvals/payments, Beacon agents, audit chain | `server/` |
| Production architecture (topology, data, API standards, SLOs, DR) | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |
| PRD analysis: functional + non-functional requirements, ambiguities | [`docs/PRD-ANALYSIS.md`](docs/PRD-ANALYSIS.md) |
| GDPR / CCPA / DPDP / HIPAA mapping, residency, retention, DSR, breach | [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) |
| Secrets management & dev/staging/prod separation | [`docs/SECRETS-AND-ENVIRONMENTS.md`](docs/SECRETS-AND-ENVIRONMENTS.md) |
| Free-tier cost model with paid triggers | [`docs/COST-MODEL.md`](docs/COST-MODEL.md) |
| Delivery plan: phases, RACI, exit criteria, go-live checklist | [`docs/IMPLEMENTATION-PLAN.md`](docs/IMPLEMENTATION-PLAN.md) |
| OpenAPI 3.1 contract | [`docs/openapi.yaml`](docs/openapi.yaml) |
| Code review: fixed defects, accepted risks, next actions | [`docs/CODE-REVIEW.md`](docs/CODE-REVIEW.md) |
| Contract smoke check (auth, RBAC, workflow, audit chain) | `scripts/smoke.mjs` (`npm run smoke`) |

**Design language** follows the supplied reference: deep purple→indigo gradient sidebar, off-white canvas, white rounded cards with soft borders, royal-purple primary charts, orchid-pink secondary trend, pastel green/amber/rose status chips, charcoal headings and slate labels. Tokens live in `web/src/index.css` (`@theme`).

---

## 2. Quick start

**Prerequisites:** Node.js ≥ 20.19 (tested on 22.17). No API keys. A Neon connection string is optional: with `DATABASE_URL` the API persists to PostgreSQL, without it the in-memory reference store is used.

```bash
npm install
cp .env.example server/.env   # then fill DATABASE_URL (and the admin account)
npm run db:init               # create schema `nexusclaim`, tables, views and seed
npm run dev                   # API on :8787, web on :5173
```

`npm run db:init` is idempotent and prints the full table/view inventory with row counts; `npm run db:inspect` prints the same report without changing anything.

| Command | What it does |
| --- | --- |
| `npm run dev` | API (`:8787`) + Vite (`:5173`) together |
| `npm run dev:api` | API only (in-memory store, seeded on boot) |
| `npm run dev:web` | Web only (expects the API on `:8787`) |
| `npm run build` | Typecheck + production build of the SPA |
| `npm run check` | Web typecheck + API syntax check |
| `npm run smoke` | 14 API contract checks against a running API |

**Storage.** With `DATABASE_URL` set, every mutation is written through to Neon PostgreSQL in schema `nexusclaim` before the response is sent, and a cold start (local restart or Vercel instance) reloads the graph from the database instead of reseeding it. Without `DATABASE_URL` the API falls back to the deterministic in-memory store, which resets on restart; that is the zero-setup demo mode.

| Table | Holds |
| --- | --- |
| `users` | staff and policyholders, role, scrypt hash, status, requested role |
| `policies` | policy book with sum insured, utilisation and deductibles |
| `claims` | the claim header plus JSONB `coverage`, `payee`, `evaluation`, `reserve`, `compliance`, `approvals`, `blocks`, `timeline`, `notes` |
| `claim_artifacts` | required documents per claim and their acceptance state |
| `documents`, `document_blobs` | document metadata, SHA-256, verification result and the uploaded bytes |
| `agent_runs` | every Beacon suggestion with confidence and the human decision |
| `tasks`, `notifications` | work queues and the notification fan-out |
| `consents` | purpose-bound consent per customer |
| `audit_logs` | append-only hash chain (`prev_hash` → `hash`) |
| `autopilot_actions`, `integration_*` | Auto-Pilot history and integration runs/cross-references/precedence |
| `app_config`, `app_meta`, `idempotency_keys` | runtime config, seed version, FNOL idempotency |

Reporting views: `v_claims_overview`, `v_queue_snapshot`, `v_document_verification`, `v_user_access`, `v_audit_recent`.

**Configuration** is read only from `server/src/env.js`. Copy `.env.example` to `server/.env` for local values; with no `.env` the server generates ephemeral development secrets and warns (sessions reset on restart). Nothing secret is ever committed.

### Demo accounts

| Role | Name | Email | What they can do |
| --- | --- | --- | --- |
| Super Admin | Naveed | `naveed@ideassion.com` (username `naveeduuu`) | every screen, feature and role: all claims, compliance, admin, payments, reports, portal; performs any workflow step |
| Claims Ops Manager | Aisha Rahman | `aisha.rahman@harborpoint.example` | FNOL, coverage, payee, routing, document exception view |
| Claims Manager | Daniel Okafor | `daniel.okafor@harborpoint.example` | reserve review, denials, settlement approval, closure, audit, config approval |
| Adjuster | Priya Nair | `priya.nair@harborpoint.example` | investigation, evaluation, reserve, settlement within limit, closure request |
| Adjuster | Marcus Lee | `marcus.lee@harborpoint.example` | same, second workload |
| Document Reviewer | Sonia Verma | `sonia.verma@harborpoint.example` | accept/reject documents, completeness |
| Payment Operator | Tomás Rivera | `tomas.rivera@harborpoint.example` | payee verification, issuance, blocks, reconciliation |
| Compliance & Security | Elena Petrova | `elena.petrova@harborpoint.example` | clear/hold, audit, customers, DSR, users & roles, config approval |
| Data Engineer | Ravi Menon | `ravi.menon@harborpoint.example` | integration runs, cross-references, precedence (headers only) |
| Policyholder | Aditi Kapoor | `aditi.kapoor.0@example.com` | file claim, upload, requests, payments, consent |

Password for every demo account: **`Nexus@2026`**. The login screen lists them; clicking one fills the form. In development the API serves that directory; production disables it.

The owner account never ships with a password in the repository: it is seeded once from `ADMIN_INITIAL_PASSWORD` (or a one-time password printed in the server log when the variable is absent). Sign in with the username **`naveeduuu`** or the configured email, then use **Change password** in the sidebar to set your own. Staff can also reset a colleague's password from Administration → Users.

### 2.1 Create an account, sign in, get a role

The login screen has two tabs: **Sign in** and **Create account**. The identifier field accepts either an email address or a username.

| Who | What happens |
| --- | --- |
| Policyholder | `POST /auth/register` with `accountType: CLIENT` creates an active account, a starter policy and the default consents, then signs them straight into the portal. |
| Claims staff | `accountType: STAFF` plus a role creates a **disabled** account with `requestedRole`. The administrators (Super Admin, Compliance) get a notification; the account cannot sign in (`403 ACCOUNT_PENDING`) until someone approves it in **Administration → Users**, choosing the final role. No one can grant themselves claims access. |
| Administrator | **Administration → Users → Add user** provisions an enabled staff account (any role, including Super Admin) with a temporary password. Every change is written to the audit trail. |

Passwords are scrypt-hashed, minimum 10 characters, and can be changed at any time from **Change password** in the sidebar (`POST /auth/password`, current password required).

---

## 3. Feature catalogue

| Area | Implemented |
| --- | --- |
| **Dashboard** | Role-aware KPIs (members, open claims, reserve available, pending decisions), claims donut, consumption by cover line, 7-day average/median trend, Auto-Pilot control bar, tasks, SLA-ordered "needs attention", recent audit activity |
| **Claims register** | Filters by status family, exact status, segment; search; fraud band; owner; SLA countdown; amount and reserve |
| **Claim workspace** | Stage rail (10 stages), 6 tabs, guard-aware next steps, timeline, SLA clock, ownership/assignment, internal notes, tasks |
| **Documents** | Artifact checklist, waiver (manager exception), upload (metadata in the reference build), accept/reject with reason, forensics risk, OCR confidence, relevance notice |
| **Evaluation & reserve** | Versioned evaluation, reserve ledger with authority routing, approve/modify/return, immutable history |
| **Approvals & money** | Settlement approval with separation of duties, compliance clear/hold/release, payee verification, payment blocks, simulated issuance, reconciliation, closure with reserve release |
| **Queues** | Intake, documents, reserves, compliance, payments, closure, assignment — role-scoped |
| **Tasks** | Open/overdue/completed, blocking flags, owner queue, complete action |
| **Beacon & Auto-Pilot** | 8 agents, run/apply/discard with rationale + confidence, on/off switch (audited), sweep with STP ceiling, escalation of fraud/exception, metrics and action log |
| **Payments** | Paid to date, awaiting release, failures, blocks, register, reconcile, retry |
| **Customers & privacy** | Records with consent chips, duplicate flag, DSR CSV export (audit-logged) |
| **Compliance** | Hash-chained audit with live `verify`, consent register, holds, DSR guidance, privacy checklist |
| **Administration** | Users (role change, enable/disable), full permission matrix, segment SLA config with four-eyes, authority limits, integrations, runtime |
| **Reports** | Claims by stage, adjuster workload, money at a glance, automation rates |
| **Portal** | Policy cards, claim progress, requests with upload, payments, consent toggles, 3-step FNOL wizard with declaration |

---

## 4. Roles

### 4.1 Project roles (delivery)

| Project role | Accountable for | Primary artefacts |
| --- | --- | --- |
| Product owner | scope, priorities, UAT sign-off | PRD, acceptance criteria, go-live decision |
| Forward Deployed Engineer / architect | architecture, API contract, workflow, integration, pilot support | this repo, ADRs, OpenAPI, runbooks |
| Frontend engineer | SPA, portal, mobile behaviour, accessibility | `web/`, design tokens, WCAG fixes |
| Backend engineer | PostgreSQL, RLS/triggers, documents, payments | migrations, integration tests |
| Data / AI engineer | Beacon tuning, OCR/forensics, anomaly/rings, evals | evaluation sets, model cards |
| Compliance & security lead | DPIA, DPAs, SSO/MFA, pen test, DSR | compliance pack, risk register |
| Claims SME | workflow wording, authority limits, denial letters | UAT scripts, policy wording |
| SRE / platform | CI/CD, observability, backups, DR drills | pipelines, alerts, restore evidence |

Full RACI, phases and exit criteria: [`docs/IMPLEMENTATION-PLAN.md`](docs/IMPLEMENTATION-PLAN.md).

### 4.2 Application roles (authorization)

The API enforces one permission map (`server/src/rbac.js`); the SPA only uses it to decide what to render. Claim scope, monetary authority and separation of duties are additional checks.

| Role | Scope | Headline permissions |
| --- | --- | --- |
| **Claims Ops Manager** `CLAIMS_OPS_MANAGER` | all claims | create, coverage verify, assign, payee collect/verify, run agents, Auto-Pilot run, propose config |
| **Claims Manager** `OPS_MANAGER` | all claims | reserve review, document exception, settlement approve, deny/close/reopen, audit, config propose+approve, Auto-Pilot switch |
| **Adjuster** `ADJUSTER` | assigned claims | evaluation + reserve, settlement within limit, closure request, agents |
| **Document Reviewer** `DOCUMENT_REVIEWER` | document stages | accept/reject, no review of own upload |
| **Payment Operator** `PAYMENT_OPERATOR` | payment stages | payee verify, issue, blocks, reconcile |
| **Data Engineer** `DATA_ENGINEER` | claim headers only | integration read/manage, no documents/payee notes |
| **Compliance & Security** `COMPLIANCE` | all claims + governance | clear/hold, audit, customers, DSR, users & roles, config approve, Auto-Pilot switch |
| **Client / Policyholder** `CLIENT` | own claims | file, upload, respond, track, pay, consent |

**Separation of duties (enforced):** preparer ≠ approver · approver ≠ payment issuer · bank-detail changer ≠ verifier · uploader ≠ reviewer · no action on your own claim · config proposer ≠ approver.

---

## 5. User manual — Web (desktop and tablet)

### 5.1 Shell and navigation

1. Sign in. The sidebar shows only destinations your permissions allow; the top bar carries global claim search, notifications and your role chip.
2. Primary navigation: **Dashboard**, **All claims**, **Work queues**, **Tasks**, **Beacon & Auto-Pilot**, **Payments**, **Reports**, **Customers**, **Compliance**, **Administration**. Policyholders get **My claims** instead.
3. Every claim row opens the workspace. The right rail always shows **Next steps** — disabled steps explain the guard that blocks them.
4. Mobile widths swap the sidebar for a drawer plus a bottom bar (see §6).

### 5.2 Cross-role happy path (FNOL → Paid → Closed)

| # | Actor | Screen | Action | Resulting status |
| --- | --- | --- | --- | --- |
| 1 | Policyholder | Portal → File a claim | 3-step wizard + declaration → Submit | `SUBMITTED` |
| 2 | Claims Ops Manager | Queues → Intake → claim | Coverage tab → run coverage-checker → apply; confirm coverage; verify payee | `POLICY_VERIFICATION` |
| 3 | Claims Ops Manager | Workspace → Next steps | "Request documents" | `DOCUMENTS_REQUIRED` |
| 4 | Policyholder | Portal → Requests | Upload the requested file | `DOCUMENT_REVIEW` |
| 5 | Document Reviewer | Queues → Documents | Accept (or reject with reason) | `DOCUMENT_REVIEW` → complete |
| 6 | Document Reviewer | Next steps | "Documents complete — assign adjuster" | `ADJUSTER_ASSIGNMENT` |
| 7 | Claims Ops Manager | Right rail → Assign | Pick least-loaded adjuster | `INVESTIGATION` |
| 8 | Adjuster | Evaluation & reserve | Submit evaluation + reserve | `INVESTIGATION` |
| 9 | Adjuster | Next steps | "Submit reserve for approval" (above authority) or "Submit evaluation" | `RESERVE_APPROVAL` / `COMPLIANCE_REVIEW` |
| 10 | Claims Manager | Evaluation & reserve | Review reserve → Approve/Modify/Return | reserve `APPROVED` |
| 11 | Claims Manager | Next steps | "Approve reserve" | `COMPLIANCE_REVIEW` |
| 12 | Compliance | Approvals & payment | Compliance card → Clear claim | cleared |
| 13 | Compliance | Next steps | "Clear compliance" | `SETTLEMENT_APPROVAL` |
| 14 | Claims Manager | Approvals & payment | Approve settlement (within authority) | approval recorded |
| 15 | Claims Manager | Next steps | "Release to payment" | `PAYMENT_PENDING` |
| 16 | Payment Operator | Approvals & payment | Verify payee (if not yet), Issue payment | `PAID` (reference `SIM-…`) |
| 17 | Payment Operator | Payment register | Reconcile | reconciled flag |
| 18 | Claims Manager | Workspace | Close claim | `CLOSED`, reserve released, recovery tracked |

### 5.3 Per-role daily flow

**Claims Ops Manager — Aisha**
1. Dashboard → "Needs attention" and "My tasks".
2. Queues → Intake: acknowledge, open coverage, run `coverage-checker`, apply when hard checks pass, record coverage.
3. Collect/verify payee, then send to Documents required or straight to review.
4. Queues → Assignment: pick an adjuster (assignment itself moves the claim to investigation).
5. Watch SLA chips; anything breached turns red on the dashboard.

**Claims Manager — Daniel**
1. Dashboard KPIs → Reserves queue → open claim → Evaluation & reserve → Review reserve (approve, modify, or return with a reason).
2. Approvals & payment → approve settlement; the API refuses if you prepared it or exceed authority.
3. Deny with a mandatory reason; close a paid claim; reopen with reason.
4. Automation → switch Auto-Pilot on/off (audited).
5. Administration → Segment config: approve or reject another person's proposal (four-eyes).
6. Compliance → verify the audit chain after any governance change.

**Adjuster — Priya / Marcus**
1. Tasks shows the investigation task; open the claim from there.
2. Documents tab: check evidence and forensics; you cannot review your own upload.
3. Evaluation & reserve: submit valuation, liability %, recommended settlement, reserve. Above ₹15,000 personal / ₹30,000 commercial the reserve routes to a manager.
4. Run `reserve-recommender` / `subrogation-assessor`; apply or discard with a recorded decision.
5. Approve settlement up to your limit; request closure once paid.
6. You only see claims assigned to you — other claims return 404.

**Document Reviewer — Sonia**
1. Queues → Documents shows claims at document stages.
2. Accept clean files; reject with a reason (client is notified, artifact returns to pending, claim returns to Documents required).
3. Waive is a manager action; you cannot waive.
4. When every required artifact is accepted, advance to Assign adjuster.

**Payment Operator — Tomás**
1. Queues → Payments lists `PAYMENT_PENDING` / `PAYMENT_FAILED`.
2. Verify the payee only if you did not change the bank details.
3. Issue payment — blocked when the payee is unverified, a block is open, there is no approved settlement, or you approved it yourself.
4. Resolve blocks, then retry; reconcile issued payments; retry failures from the claim.

**Compliance & Security — Elena**
1. Compliance → Holds: release or keep. Clear claims in the workspace's Approvals & payment tab, or place a hold with a reason (blocks settlement and payment).
2. Verify the audit chain (`/audit-logs/verify`) — a break pages the on-call in production.
3. Customers → review consent, flag duplicates, export DSR CSV (the export is audited).
4. Administration → users and roles (cannot change your own), permission matrix, system health.
5. Approve or reject segment config proposed by someone else.

**Data Engineer — Ravi**
1. All claims shows headers only — no documents, payee details or notes.
2. Administration → Integrations: sync runs, cross-references, source precedence.

**Policyholder — Aditi**
1. Portal: next-step banner, claim progress, outstanding requests, payments, policies.
2. File a claim: policy → loss details → summary + declaration. Eligibility and duplicate checks run on submit.
3. Upload requested documents; the claim moves to review automatically.
4. Toggle consent per purpose; withdrawal never blocks a claim.
5. Fraud scores, internal notes and other customers' data are never sent to this role.

### 5.4 Demo scripts that prove the guardrails

| Script | Steps | Expected |
| --- | --- | --- |
| Separation of duties | As Daniel, approve a settlement prepared by Priya. Then as Tomás, issue payment. | Both succeed. If Tomás had approved it, issuance returns `SEPARATION_OF_DUTIES`. |
| Wrong role | Sign in as Ravi, open `/#/admin`. | 403 page — `users:manage` missing. |
| Guard explains itself | As Sonia, open a claim at `SUBMITTED` and try "Documents complete". | Disabled with "Coverage has not been confirmed as Covered". |
| Compliance hold | As Elena, place a hold, then as Daniel try "Release to payment". | Blocked with "A compliance hold is active"; release resumes the held status only. |
| Auto-Pilot safety | Automation → sweep, then open an escalated claim. | Routine steps automated; fraud signals left for a person; no approval/payment performed. |
| Four-eyes config | As Aisha propose an SLA change; as Aisha try to approve. | Refused: a second person must approve. |
| Audit chain | Compliance → Verify audit chain. | Valid with entry count; each row shows its SHA-256 link. |
| Idempotent FNOL | `POST /api/claims` twice with the same `Idempotency-Key`. | Second call returns the same claim, `replayed: true`. |

---

## 6. User manual — Mobile (browser)

The SPA is responsive from phone width; there is **no installable PWA and no offline mode** (matching PRD §4). Layout changes on small screens:

- Sidebar becomes a drawer (hamburger); primary destinations move to a fixed bottom bar: **Home · Claims · Queues · Tasks · More** (policyholders: **My claims · Claims · More**).
- Cards stack to one column; tables scroll horizontally with sticky headers; the claim header keeps status and SLA visible.
- Modals become bottom sheets; form fields are full width with 44 px targets.
- The workspace right rail moves below the tab content, so "Next steps" is reachable after the detail you just read.

**Mobile flows by role**

| Role | Three-tap flow |
| --- | --- |
| Claims Ops Manager | Home → Queues/Intake → claim → Coverage → run/apply → Next steps → Request documents |
| Claims Manager | Home → Reserves → claim → Evaluation & reserve → Review → confirm |
| Adjuster (field) | Tasks → claim → Documents (check evidence) → Evaluation → submit; capture photos into the camera roll and upload from the browser picker |
| Document Reviewer | Queues/Documents → claim → Documents → Accept/Reject with reason |
| Payment Operator | Payments → claim → Verify payee → Issue → reconcile |
| Compliance | More → Compliance → verify chain / holds; More → Administration for users |
| Policyholder | My claims → File a claim (3 steps) → Requests → Upload from camera roll → toggle consent |

**Field caveats:** no offline queue, no background sync and no in-app camera scanning; uploads leave the device only when online. If offline capture is a requirement, it is phase 4 work (service worker + IndexedDB queue) and needs an explicit risk decision because claim evidence would then exist unencrypted on the device.

---

## 7. API and data

- REST under `/api`; bearer session token (reference build) / httpOnly cookie (production).
- Consistent error envelope `{ error: { code, message, details, requestId } }`; stable codes for workflow, separation-of-duties and authority errors.
- `Idempotency-Key` on FNOL and payment issuance; page/pageSize lists (max 100); `X-Request-Id` on every response.
- Sign-in is rate limited (20 attempts / 10 min / IP); Helmet headers and a CORS allow-list are on.

### Error handling (one filter, one pop-up)

Every failure travels the same path, on both sides of the wire:

| Layer | Behaviour |
| --- | --- |
| Server filter | `server/src/app.js` ends with one error middleware. Express 5 forwards rejected promises to it, so no route carries a `try/catch` just to stay alive. It normalises the failure (malformed JSON → 400 `INVALID_JSON`, oversized body → 413, Zod → 400 `VALIDATION_ERROR`, anything else → its status or 500), records it in a bounded registry without bodies, tokens or bank detail, logs 5xx with the request ID and returns `{ error: { code, message, details, requestId } }`. Internal messages are masked for 5xx, so a stack trace never reaches a browser. |
| Process guards | `unhandledRejection` is recorded and logged without killing the API; `uncaughtException` is recorded, closes the listener and exits non-zero. |
| Browser | `web/src/lib/report.ts` collects API failures, `window.onerror`, `unhandledrejection` and React render crashes. `<ErrorToaster>` shows up to three dismissible pop-ups (10 s, duplicate-suppressed) with the code, HTTP status, request ID and route. `ErrorBoundary` replaces a blank screen with an explained page plus reload. |
| Operator | `GET /api/errors/recent` (`audit:read`) and **Administration → System → Recent application errors** list time, source (server/client), code, message, where and request ID. `POST /api/errors/client` accepts browser reports (rate limited, 60/min/IP). |

Prove it: open any claim URL with a made-up id (`/#/claims/missing-claim-id` equivalent: `/claims/missing-claim-id`). The page says the claim was not found and the pop-up shows `NOT_FOUND · HTTP 404 · req …`; Compliance then sees the same report in Administration → System.
- Zod validates every body and query; passwords use scrypt; bank details and contacts use AES-256-GCM helpers.
- Full contract: [`docs/openapi.yaml`](docs/openapi.yaml). Health: `GET /api/health`.

**Data.** 32 policyholders, 26 claims across all 18 statuses, documents, tasks, consents and the audit chain are seeded deterministically into PostgreSQL schema `nexusclaim` on the first `npm run db:init`. The API reads that graph once per instance and writes changed rows back in a single transaction after each mutation (audit rows are append-only); a cold start reloads instead of reseeding. Row-level security policies, triggers and partitioning are still specified-only in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §4.

---

## 8. Compliance and security at a glance

| Requirement | Where it is handled |
| --- | --- |
| Purpose-bound consent | `consents` + portal toggles + `/auth/me/consents` |
| Minimisation / role masking | `maskFor()` in the API; clients never receive fraud scores or notes |
| Encryption in transit / at rest | TLS + provider disk encryption; AES-256-GCM field helpers |
| Audit logging | Hash-chained, append-only, verifiable; actor/role/entity/diff/request id |
| Data-subject rights | DSR CSV export, consent withdrawal, retention matrix, erasure runbook |
| Data residency | Region-pinned deployment per jurisdiction (documented, not multi-region) |
| AI governance | 8 agents, advisory only, rationale + confidence + human decision stored |
| Secrets | Injected at runtime; `.env` git-ignored; ephemeral dev values; no defaults in code |
| Breach response | 72-hour runbook in [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) §9 |

Open items before real data: SSO/MFA, PostgreSQL RLS/triggers, signed DPAs, pen test, legal sign-off on retention and denial-letter wording, HIPAA decision for US health data.

---

## 9. Cost posture

MVP runs on **$0/month** free-forever tiers (domain excluded): Vercel Hobby, Neon Free, Cloudflare R2, Upstash, Resend, GitHub Actions, Sentry, and Beacon AI at ₹0 per run. A real insurer should budget **$40–70/month** from day one because free hosting tiers exclude commercial use and a live claims DB should not sit on a 1 GB limit. Paid thresholds, per-component limits (checked 29 Nov 2026) and four workload scenarios are in [`docs/COST-MODEL.md`](docs/COST-MODEL.md).

---

## 10. Reality check — what this build is and is not

**Working now:** sign-in and RBAC across 8 staff roles + client; guarded workflow with reasons and hold/resume; claim workspace end to end; document accept/reject, waiver and upload metadata; evaluation, reserve routing and review; settlement approval; compliance clear/hold; payee verification; simulated payment, retry, reconcile; closure with reserve release; Beacon agents with apply/discard; Auto-Pilot sweep with guardrails; queues, tasks, automation console, payments register; customers and DSR export; audit chain with verification; admin users/permissions/config/integrations; reports; policyholder portal with FNOL, uploads and consent.

**Deliberately not built (documented in the plan):** PostgreSQL RLS policies/triggers (the schema and write-through persistence exist), object storage for document bytes (they live in `document_blobs`), malware scanning, SSO/MFA, real email/SMS/push, a live payment portal, PWA/offline, managed OCR, OpenTelemetry, load/pen/accessibility testing. Treat this as an executable specification and UX reference, not a system holding real claims.

**Verification performed:** `npm run check` (TypeScript + API syntax) passes; `npm run build` passes; `npm run smoke` passes 14/14 against a running API (auth, wrong password, unauthenticated access, dashboard aggregates, claim scoping, workspace payload, illegal transition 422, RBAC 403, client isolation, Auto-Pilot sweep, audit chain, audit permission).

**Role matrix (all nine accounts, every screen endpoint):** no 5xx for any role; permissions land where the matrix says — Claims Ops Manager 403 on customers/audit/admin, Data Engineer 403 on reports/compliance/admin, Payment Operator 403 on Automation, client 403 on everything staff-only, Compliance 200 everywhere. The workspace payload was inspected per role: AI runs present for staff, stripped for Data Engineer and client; notes stripped for client; fraud score hidden from client; payee reduced for Data Engineer. Rendered in the browser at 1440×900 and 390×844 as Adjuster, Document Reviewer, Payment Operator, Data Engineer, Compliance and client: no page-level horizontal overflow, no `undefined`/`NaN` text, compact stage indicator on mobile, and the error pop-up verified end to end. Each failure now surfaces exactly once: a rejected sign-in shows its inline banner with no pop-up, while a failure no screen explains (unhandled rejection, uncaught error, render crash) still raises one pop-up. Modals, file uploads and the full FNOL→closed journey were exercised earlier in the build; they were not re-run in this pass.

---

## 11. Deploy to Vercel

**Live:** <https://nexusclaim.vercel.app> — production, built from `main` on every push to that branch. `GET /api/health` returns the same JSON envelope as local.

The repository is a two-part deploy: static SPA output from `web/dist` and one serverless function that serves the same Express app as local development.

```bash
vercel link          # choose the project
vercel --prod        # build: npm run build, output: web/dist
```

`vercel.json` already pins the install (`npm install --include=dev`), the build (`npm run build`), the output directory (`web/dist`), the function (`api/index.js`) and the SPA fallback, so `vercel --prod` needs no flags. `api/index.js` lazy-loads the app, normalises the rewritten URL back under `/api` and returns JSON (not an HTML error page) if bootstrap fails.

The `--include=dev` flag is required, not cosmetic: with `NODE_ENV=production` set, plain `npm install` skips devDependencies, the build then fails on `tsc: command not found` (exit 127), and the deployment never starts.

**Required environment variables** (Project → Settings → Environment Variables, never in the repo):

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `JWT_SECRET` | 48+ random bytes, base64url (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
| `FIELD_ENCRYPTION_KEY` | a second independent random value, same length |
| `APP_ORIGIN` | the deployment origin, e.g. `https://nexusclaim.vercel.app` |
| `AI_PROVIDER` | `beacon` (optional; the default) |
| `DATABASE_URL` | Neon pooled connection string for the `neondb` database; tables live in schema `nexusclaim` |
| `ADMIN_USERNAME` | `naveeduuu` (optional; the default) |
| `ADMIN_EMAIL` | the owner's email; used for sign-in and as the seeded admin address |
| `ADMIN_INITIAL_PASSWORD` | one-time password for the seeded Super Admin (rotate it after the first sign-in) |

The API refuses to start in production without the two secrets — that is deliberate. `APP_ORIGIN` only governs cross-origin calls; the SPA calls its own origin, so a wrong value does not break the demo.

**State survives cold starts** because every mutation is flushed to Neon before the response leaves. Two instances that change the *same* claim at the same instant are serialised by an advisory lock but resolve last-write-wins; that is acceptable for a shared demo, and a real deployment would add row-level locking (`SELECT … FOR UPDATE`) plus RLS from [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §4.

---

## 12. Project structure

```
.
├── server/                   Express 5 API (modular monolith)
│   └── src/
│       ├── index.js          bootstrap, process-level guards
│       ├── app.js            createApp(): middleware, CORS, 404, error filter
│       ├── errors.js         normalisation + bounded error registry
│       ├── routes.js         all endpoints, serializers, RBAC gates
│       ├── workflow.js       statuses, transitions, guards
│       ├── rbac.js           roles, permissions, claim scope, SoD
│       ├── beacon.js         8 agents + Auto-Pilot + summary
│       ├── store.js          deterministic seed + audit chain
│       ├── auth.js           scrypt, JWT, AES-GCM field encryption
│       ├── db.js             Neon PostgreSQL: schema, load, write-through diff
│       └── env.js            validated configuration, no secrets in code
├── web/                      React 19 + Vite + Tailwind 4 SPA
│   └── src/
│       ├── components/       shell, UI primitives, charts, error pop-ups
│       ├── lib/              API client, session, formatting, error bus
│       └── pages/            dashboard, claims, workspace, queues, tasks,
│                             automation, payments, reports, members,
│                             compliance, admin, portal, login
├── api/index.js              Vercel serverless entry (wraps createApp)
├── vercel.json               static SPA + function + SPA fallback
├── docs/                     architecture, PRD analysis, compliance,
│                             secrets, cost, plan, code review, OpenAPI
├── scripts/smoke.mjs         API contract smoke check
├── scripts/db.mjs            schema + seed provisioning report (`npm run db:init`)
└── .env.example              variable names only — no values
```

---

## 13. Assumptions worth knowing

1. The attached PRD is the product of record (insurance claims hub), not a generic productivity companion; the brief's "daily companion" framing is how staff use the hub.
2. INR and Indian numbering everywhere; the reference layout follows the supplied visual direction.
3. Documents belong in object storage, not Postgres, because the free database is 1 GB.
4. Beacon is the default AI; Ollama/Anthropic remain configuration options behind the same contract.
5. Regulatory scope (DPDP primary, GDPR/CCPA-aligned, HIPAA only with a BAA) is an engineering assumption pending Legal.
6. Single tenant per deployment; schema is tenant-ready.
7. Auto-Pilot is enabled in the demo with a ₹25,000 STP ceiling and should be off by default for real data until UAT.

Full ambiguity register: [`docs/PRD-ANALYSIS.md`](docs/PRD-ANALYSIS.md) §4.
