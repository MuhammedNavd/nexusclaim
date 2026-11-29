/**
 * Lightweight API smoke check used by `npm run smoke`.
 * It exercises auth, RBAC, the dashboard aggregate, a workflow transition,
 * auto-pilot and the audit hash chain against a running API.
 */
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:8787/api';

const call = async (path, { token, method = 'GET', body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function waitForApi() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const res = await call('/health');
      if (res.status === 200) return true;
    } catch {
      // API not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

const up = await waitForApi();
check('health endpoint reachable', up);
if (!up) process.exit(1);

const login = await call('/auth/login', {
  method: 'POST',
  body: { email: 'aisha.rahman@harborpoint.example', password: 'Nexus@2026' },
});
check('claims ops manager can sign in', login.status === 200 && login.body.user.role === 'CLAIMS_OPS_MANAGER');
const token = login.body?.token;

const badLogin = await call('/auth/login', { method: 'POST', body: { email: 'aisha.rahman@harborpoint.example', password: 'wrong-password' } });
check('wrong password is rejected', badLogin.status === 401);

const anonymous = await call('/claims');
check('unauthenticated claim access is 401', anonymous.status === 401);

const dashboard = await call('/dashboard', { token });
check('dashboard aggregates load', dashboard.status === 200 && dashboard.body.kpis.totalClaims > 20, `${dashboard.body?.kpis?.totalClaims} claims`);

const claims = await call('/claims?pageSize=100', { token });
check('claim list is scoped and paginated', claims.status === 200 && claims.body.data.length > 0, `${claims.body?.total} visible`);

const claimId = claims.body.data.find((c) => c.status === 'DOCUMENT_REVIEW')?.id ?? claims.body.data[0].id;
const detail = await call(`/claims/${claimId}`, { token });
check('claim workspace payload includes guards, SLA and audit trail', detail.status === 200 && Array.isArray(detail.body.nextSteps) && Array.isArray(detail.body.timeline));

const reserved = await call(`/claims/${claimId}/transitions`, { method: 'POST', token, body: { to: 'PAID' } });
check('illegal transition is rejected by the state machine', reserved.status === 422, reserved.body?.error?.code);

const adjusterLogin = await call('/auth/login', { method: 'POST', body: { email: 'priya.nair@harborpoint.example', password: 'Nexus@2026' } });
const adjuster = adjusterLogin.body?.token;
const forbidden = await call('/admin/users', { token: adjuster });
check('RBAC blocks a role without permission', forbidden.status === 403, forbidden.body?.error?.code);

const clientLogin = await call('/auth/login', { method: 'POST', body: { email: (await call('/auth/demo-accounts')).body.accounts.at(-1).email, password: 'Nexus@2026' } });
check('policyholder can sign in', clientLogin.status === 200 && clientLogin.body.user.role === 'CLIENT');

const clientClaims = await call('/claims', { token: clientLogin.body.token });
const foreign = clientClaims.body.data.every((row) => row.clientId === clientLogin.body.user.id);
check('policyholder sees only their own claims', foreign, `${clientClaims.body.data.length} own claims`);

const sweep = await call('/automation/autopilot/run', { method: 'POST', token, body: {} });
check('auto-pilot sweep runs', sweep.status === 200 && typeof sweep.body.result?.escalated === 'number');

const managerLogin = await call('/auth/login', { method: 'POST', body: { email: 'daniel.okafor@harborpoint.example', password: 'Nexus@2026' } });
const manager = managerLogin.body?.token;
const audit = await call('/audit-logs/verify', { token: manager });
check('audit hash chain verifies', audit.status === 200 && audit.body.valid === true, `${audit.body?.entries} entries`);

const auditAdjuster = await call('/audit-logs', { token: adjuster });
check('audit log requires the audit permission', auditAdjuster.status === 403);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
process.exit(failed.length ? 1 : 0);
