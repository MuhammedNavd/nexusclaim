# Code review — NexusClaim reference implementation

**Date:** 29 November 2026 · **Scope:** `server/src`, `web/src`, deployment configuration, scripts · **Reviewer:** Forward Deployed Engineer

Two kinds of findings are recorded here: defects found and **fixed** in this pass, and risks that are **accepted deliberately** for a reference build (each with the production remedy already specified in `docs/ARCHITECTURE.md` or `docs/IMPLEMENTATION-PLAN.md`).

Severity: **S1** breaks the app or leaks data · **S2** wrong result, poor resilience or misleading UI · **S3** maintainability/hardening.

---

## 1. Fixed in this pass

| # | Sev | Area | Finding | Fix |
| --- | --- | --- | --- | --- |
| 1 | S1 | `server/src/routes.js` `maskFor()` | The role mask deleted `aiRuns` for **every** role, while `ClaimWorkspace` did `claim.aiRuns.filter(...)`. Opening any claim white-screened the tab (`TypeError: Cannot read properties of undefined`). | The mask now strips AI runs only where the role must not see them (`CLIENT`, `DATA_ENGINEER`); the page also defaults with `claim.aiRuns ?? []` so a future masking change degrades instead of crashing. |
| 2 | S1 | `web/src/App.tsx` | A render exception anywhere unmounted the tree and left a blank page with no message, no retry and no diagnostics. | `ErrorBoundary` wraps the routes: explained screen, error text, technical detail, reload and a way back. The crash is also reported through the global channel. |
| 3 | S2 | `web/src/lib/api.ts` | `JSON.parse(text)` ran on every response. A proxy/HTML error page (502, auth wall) threw `SyntaxError: Unexpected token '<'` instead of a `ApiError`, so every screen showed a generic failure with no status and no request ID. | Body parsing is guarded; a non-JSON response becomes `ApiError(…, 'NON_JSON_RESPONSE')` and is surfaced in the pop-up. |
| 4 | S2 | `web/src/lib/api.ts` | A dead API (offline, server restarting) produced an unhandled `TypeError: Failed to fetch` inside fire-and-forget effects — silent in the UI, noisy in the console. | Network failures raise `ApiError(0, 'NETWORK_ERROR')` with an actionable message and are reported once. |
| 5 | S2 | `server/src/index.js` | Only synchronous throws reached the error middleware. A rejected promise outside a request (autopilot sweep, cron hook) killed the process with an opaque stack. | `unhandledRejection` is recorded and logged without killing the process; `uncaughtException` is recorded and shuts down cleanly after closing the listener. |
| 6 | S2 | `server/src/app.js` | `body-parser` failures (malformed JSON, >1 MB payload) carried no `status`, so they surfaced as **500** and were masked as "Something went wrong" — a client error reported as a server fault. | The error filter normalises `entity.parse.failed` → 400 `INVALID_JSON`, `entity.too.large` → 413 `PAYLOAD_TOO_LARGE`, `ZodError` → 400 `VALIDATION_ERROR`. |
| 7 | S2 | `web/src/pages/ClaimWorkspace.tsx`, `web/src/lib/api.ts` | The Data Engineer mask returns `{id, name, status}` per document and `{verified}` for the payee, but the workspace rendered `undefined KB`, `OCR NaN%` and `payee · ` for that role. | `DocumentRow`/`payee` types now model the masked shape; the UI renders only fields the role received and states "Content restricted to your role". |
| 8 | S3 | `server/src/index.js` | The Express app was built inside the bootstrap file, so the same app could not be reused by a serverless entry point without copy-paste drift. | `server/src/app.js` exports `createApp()`; `index.js` and `api/index.js` (Vercel) both use it. |
| 9 | S3 | Repo root | No deployment target was defined; `vercel.json` and a serverless entry point were missing. | Added `vercel.json` (static SPA + `api/index.js` function, SPA fallback) and `api/index.js` (lazy app init, URL normalisation, JSON bootstrap error). |
| 10 | S2 | `web/src/lib/report.ts`, `web/src/lib/api.ts`, `web/src/pages/*` | **Double pop-ups.** Every failure a screen already explained inline was also raised as a global pop-up: a wrong password showed the form banner *and* an identical `INVALID_CREDENTIALS` card; a failed page load showed the notice *and* the toast. | `withInlineErrors()` marks the work whose screen renders its own banner (sign-in, page loads, workspace actions); the report channel suppresses repeats of the same failure within 3 s; a reported `ApiError` is flagged so the `unhandledrejection` handler cannot report it twice. |
| 11 | S2 | `vercel.json` | The first production build failed with exit 127 (`tsc: command not found`) because the project sets `NODE_ENV=production`, which makes `npm install` skip devDependencies — TypeScript and Vite were never installed. | Install command is now `npm install --include=dev`; the rebuild succeeded and was promoted to `https://nexusclaim.vercel.app`. |

