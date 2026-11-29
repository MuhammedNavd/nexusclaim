# Secrets management and environment separation

**Rule zero:** no secret, key, token, connection string or credential is ever written into code, configuration files, fixtures, tests, logs, error responses or the repository. `.env.example` documents names only, with empty values.

---

## 1. What counts as a secret

| Secret | Used by | Scope | Rotation |
| --- | --- | --- | --- |
| `JWT_SECRET` | session signing (HS256) | per environment | 90 days (invalidates sessions) |
| `FIELD_ENCRYPTION_KEY` | AES-256-GCM for bank details/contacts | per environment, versioned with `key-id` prefix | 180 days, lazy re-encryption |
| `DATABASE_URL` | Postgres connection (TLS) | per environment | on staff change / 90 days |
| `CRON_SECRET` | protects `/internal/cron/jobs` | per environment | 90 days |
| `MAIL_API_KEY` | Resend/SES | per environment | 90 days |
| `PAYMENT_API_KEY` / `PAYMENT_WEBHOOK_SECRET` | payment adapter | production only | 90 days |
| `OIDC_CLIENT_SECRET` | SSO | per environment | 180 days |
| `SENTRY_DSN` | error reporting (not sensitive, still non-public config) | per environment | n/a |
| `AI_API_KEY` (optional) | Ollama/Anthropic provider | only if enabled | 90 days |

---

## 2. Where each environment gets its secrets

| Environment | Data | Source of secrets | Access | Notes |
| --- | --- | --- | --- | --- |
| **Local dev** | seeded fake data only | `server/.env` (git-ignored), copied from `.env.example`; if absent, the server generates **ephemeral** per-boot values and warns | every developer | Sessions reset on restart; no real data, ever |
| **Preview (per PR)** | anonymised fixture branch | host preview env vars with read-only scopes; secrets scoped to the preview project | PR author + reviewers | No production database, no production mail |
| **Staging** | masked copy, no real bank details | GitHub Environment `staging` + host secret store; required reviewers | release manager | Same code path as production |
| **Production** | live | GitHub Environment `production` (2 approvers) → host secret store (Vercel encrypted env / Cloudflare Secrets / AWS Secrets Manager at scale) | release manager + on-call break-glass | No secret is ever printed in CI logs |

The application reads configuration **only** through `server/src/env.js`, which:
- refuses to boot in production when a required secret is missing or shorter than 24 characters,
- generates ephemeral development values otherwise and logs a warning (never a value),
- exposes typed, named settings so no module reaches into `process.env` directly.

---

## 3. Injection, not storage

- **Build time:** none. The SPA receives no secrets; the only build-time public values are the API base URL and the environment name.
- **Runtime:** the platform injects variables into the process. Nothing is baked into the bundle or the container image.
- **CI:** secrets come from GitHub Environments. Fork PRs never receive them; preview deployments use a separate, restricted set.
- **Database credentials:** separate roles per environment — `app_rw` (runtime, no DDL), `migrator` (DDL, used only by the migration job), `readonly` (analytics). No shared superuser.
- **Field encryption:** the key never reaches the browser; encryption and decryption happen server-side only. A `key-id` prefix allows rotation without a downtime window.

---

## 4. Dev ergonomics without leaking

```bash
# generate strong values locally
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# create your local env (git-ignored)
cp .env.example server/.env
# paste the generated values; never commit this file
```

If a developer skips this step, the API still starts with ephemeral values — a deliberate trade-off so the demo is zero-config, documented in the login screen because sessions do not survive a restart.

---

## 5. Rotation and incident response

**Scheduled rotation:** generate new value → write to the secret store → deploy (rolling) → revoke the old value after the propagation window. For `FIELD_ENCRYPTION_KEY`, keep the previous key decryptable while a background job re-encrypts, then remove it.

**Leaked secret runbook:**
1. Revoke/rotate immediately (assume compromise).
2. Invalidate sessions (`JWT_SECRET`) or affected tokens.
3. Query audit logs for use of the credential in the exposure window.
4. Assess data exposure; trigger the [breach process](./COMPLIANCE.md#9-breach-response-72-hour) if personal data may be affected.
5. Remove the secret from history where feasible (BFG/filter-repo) and force-rotate anything that touched it.
6. Post-mortem within 5 days; add a detection rule.

**Never:** commit `.env`, paste secrets into chat/tickets, put keys in `NEXT_PUBLIC_*`/`VITE_*`, log request bodies, or use the production database from a laptop.

---

## 6. Platform setup checklist

- [ ] GitHub repo → Settings → Environments: `staging`, `production` with required reviewers.
- [ ] Branch protection on `main`: PR + 1 review + CI green + no force-push.
- [ ] Host project: separate dev/preview/prod projects; production env vars marked "sensitive".
- [ ] Neon: separate projects per environment; pooled connection string; `sslmode=require`.
- [ ] Runtime DB role has no DDL; migrations run from CI with the migrator role.
- [ ] Alert on repeated `401`/`403` spikes and on `LOGIN_FAILED` bursts.
- [ ] Dependency and secret scanning enabled (Dependabot + provider secret scanning).
- [ ] `.gitignore` covers `.env*` except `.env.example` (already in this repo).
