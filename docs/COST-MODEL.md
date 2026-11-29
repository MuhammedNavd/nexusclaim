# Cost model — free tiers first, paid only past documented thresholds

Prices checked **29 Nov 2026** and quoted in USD unless noted. They are estimates for planning, not quotes; confirm current rates with each provider before contracting.

**Design workload used for estimates:** 10 staff, 2,000 policyholders, 300 new claims/month (≈10/day), 5 documents per claim at 2 MB, ~20,000 API requests/day, ~1,500 emails/month, ~2,000 AI runs/month on Beacon (local, ₹0).

---

## 1. Component-by-component

| Component | Free-forever allowance | What consumes it here | When cost starts | Est. cost after that |
| --- | --- | --- | --- | --- |
| **Vercel Hobby** (SPA + API) | 100 GB fast data transfer, 1M function invocations, 4 CPU-hrs active, 360 GB-hrs provisioned memory, 1M CDN requests, 100k config reads | ~6 GB transfer, ~600k invocations, ~3.5 CPU-hrs/mo | sustained CPU > 4 h/mo, > 1M invocations, > 100 GB transfer, or team/commercial terms | Pro **$20/mo** per member (Hobby is for non-commercial use; an insurer must be on Pro/Enterprise) |
| **Neon Free** (Postgres) | 1 GB storage per project (20 GB total), 100 CU-hrs/project/mo, 100 projects, scale-to-zero after 5 min, 10 branches | ~20 MB DB + 3 months of partitions; low compute hours | > 1 GB storage or > 100 CU-hrs/mo (≈ 0.14 CU always-on) | Launch: **$0.106/CU-hr** + **$0.35/GB-month**; a small always-on 0.25 CU instance ≈ **$19/mo** + storage |
| **Cloudflare R2** (documents) | 10 GB storage, 1M Class A ops/mo, 10M Class B, **zero egress** | 300 claims × 5 × 2 MB ≈ 3 GB/mo, ~4 GB hot tier with retention | > 10 GB stored | **$0.015/GB-month**, Class A $4.50/M |
| **Upstash Redis** | 10k commands/day | rate limiting + dashboard cache ≈ 2–4k/day | > 10k commands/day | pay-as-you-go ≈ **$0.20 per 100k** commands |
| **Resend** | 3,000 emails/mo, 100/day, 3 domains | ~1,500/mo | > 100/day or > 3,000/mo | Pro **$20/mo** for 50k |
| **GitHub Actions** | 2,000 min/mo private | CI ≈ 300 min/mo | > 2,000 min | **$4/user/mo** (Team) |
| **Sentry** | 5k errors/mo, 1 project | low | > 5k errors | Team ≈ **$26/mo** |
| **Better Stack** (uptime/logs, optional) | 10 monitors, 1 GB logs | small | > 1 GB logs | ≈ **$10/mo** |
| **Beacon AI** | self-hosted rules + local vision | 2,000 runs/mo | never | **₹0** — no per-run cost |
| **IdP** (SSO/MFA) | Auth0/Entra/CF Access free tiers (≈ 10k MAU or 50 users) | 10 staff + portal clients | > free MAU or advanced MFA policies | ≈ **$0.02–0.05/MAU** or per-seat |
| **Payment portal adapter** | sandbox free | simulated in the reference build | live rails | contract-dependent (bank/PSP fees) |
| **Domain + TLS** | — | 1 domain | always | **~$12–20/year** |

**Total at MVP on free tiers: $0/month** plus the domain. The realistic insurer minimum is Vercel Pro + Neon Launch + a domain ≈ **$40–60/month**, because Hobby terms exclude commercial use and a live claims workload should not sit on a 1 GB database.

---

## 2. Cost scenarios

| Scenario | Load | Monthly estimate | Notes |
| --- | --- | --- | --- |
| **Pilot / demo** | 1 tenant, seeded data, 10 staff | **$0** | free tiers, Beacon only, console email |
| **Controlled production** | 300 claims/mo, 2k clients, real email, SSO | **$40–70** | Vercel Pro $20, Neon Launch ~$20–30, domain, others free |
| **Growth** | 3,000 claims/mo, 25k clients, 200 GB documents | **$120–220** | Neon compute + 200 GB R2 (~$3) + Resend Pro $20 + Sentry $26 + IdP |
| **Scale** | 50k claims/mo, multi-region | **$600–1,500** | separate regions, read replica, dedicated worker, log volume, pen test amortised |

---

## 3. Where costs actually begin (watch list)

1. **Serverless active CPU** — cheapest to exceed. Heavy PDF/OCR work must not run inside a request; move it to an async worker before CPU climbs.
2. **Neon compute hours** — an always-on connection pattern defeats scale-to-zero. Use the pooled endpoint and short transactions; budget CU-hours monthly.
3. **Database size** — the free plan is 1 GB. Documents in object storage (not Postgres) keeps the DB small; audit/AI partitions are pruned monthly.
4. **Email** — reminders can multiply. Batch and dedupe; the free tier caps at 100/day.
5. **Managed OCR / LLM** — the only genuinely variable AI cost. Off by default; if enabled, cap per-claim runs and set a monthly budget alert. At $0.001–0.01 per page, 15k pages/mo ≈ **$15–150**.
6. **Log/metric overage** — never log document text or prompts; sample verbose logs in production.
7. **Commercial licence terms** — free hosting tiers are often non-commercial. Budget Pro from day one for a real insurer.

---

## 4. Guardrails

- Set provider budget alerts at 50% and 80% of the expected monthly number.
- Tag every resource with `env`, `tenant`, `owner`.
- Review the bill against the KPI dashboard monthly; cost per claim is a tracked metric (target < ₹5 infra cost per claim at growth).
- Keep the AI provider switchable: Beacon (₹0) → local Ollama (hardware cost only) → managed LLM (per-token). The agent contract does not change, so the choice is an environment variable, not a rewrite.

---

## 5. Free-tier risks (ranked)

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Database pause / scale-to-zero | first request after idle is slow | health-check warm-up, retry with backoff, pooled connections |
| Storage cap reached silently | uploads fail | usage alert at 70%, object-storage lifecycle, archive closed claims |
| Email daily cap | reminders delayed | queue with retry after midnight UTC, in-app fallback |
| Function duration/CPU cap | OCR timeouts | async scan, chunking, move to worker |
| Provider free-tier change | cost surprise | abstracted adapters, monthly cost review, documented exit path |