---

## 2. Global error handling — what now exists

**Server (one filter, one envelope).** `createApp()` ends with a 4-argument error middleware. Express 5 forwards rejected promises to it automatically, so no route needs a `try/catch` to stay alive. It:

1. normalises the failure (`normaliseError`) to `{ status, code, message, details }`;
2. records it in a bounded 100-entry ring buffer (`recordError`) with method, path, actor, request ID — **never** a body, token or bank detail;
3. logs 5xx with the request ID, and returns `{ error: { code, message, details, requestId } }`;
4. masks internal messages for 5xx so stack traces never reach a browser.

**Client (one channel, one pop-up).** `web/src/lib/report.ts` is a framework-free bus. Three producers publish to it:

- the API client (any non-401 failure, with code/status/request ID);
- `window.onerror` and `unhandledrejection` (runtime failures outside React);
- the `ErrorBoundary` (render crashes).

`<ErrorToaster>` subscribes and shows up to three dismissible pop-ups (10 s auto-dismiss, duplicate-suppressed, `role="alert"`, bottom-right on desktop and clear of the mobile tab bar). Each report is forwarded to `POST /api/errors/client` (rate limited, 60/min/IP) so the operator sees the user's view.

**One surface per failure.** A screen that can explain a failure next to the control (the sign-in form, a page-level notice, a workspace action) marks that call with `withInlineErrors()`; the channel then records and forwards the error but shows no pop-up. Everything else — runtime errors, uncaught rejections, render crashes, actions on screens with no inline surface — still pops up. `reportAppError` also drops a repeat of the same failure within 3 s (two loaders, a rethrow, a double-invoked effect), so one fault never stacks two identical cards.

**Operator view.** `GET /api/errors/recent` (permission `audit:read`) and **Administration → System → Recent application errors** list time, source (server/client), code, message, route and request ID, with a total count since start.

**Verification:** signed in as Data Engineer and opened `/claims/missing-claim-id`. The page showed "Claim not found" with a single pop-up `Request failed · Claim not found · NOT_FOUND · HTTP 404 · req 0708d5dc`. Compliance's admin console then listed the same client-reported error with its route. After the dedupe fix, a rejected sign-in renders **one** inline banner and **zero** pop-ups (`0 [role="alert"]`), while a forced unhandled rejection still raises exactly one `Application error` pop-up.

---

## 3. Accepted risks (documented, not hidden)

| Sev | Finding | Why it is acceptable here | Production remedy |
| --- | --- | --- | --- |
| S1 | **In-memory store.** Every claim, task and audit entry is rebuilt on restart; no transactions, no row locks, no RLS. | Zero-setup demo; the seed is deterministic so the demo always presents the same 26 claims. | Phase 0: PostgreSQL + migrations + RLS/triggers (`docs/ARCHITECTURE.md` §4). On serverless hosting, state also resets per cold start — treat the Vercel build as a UI demo. |
| S1 | **Bearer token in `sessionStorage`.** Readable by any script that achieves XSS. | No `dangerouslySetInnerHTML`, no `eval`, React escapes all interpolation, helmet is on. | Production: httpOnly + `SameSite=Lax` cookie with rotating refresh, CSP, OIDC SSO + MFA (already specified). |
| S2 | **Uploads store metadata only** (name, artifact, size); no bytes, no malware scan. | Keeps the demo free of object storage and secrets. | Signed direct-to-R2 uploads, ClamAV/Cloudmersive scan, SHA-256 write-once, 10 MB cap. |
| S2 | **Payments, email and SMS are simulated** (`SIM-…`, console adapter). | No payment credentials, no PII leaves the machine. | Real PSP/aggregator sandbox behind the same interface, webhook reconciliation, idempotency keys already present. |
| S2 | **Rate limiting covers sign-in and client error reports only.** | The demo has no abusive surface; every state change is authenticated and audited. | Per-route and per-principal limits at the edge plus Redis counters. |
| S2 | **Error registry is in memory and records 4xx as well as 5xx.** Expected denials (403/404) can fill the 100-slot buffer quickly. | Useful in a review: it shows exactly what a user was refused. | Ship to Sentry/OTel; keep 4xx as metrics, not incidents. |
| S3 | **No automated unit/integration suite.** | `npm run smoke` covers 14 contract checks; the role matrix was exercised manually. | Phase 2: Vitest + Supertest for workflow guards and SoD, Playwright for the three critical journeys. |
| S3 | **Dependencies are unpinned (caret ranges), no lockfile audit in CI.** | Fast iteration on a reference build. | `npm ci`, Dependabot, `npm audit --omit=dev` gate. |
| S3 | **Single-tenant assumption; no i18n; INR-only formatting.** | Matches the PRD's launch market. | Tenant column + RLS, `Intl` locale from profile, message catalogue. |

