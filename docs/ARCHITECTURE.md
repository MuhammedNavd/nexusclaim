# NexusClaim — Architecture (production target)

**Status:** design of record for v1.1 · **Owner:** Forward Deployed Engineering · **Last reviewed:** 29 Nov 2026
**Companion documents:** [PRD analysis](./PRD-ANALYSIS.md) · [Compliance](./COMPLIANCE.md) · [Secrets](./SECRETS-AND-ENVIRONMENTS.md) · [Costs](./COST-MODEL.md) · [Plan](./IMPLEMENTATION-PLAN.md) · [OpenAPI](./openapi.yaml)

This document specifies the **production topology** for NexusClaim (the Enterprise Claims Operations Hub). The repository also ships a runnable reference implementation: React SPA + Express modular monolith + in-memory seeded store. Section 12 states exactly which parts of this design that build does and does not realise.

---

## 1. Goals and constraints

| Goal | Target |
| --- | --- |
| One operational surface | every open claim has an owner, a due state and an audit trail |
| Regulatory posture | GDPR / CCPA / DPDP aligned, HIPAA-capable for health lines, data residency selectable per region |
| Cost floor | **₹0 / $0** at MVP scale on free-forever tiers; paid only after documented thresholds |
| AI posture | local deterministic Beacon by default; no claim, reserve, settlement or payment decided by a model |
| Failure posture | no single write path can approve and pay the same claim; no audit gap |

Hard constraints carried from the PRD: no secrets in code, INR money, nine lifecycle stages, eight staff roles plus a policyholder portal, SAR/DPDP legal review still open.

---

## 2. Logical architecture

```mermaid
flowchart TB
  subgraph Clients
    W[Web SPA<br/>React 19 + Vite]
    M[Mobile browser<br/>same SPA, responsive]
    P[Policyholder portal<br/>same SPA, client role]
  end

  subgraph Edge
    CDN[CDN + WAF<br/>Vercel / Cloudflare]
  end

  subgraph App["API tier — modular monolith"]
    API[Express 5 / Node 20.19+<br/>REST /api]
    AUTH[Auth module<br/>session + RBAC]
    WF[Workflow engine<br/>state machine + guards]
    DOC[Documents module]
    MONEY[Money module<br/>reserve · approval · payment]
    AI[Beacon engine<br/>rules + local vision]
    AUDIT[Audit writer<br/>hash chain]
    JOBS[Scheduled jobs<br/>SLA · reminders · sweeps]
  end

  subgraph Data
    PG[(Neon PostgreSQL<br/>RLS · partitions · PITR)]
    OBJ[(Object storage<br/>R2 / S3 — write-once)]
    REDIS[(Upstash Redis<br/>rate limit · cache · locks)]
  end

  subgraph External
    MAIL[Resend — email]
    PAY[Payment portal adapter<br/>sandbox → live]
    OIDC[OIDC IdP — SSO/MFA]
    OBS[Sentry + Better Stack]
  end

  W --> CDN --> API
  M --> CDN
  P --> CDN
  API --> AUTH
  API --> WF
  API --> DOC
  API --> MONEY
  API --> AI
  API --> AUDIT
  JOBS --> WF
  API --> PG
  DOC --> OBJ
  API --> REDIS
  API --> MAIL
  MONEY --> PAY
  AUTH --> OIDC
  API --> OBS
  AUDIT --> PG
```

**Why a modular monolith, not microservices.** Claims work is transactional across modules (a settlement approval touches workflow, money, audit and tasks in one commit). Distributing that adds sagas without a scale need: 26 claims/day today, 2,000/day design ceiling, 50k/day with sharding. Modules communicate through service functions, not HTTP, and each has a documented public interface so any module can be extracted later behind the same contract (`shared/permissions.js`, `shared/workflow.js`).

---

## 3. Runtime topology