---

## 4. Security review of the paths that matter

| Check | Result |
| --- | --- |
| Authentication | scrypt (N=16384 default, 64-byte derived key, per-user salt), `timingSafeEqual` comparison, 20 attempts / 10 min / IP on sign-in. |
| Session | HS256 JWT, issuer + audience validated, 8-hour TTL, `sub` re-resolved against the user record on every request (a disabled user loses access immediately). |
| Authorization | One permission map (`rbac.js`) enforced by middleware; claim-level scope (`canSeeClaim`) applied to list, detail, queues and transitions; separation of duties re-checked at the money transitions. |
| Data minimisation | `maskFor()` per role; client never receives fraud score, notes, authority limits or AI runs; Data Engineer receives headers only. Verified by payload inspection for all nine accounts. |
| Injection | Every body and query is Zod-parsed; the store is in-memory (no SQL to inject). Production schema uses bound parameters. |
| Transport/headers | Helmet on, `x-powered-by` off, CORS allow-list from `APP_ORIGIN`, 1 MB JSON cap, `X-Request-Id` echoed. |
| Secrets | No default secret in code: production refuses to boot without `JWT_SECRET`/`FIELD_ENCRYPTION_KEY` (≥24 chars); development generates ephemeral values and warns. `.env` is git-ignored; `.env.example` carries names only. |
| Audit | Hash-chained append-only log with a live `verify` endpoint; every state change records actor, role, entity, diff and request ID. |
| Error surface | 5xx messages masked; stack traces never serialised to the client; the error registry stores no request bodies. |

---

## 5. Quality notes

- **One source of truth per concern.** Statuses/transitions live in `workflow.js`, permissions in `rbac.js`, configuration in `env.js`, formatting in `lib/format.ts`. The UI reads permission strings; it never re-implements a rule.
- **Guards explain themselves.** `nextSteps` returns `{ allowed, reason }` so a disabled button always states the blocking rule instead of failing after a click.
- **Duplicate logic to watch.** `Payments.tsx` re-derives the register from claim details (N+1 requests). Acceptable at 26 claims; add `GET /payments` with paging before volume grows.
- **Dead parameter.** `actors()` in `routes.js` ignores its `claimId` argument and returns every staff user — harmless today, misleading tomorrow.
- **Magic numbers.** Authority limits and Auto-Pilot STP ceilings are literals in `routes.js`/`beacon.js` while SLA config is data-driven. Move both into `config` in the same phase as Postgres.

---

## 6. Recommended next actions (in order)

1. **PostgreSQL + RLS + migrations** — the only change that turns this from a demo into a system of record. Effort: 2–3 weeks with a backend engineer.
2. **SSO + MFA + httpOnly cookie sessions** — blocks enterprise procurement and is the largest remaining security gap. Effort: 1 week.
3. **Object storage for documents** (signed URLs, virus scan, hashes). Effort: 1 week.
4. **Observability**: export the error registry to Sentry/OTel, add SLO alerts on 5xx rate and audit-chain failures. Effort: 3 days.
5. **Test pyramid**: Vitest/Supertest on workflow, SoD and authority; Playwright on FNOL → paid → closed. Effort: 2 weeks, pays for itself on the first UAT.