| Tier | Choice | Free tier | Scale-up trigger |
| --- | --- | --- | --- |
| Static SPA | Vercel Hobby or Cloudflare Pages | 100 GB transfer, 1M invocations (Vercel Hobby) | >100 GB/mo transfer or team features → Vercel Pro $20/mo |
| API | Vercel Functions (one Node function, sin1) **or** any Node host | 4 CPU-hrs + 1M invocations + 360 GB-hrs memory (Hobby) | sustained CPU >4 h/mo → Pro, or move to container (~$5–10/mo Fly/Render) |
| Database | Neon Postgres | 1 GB storage + 100 CU-hrs/project/mo, scale-to-zero after 5 min | >1 GB or >100 CU-hrs → Launch from $0.106/CU-hr + $0.35/GB-mo |
| Object storage | Cloudflare R2 (documents, exports) | 10 GB storage, Class A 1M/mo, egress free | >10 GB → $0.015/GB-mo |
| Cache / rate limit / locks | Upstash Redis | 10k commands/day | >10k/day → pay-as-you-go (~$0.20/100k) |
| Email | Resend | 3,000/mo, 100/day | >100/day or custom warm-up → Pro $20/mo |
| Scheduler | Vercel Cron (daily) + GitHub Actions cron (15-min) | included / 2,000 min/mo private | more frequent jobs → dedicated worker |
| AI | Beacon in-process | ₹0 per run | optional managed OCR/LLM — see §9 |
| Observability | Sentry free + Better Stack free | 5k errors/mo, 3 GB logs | >5k errors/mo → $26/mo |
| CI | GitHub Actions | 2,000 min/mo private repos | >2,000 min → $4/user/mo |
| Secrets | Host env vars + GitHub Environments (prod approvals) | included | → Vault/AWS Secrets Manager at multi-region (§8) |

**Region / residency.** Pick the region with the data: `sin1` (Mumbai/Singapore edge) for India–DPDP, `fra1` for EU–GDPR, `iad1` for US–CCPA. Vercel functions, Neon and R2 must all sit in the same jurisdiction; documents never cross regions except through an explicitly configured, audited replication path. A second region is a deployment, not a runtime failover, until the RTO target in §10 justifies it.

---

## 4. Data architecture

**Store.** Neon PostgreSQL 16+. UUID keys (`gen_random_uuid()`), `numeric(14,2)` money in INR, `timestamptz` everywhere, soft-delete only where law requires retention.

**Schema areas (50 tables).** identity/access (`users, roles, user_roles, user_attributes, authority_limits, consents`), policy (`policies, policy_snapshots, payee`), claim (`claims, claim_parties, claim_status_history, coverage_results, sla_clocks, closure_requests`), documents (`documents, document_versions, document_files, artifact_requirements`), work (`tasks, reviews, evaluations`), money (`reserves, payments, settlement_approval_steps, payment_attempts, payment_blocks, recoveries`), intelligence (`fraud_reason_codes, claim_fraud_flags, fraud_rings, ml_models, claim_anomaly_scores`), automation (`ai_runs, autopilot_actions, claim_reminders`), config (`segment_config`), integration (`claim_xref, source_precedence, integration_sync_runs`), audit (`audit_logs`, `notifications`).

**Integrity by database, not convention.**
- State changes only through `claims_enforce_status_rules` (transition exists, hold resumes only to held status, payment requires approval).
- `reserves` append-only; approved amount immutable; `audit_logs` hash-chained and append-only; decided reviews immutable.
- Separation of duties as triggers: preparer ≠ approver, issuer ≠ approver, bank-detail changer ≠ verifier, uploader ≠ reviewer.
- RLS on claim-scoped tables mirroring the API's `canSeeClaim` scope (adjuster = assigned, client = own, payment = payment stages).
- Four-eyes on `segment_config` (proposer ≠ approver), enforced by a check constraint over the proposal columns.

**Partitioning & retention.** `audit_logs` and `ai_runs` partitioned monthly, kept 3 months ahead; `document_files` lives in object storage with a DB reference only (the PRD's "store bytes in Postgres" is replaced here; it is a deliberate, documented deviation because 10 MB blobs in a 1 GB free database do not survive pilot). Retention clocks: claim file 7 years after closure (India), 6 years (EU where required), audit 7 years, marketing data until withdrawal + 30 days, CV/OCR derivatives 90 days.

**Backups.** Neon PITR (7 days on Free, 14+ on paid) tested monthly by restoring into a branch and running the smoke suite. RPO 5 min (PITR window), RTO 2 h (restore + deploy); quarterly game-day.

**Migrations.** Versioned SQL under `server/migrations`, applied under an advisory lock, forward-only, each with a documented rollback. Expand→migrate→contract for any column removal so a rolling deploy never reads a missing column.

---

## 5. API standards

- REST, JSON, base path `/api`; breaking changes go to `/api/v2` with v1 supported for 12 months. Every response carries `X-Request-Id`.
- **Pagination:** page/pageSize for UI lists; cursor (`?after=`) for audit and AI tables where offsets get expensive. Max pageSize 100.
- **Error model:** `{ "error": { "code", "message", "details"?, "requestId" } }`; codes are stable (`WORKFLOW_REJECTED`, `SEPARATION_OF_DUTIES`, `AUTHORITY_EXCEEDED`, `HOLD_ACTIVE`), messages are human and never leak stack traces.
- **Idempotency:** `Idempotency-Key` required on `POST /claims` and payment issuance; stored 24 h with the resulting resource id. Payment attempts are idempotent per attempt id.
- **Rate limits:** 20 sign-ins / 10 min / IP (implemented), 300 authenticated reads / min / user, 60 writes / min / user, uploads 20 / 10 min. `429` with `Retry-After`; limits enforced in Upstash for multi-instance accuracy.
- **Optimistic concurrency:** `If-Match`/`version` on evaluations, reserves and config; conflict returns `409 STALE_WRITE`.
- **Uploads:** pre-signed direct-to-object-storage PUT (max 10 MB, content-type sniffed server-side, SHA-256 recorded, malware scan async, write-once key). The reference build streams through the API because it has no object store.
- **Webhooks (outbound, phase 3):** HMAC-SHA256 signature, timestamp, 3 retries with exponential backoff and dead-letter table.
- **OpenAPI 3.1** is the contract ([openapi.yaml](./openapi.yaml)); generated clients and contract tests run in CI.

---

## 6. Scalability and fault tolerance

| Concern | Design |
| --- | --- |
| Horizontal scale | API is stateless (JWT + DB), autoscaled by the platform; Neon autoscaling up to 2 CU free / 16 CU paid |
| Connection storms | PgBouncer (Neon pooled endpoint) + per-instance pool cap 5; serverless functions never open unbounded pools |
| Hot partitions | monthly audit/AI partitions; claim queries always hit `(status, segment, status_entered_at)` and `(adjuster_id, status)` indexes |
| Sharding | not needed below 50k claims/day. Then: hash `client_id` into 16 logical shards (consistent hashing on a versioned ring so resizing moves 1/N keys), one schema per shard, cross-shard reads only in Compliance/analytics via a read model |
| Service discovery | managed by the platform (Vercel routing, Neon DNS). No self-hosted registry until a second runtime service exists |
| Circuit breaker | adapter calls (payment portal, email, IdP) wrapped in a 3-state breaker: open after 5 failures/30 s, half-open probe after 30 s, fallback = queue + user-visible "retry later" |
| Retries | idempotent writes only; exponential backoff with jitter, 3 attempts; job retries capped and alerted |
| Timeouts | DB statement 5 s, adapter 8 s, AI (model providers) 30 s, upload scan 60 s async |
| Bulkheads | document scanning and Auto-Pilot sweep run as separate invocations with their own concurrency cap so a slow OCR job cannot starve claim reads |
| Feature flags | `AI_AUTOPILOT_ENABLED`, per-stage STP flags, `PAYMENTS_LIVE`, `SSO_ENFORCED` — read at request time, change audited |
| Graceful degradation | DB read failure → cached dashboard (60 s) + banner; AI failure → task stays with a person; email failure → in-app notification still delivered |
| Consistent hashing | used only for cache keys and shard assignment; document keys are content-addressed (`sha256`) so dedupe and forensics survive re-sharding |

**Design ceiling (documented, not yet load-tested):** 50k claims/day, 200 req/s sustained, p95 read 250 ms, p95 write 600 ms, 400 concurrent staff sessions.

---

## 7. Security architecture

- **Identity:** OIDC SSO with MFA (phishing-resistant for privileged roles) via the IdP's free tier (e.g. Auth0/Entra free tiers, or Cloudflare Access for staff). Client portal: email one-time code with device binding. Session = httpOnly, Secure, SameSite=Lax cookie holding a short-lived access token + rotating refresh token; no tokens in `localStorage`. The reference build uses a bearer token in session storage and says so in the UI.
- **Authorization:** one permission map (`server/src/rbac.js`) enforced server-side; role + claim scope + monetary authority + conflict of interest. RLS is the second layer; triggers are the third.
- **Browser:** strict CSP (`default-src 'self'`, no inline script; fonts self-hosted in production), HSTS, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera except the portal uploader. Helmet is already on.
- **Input:** Zod on every body/query; parameterised SQL only; table allow-list in the query builder; upload content sniffing (never extension trust); image metadata stripped before storage.
- **Data:** TLS 1.2+ in transit (DB `sslmode=require`), AES-256-GCM field encryption with a KMS-held key for bank details and contacts, HMAC for duplicate matching (no plaintext account numbers), Aadhaar-like values masked before OCR text is stored, prompts treat documents as untrusted data.
- **AI safety:** JSON-schema validated output; agent output that recommends approving/denying/paying/holding is discarded; agents call no approval endpoint; every run stores input hash, version, confidence and human decision.
- **Supply chain:** lockfile committed, `npm audit` + Dependabot in CI, SBOM per release, no postinstall scripts from new deps without review.
- **Assurance:** threat model (STRIDE) per module, pen test before real data, quarterly access review, annual DR test.

---

## 8. Secrets and environment separation

Full detail in [SECRETS-AND-ENVIRONMENTS.md](./SECRETS-AND-ENVIRONMENTS.md). Summary:

| Environment | Data | Secrets source | Who can deploy |
| --- | --- | --- | --- |
| Local dev | seeded fake data only | `.env` (git-ignored) or ephemeral per-boot generated values | anyone |
| Preview | anonymised fixture DB branch | platform preview env vars, read-only scopes | PR authors |
| Staging | masked production copy, no real bank data | GitHub Environment `staging` (required reviewers) | release manager |
| Production | live | GitHub Environment `production` + host secret store, 2-person approval | release manager + on-call |

Rules: no secret in code, config, tests, fixtures, logs or error bodies; secrets injected at runtime; rotation ≤ 90 days; field-encryption key rotation via key-id prefix and lazy re-encryption; a leaked-secret runbook (revoke → rotate → audit query → notify) exists and is rehearsed.

---

## 9. Observability and SLOs

| Signal | Implementation |
| --- | --- |
| Logs | structured JSON, request id, claim id, actor role; **never** prompts, document text or bank data; 30-day retention |
| Metrics | RED per route, workflow transition counters, SLA breach gauge, AI acceptance ratio, Auto-Pilot STP rate, queue depth |
| Traces | OpenTelemetry to the free-tier collector once a second service exists; request id propagation already in place |
| Alerts | p95 latency > 1 s (5 min), 5xx > 1% (5 min), SLA breach count > 10/day, audit chain verification failure (**page immediately**), payment adapter breaker open, cron job failure, DB storage > 80% |
| SLOs | availability 99.9% monthly; p95 claim read 250 ms; p95 write 600 ms; every status change audited 100%; zero unattributed payments |

Error budget policy: at 50% burn, feature work pauses for reliability; at 100%, only fixes ship until the budget recovers.

---

## 10. Environments, CI/CD, DR

- **Branches:** trunk-based, short-lived branches, preview deploy per PR with its own Neon branch.
- **Pipeline:** lint → typecheck → unit → integration (real Postgres) → build → OpenAPI contract test → migration dry-run → deploy preview → smoke → manual approval → production. Rollback = redeploy previous immutable build; migrations are forward-only, so rollback uses a tested down-migration or a compensating release.
- **Backups/DR:** PITR, monthly restore drill, quarterly region-restore drill; RPO 5 min, RTO 2 h. Runbooks: DB down, payment adapter down, audit chain broken, secret leak, mass document upload, incorrect Auto-Pilot action (reversal procedure).

---

## 11. Decision log (ADR summary)

| # | Decision | Rationale | Revisit when |
| --- | --- | --- | --- |
| 1 | Modular monolith over microservices | transactional integrity across workflow/money/audit | >50k claims/day or team >12 engineers |
| 2 | Postgres-only (no separate queue) initially | jobs are low volume; `SELECT … FOR UPDATE SKIP LOCKED` is enough | >100 jobs/s or long OCR fan-out |
| 3 | Documents in object storage, not DB blobs | free-tier DB is 1 GB; 10 MB files would exhaust it | never |
| 4 | Local Beacon AI as default | zero marginal cost, deterministic, auditable | handwriting/arbitrary fonts at volume |
| 5 | REST + OpenAPI over GraphQL | cacheable, simple RBAC, no query-cost attacks | read-model needs from 3+ clients |
| 6 | In-memory store in the reference build | zero-setup demo; hides no contract | immediately for any real data |

---

## 12. What this repository implements vs the target

**Implemented (run it with `npm run dev`):** RBAC across 8 staff roles + client; workflow with guards, reasons and hold/resume; claim workspace with documents, evaluation, reserve, approvals, payee, payments, closure; Beacon agents and Auto-Pilot sweep with guardrails; queues, tasks, automation console, payments register, customers/DSR export, audit log with live hash-chain verification, admin users/permissions/segment config with four-eyes, integration history, reports, policyholder portal with FNOL wizard and consent management; rate-limited sign-in, Helmet, CORS allow-list, Zod validation, field-level AES-GCM helpers, request ids, error envelope, idempotency key on FNOL.

**Not implemented (documented deliberately):** PostgreSQL/RLS/triggers (the store is in-memory; the migration path is in [IMPLEMENTATION-PLAN.md](./IMPLEMENTATION-PLAN.md) phase 0), object storage and malware scan, SSO/MFA, real email/SMS/push, real payment adapter, PWA/offline capture, managed OCR, OpenTelemetry export, load and pen tests. The reference build is a **behavioural and API contract reference**, not a production deployment.
