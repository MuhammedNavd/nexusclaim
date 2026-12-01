import { Router } from 'express';
import { z } from 'zod';
import { randomUUID, createHash } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { env } from './env.js';
import { getDb, appendAudit } from './store.js';
import { can, canSeeClaim, permissionsFor, ROLES, PERMISSIONS, separationOfDuties } from './rbac.js';
import { STATUS, STAGES, availableTransitions, applyTransition, stageProgress } from './workflow.js';
import { runAgent, agentCatalogue, autopilotSweep, autopilotSummary } from './beacon.js';
import { bearer, verifyToken, issueToken, verifyPassword, hashPassword } from './auth.js';
import { endOtherSessions, endSession, listUserSessions, startSession, verifySession } from './sessions.js';
import { recentErrors, errorStats, recordError } from './errors.js';
import { databaseEnabled, databaseStats } from './db.js';
import { analyseDocument, MAX_DOCUMENT_BYTES, renderDemoDocument } from './documents.js';

export const api = Router();

/* ────────────────────────── infrastructure helpers ───────────────────────── */

const db = () => getDb();

const fail = (status, code, message, details) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.details = details;
  return err;
};

/** JSON-safe view of a document: the stored bytes stay server-side. */
const publicDoc = (doc) => {
  const { contentBase64, ...rest } = doc;
  return rest;
};

/** Fan a notification out to the people who must act on it. */
function notify(userIds, { title, body, claimId = null, tone = 'violet', excludeUserId = null } = {}) {
  const at = new Date().toISOString();
  [...new Set(userIds.filter((id) => id && id !== excludeUserId))].forEach((userId) => {
    db().notifications.push({ id: randomUUID(), userId, title, body, claimId, tone, read: false, at });
  });
}

function audit(req, { action, entity, entityId, diff, actorType = 'USER' }) {
  appendAudit(db(), {
    actor: req.user?.name ?? 'System',
    actorType,
    role: req.user?.role ?? null,
    action,
    entity,
    entityId,
    requestId: req.id,
    diff,
  });
}

export async function authenticate(req, _res, next) {
  try {
    const token = bearer(req);
    if (!token) throw fail(401, 'UNAUTHENTICATED', 'A bearer token is required');
    const payload = await verifyToken(token);
    const user = db().users.find((u) => u.id === payload.sub);
    if (!user || !user.active) throw fail(401, 'UNAUTHENTICATED', 'Session is no longer valid');
    // A valid signature is not enough: the session must still be alive, or a
    // copied token would outlive the person's last click by hours. A registry
    // outage is reported as such: it must not look like an expiry, or every
    // client would throw its token away.
    let session = null;
    try {
      session = await verifySession(payload.sid, user.id);
    } catch (error) {
      console.error(`[${req.id}] session check failed:`, error.message);
      throw fail(503, 'SESSION_CHECK_UNAVAILABLE', 'Cannot verify the session right now. Try again in a moment.');
    }
    if (!session) throw fail(401, 'SESSION_EXPIRED', 'Your session ended. Sign in again.');
    req.user = user;
    req.session = session;
    next();
  } catch (err) {
    next(err.status ? err : fail(401, 'UNAUTHENTICATED', 'Session expired or invalid'));
  }
}

const allow = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(fail(403, 'FORBIDDEN', 'Your role cannot perform this action'));

const requirePermission = (permission) => (req, _res, next) =>
  can(req.user.role, permission) ? next() : next(fail(403, 'FORBIDDEN', `Missing permission: ${permission}`));

const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, username: u.username ?? null, role: u.role, title: u.title,
  active: u.active, city: u.city ?? null, mfa: u.mfa ?? false,
  lastLoginAt: u.lastLoginAt ?? null, authority: u.authority ?? null,
  requestedRole: u.requestedRole ?? null,
  pending: Boolean(u.requestedRole) && !u.active,
});

/** Staff roles that can be requested at sign-up or provisioned by an admin. */
const STAFF_ROLES = Object.keys(ROLES).filter((role) => !['CLIENT', 'SYSTEM', 'SUPER_ADMIN'].includes(role));

const actors = (claimId) => db().users.filter((u) => u.role !== 'CLIENT');

/* ───────────────────────────── serialization ─────────────────────────────── */

function slaFor(claim) {
  const hours = db().config.segments[claim.segment].slaHours[claim.status] ?? 48;
  const entered = new Date(claim.statusEnteredAt).getTime();
  const due = entered + hours * 36e5;
  const remainingHours = Math.round(((due - Date.now()) / 36e5) * 10) / 10;
  return { hours, dueAt: new Date(due).toISOString(), remainingHours, breached: remainingHours < 0 };
}

/** Data minimisation: every role sees only what it needs. */
function maskFor(claim, user) {
  const copy = JSON.parse(JSON.stringify(claim));
  if (user.role === 'CLIENT') {
    delete copy.aiRuns;
    delete copy.fraudScore;
    delete copy.fraudReasons;
    delete copy.notes;
    delete copy.authorityLimit;
    copy.payee = { name: copy.payee.name, verified: copy.payee.verified, bankMasked: copy.payee.bankMasked };
  }
  if (user.role === 'DATA_ENGINEER') {
    delete copy.aiRuns;
    copy.documents = copy.documents.map((d) => ({ id: d.id, name: d.name, status: d.status }));
    copy.notes = [];
    copy.payee = { verified: copy.payee.verified };
    delete copy.fraudReasons;
  }
  // The stored bytes never leave the server through JSON responses; the viewer
  // streams them from /documents/:id/content instead.
  if (copy.documents) copy.documents = copy.documents.map(({ contentBase64, ...rest }) => rest);
  return copy;
}

function detail(claim, user) {
  const payload = maskFor(claim, user);
  payload.sla = slaFor(claim);
  payload.stageProgress = stageProgress(claim.status);
  payload.nextSteps = availableTransitions(claim, user);
  payload.statusLabel = STATUS[claim.status]?.label ?? claim.status;
  payload.agents = AGENT_PERMISSIONS[user.role] ?? [];
  payload.tasks = db().tasks.filter((t) => t.claimId === claim.id);
  return payload;
}

function summary(claim) {
  return {
    id: claim.id, number: claim.number, clientName: claim.clientName, clientId: claim.clientId,
    claimType: claim.claimType, segment: claim.segment, status: claim.status,
    statusLabel: STATUS[claim.status]?.label ?? claim.status,
    amountClaimed: claim.amountClaimed, reserve: claim.reserve.amount,
    fraudScore: claim.fraudScore, fraudBand: claim.fraudScore >= 80 ? 'Extreme' : claim.fraudScore >= 60 ? 'Unusual' : claim.fraudScore >= 30 ? 'Elevated' : 'Typical',
    adjuster: db().users.find((u) => u.id === claim.adjusterId)?.name ?? null,
    adjusterId: claim.adjusterId,
    reportedAt: claim.reportedAt, lossDate: claim.lossDate, severity: claim.severity,
    sla: slaFor(claim),
  };
}

const AGENT_PERMISSIONS = {
  CLAIMS_OPS_MANAGER: ['coverage-checker', 'triage-router', 'payee-anomaly', 'intake-parser', 'claim-summarizer'],
  OPS_MANAGER: ['triage-router', 'denial-letter-drafter', 'payee-anomaly', 'subrogation-assessor', 'intake-parser', 'claim-summarizer'],
  ADJUSTER: ['reserve-recommender', 'denial-letter-drafter', 'payee-anomaly', 'subrogation-assessor', 'claim-summarizer'],
  DOCUMENT_REVIEWER: ['intake-parser', 'claim-summarizer'],
  PAYMENT_OPERATOR: ['payee-anomaly', 'claim-summarizer'],
  COMPLIANCE: ['claim-summarizer'],
  CLIENT: [],
  DATA_ENGINEER: [],
  SUPER_ADMIN: agentCatalogue().map((agent) => agent.key),
};

function findClaim(id, user) {
  const claim = db().claims.find((c) => c.id === id || c.number === id);
  if (!claim || !canSeeClaim(user, claim)) throw fail(404, 'NOT_FOUND', 'Claim not found');
  return claim;
}

/* ──────────────────────────────── auth ───────────────────────────────────── */

const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Try again in a few minutes.' } },
});

/** Sign in with an email address or a username — both are unique. */
function findAccount(identifier) {
  const value = String(identifier ?? '').trim().toLowerCase();
  if (!value) return null;
  return db().users.find(
    (u) => u.email.toLowerCase() === value || (u.username && u.username.toLowerCase() === value),
  ) ?? null;
}

api.post('/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().trim().min(3).max(160),
      password: z.string().min(1).max(200),
    }).parse(req.body);
    const user = findAccount(body.email);
    const ok = user && user.active && (await verifyPassword(body.password, user.passwordHash));
    if (!ok) {
      appendAudit(db(), { actor: body.email, actorType: 'USER', action: 'LOGIN_FAILED', entity: 'auth', requestId: req.id });
      if (user && !user.active && user.requestedRole) {
        throw fail(403, 'ACCOUNT_PENDING', `Your ${ROLES[user.requestedRole]?.label ?? 'staff'} account is waiting for administrator approval`);
      }
      throw fail(401, 'INVALID_CREDENTIALS', 'Email, username or password is incorrect');
    }
    user.lastLoginAt = new Date().toISOString();
    appendAudit(db(), { actor: user.name, role: user.role, action: 'LOGIN', entity: 'auth', entityId: user.id, requestId: req.id });
    const sessionId = await startSession(user, req);
    res.json({
      token: await issueToken(user, sessionId),
      user: publicUser(user),
      permissions: permissionsFor(user.role),
      expiresInHours: env.sessionTtlHours,
      idleTimeoutMinutes: env.sessionIdleMinutes,
    });
  } catch (err) {
    next(err);
  }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-up attempts. Try again later.' } },
});

/**
 * Self-service account creation.
 *
 * Policyholders get a working account and portal immediately. Staff accounts are
 * created disabled with the requested role and surface in Administration → Users
 * for an administrator to approve — nobody can grant themselves claims access.
 */
api.post('/auth/register', registerLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(160),
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(),
      password: z.string().min(10).max(200),
      accountType: z.enum(['CLIENT', 'STAFF']).default('CLIENT'),
      role: z.string().max(40).optional(),
    }).parse(req.body);

    const email = body.email.toLowerCase();
    if (db().users.some((u) => u.email.toLowerCase() === email)) {
      throw fail(409, 'EMAIL_TAKEN', 'An account with that email already exists — sign in instead');
    }
    const username = (body.username ?? email.split('@')[0]).toLowerCase();
    if (db().users.some((u) => (u.username ?? '').toLowerCase() === username)) {
      throw fail(409, 'USERNAME_TAKEN', 'That username is already taken');
    }

    const passwordHash = await hashPassword(body.password);
    const nowIso = new Date().toISOString();

    if (body.accountType === 'STAFF') {
      const role = body.role ?? 'DOCUMENT_REVIEWER';
      if (!STAFF_ROLES.includes(role)) throw fail(422, 'INVALID_ROLE', 'Choose a staff role');
      const user = {
        id: randomUUID(), username, email, name: body.name, role, title: null, passwordHash,
        active: false, requestedRole: role, city: null, phoneEnc: null, mfa: false, authority: null,
        createdAt: nowIso, lastLoginAt: null, mustChangePassword: false,
      };
      db().users.push(user);
      notify(db().users.filter((u) => ['SUPER_ADMIN', 'COMPLIANCE'].includes(u.role)).map((u) => u.id), {
        title: 'New staff access request',
        body: `${user.name} asked for ${ROLES[role].label} access (${email}). Approve the account in Administration → Users.`,
      });
      appendAudit(db(), {
        actor: user.name, actorType: 'USER', action: 'SIGNUP_REQUESTED', entity: 'user',
        entityId: user.id, requestId: req.id, diff: { role, email },
      });
      return res.status(201).json({
        pending: true,
        user: publicUser(user),
        message: `Account created. An administrator must approve ${ROLES[role].label} access before you can sign in.`,
      });
    }

    const user = {
      id: randomUUID(), username, email, name: body.name, role: 'CLIENT', title: 'Policyholder', passwordHash,
      active: true, requestedRole: null, city: null, phoneEnc: null, mfa: false, authority: null,
      createdAt: nowIso, lastLoginAt: nowIso, mustChangePassword: false,
    };
    db().users.push(user);

    // A policy so the new account can actually file and track a claim.
    db().policies.push({
      id: randomUUID(), number: `POL-2026-${String(5000 + db().policies.length)}`, clientId: user.id,
      product: 'Motor Comprehensive', segment: 'personal', claimType: 'Motor', sumInsured: 300000, used: 0,
      status: 'ACTIVE', startDate: nowIso, endDate: new Date(Date.now() + 365 * 864e5).toISOString(),
      deductibles: { personal: 2500, commercial: 5000 },
    });

    db().consents.push(
      { id: randomUUID(), userId: user.id, purpose: 'claims_processing', granted: true, basis: 'contract', updatedAt: nowIso },
      { id: randomUUID(), userId: user.id, purpose: 'fraud_prevention', granted: true, basis: 'legal_obligation', updatedAt: nowIso },
      { id: randomUUID(), userId: user.id, purpose: 'marketing', granted: false, basis: 'consent', updatedAt: nowIso },
    );

    appendAudit(db(), {
      actor: user.name, actorType: 'USER', action: 'ACCOUNT_CREATED', entity: 'user',
      entityId: user.id, requestId: req.id, diff: { role: 'CLIENT' },
    });
    notify(db().users.filter((u) => u.role === 'CLAIMS_OPS_MANAGER').map((u) => u.id), {
      title: 'New policyholder registered',
      body: `${user.name} created a policyholder account (${email}).`,
      excludeUserId: user.id,
    });

    const sessionId = await startSession(user, req);
    return res.status(201).json({
      pending: false,
      token: await issueToken(user, sessionId),
      user: publicUser(user),
      permissions: permissionsFor(user.role),
      expiresInHours: env.sessionTtlHours,
      idleTimeoutMinutes: env.sessionIdleMinutes,
    });
  } catch (err) {
    next(err);
  }
});

api.post('/auth/password', authenticate, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(10).max(200),
    }).parse(req.body);
    if (!(await verifyPassword(currentPassword, req.user.passwordHash))) {
      throw fail(422, 'INVALID_PASSWORD', 'Your current password is incorrect');
    }
    if (currentPassword === newPassword) throw fail(422, 'SAME_PASSWORD', 'Choose a password you have not used here before');
    req.user.passwordHash = await hashPassword(newPassword);
    req.user.mustChangePassword = false;
    // A password change is a reset: every other device holding a token for this
    // account is signed out, while this one stays on to avoid a surprise logout.
    const revokedSessions = await endOtherSessions(req.user.id, req.session?.id);
    audit(req, { action: 'PASSWORD_CHANGED', entity: 'user', entityId: req.user.id, diff: { revokedSessions } });
    res.json({ ok: true, revokedSessions });
  } catch (err) {
    next(err);
  }
});

api.post('/auth/logout', authenticate, async (req, res, next) => {
  try {
    audit(req, { action: 'LOGOUT', entity: 'auth', entityId: req.user.id });
    // Revoking the session is what makes the token useless everywhere else.
    await endSession(req.session?.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

api.get('/auth/sessions', authenticate, async (req, res, next) => {
  try {
    res.json({
      sessions: await listUserSessions(req.user.id, req.session?.id),
      idleTimeoutMinutes: env.sessionIdleMinutes,
    });
  } catch (err) {
    next(err);
  }
});

api.get('/auth/me', authenticate, (req, res) => {
  res.json({
    user: publicUser(req.user),
    permissions: permissionsFor(req.user.role),
    role: ROLES[req.user.role],
    idleTimeoutMinutes: env.sessionIdleMinutes,
  });
});

if (!env.isProd) {
  api.get('/auth/demo-accounts', (_req, res) => {
    res.json({
      accounts: db().users
        .filter((u) => u.role !== 'CLIENT')
        .map((u) => ({ email: u.email, name: u.name, role: u.role, title: u.title }))
        .concat(db().users.filter((u) => u.role === 'CLIENT').slice(0, 1).map((u) => ({ email: u.email, name: u.name, role: 'CLIENT', title: u.title }))),
    });
  });
}

api.get('/auth/me/consents', authenticate, (req, res) => {
  res.json({ consents: db().consents.filter((c) => c.userId === req.user.id) });
});

api.post('/auth/me/consents', authenticate, requirePermission('customer:self'), (req, res, next) => {
  try {
    const { purpose, granted } = z.object({ purpose: z.string(), granted: z.boolean() }).parse(req.body);
    const record = db().consents.find((c) => c.userId === req.user.id && c.purpose === purpose);
    if (record) {
      record.granted = granted;
      record.updatedAt = new Date().toISOString();
    } else {
      db().consents.push({ id: randomUUID(), userId: req.user.id, purpose, granted, basis: 'consent', updatedAt: new Date().toISOString() });
    }
    audit(req, { action: 'CONSENT_UPDATED', entity: 'consent', entityId: req.user.id, diff: { purpose, granted } });
    res.json({ consents: db().consents.filter((c) => c.userId === req.user.id) });
  } catch (err) {
    next(err);
  }
});

/* ──────────────────────────────── meta ───────────────────────────────────── */

api.get('/meta', authenticate, (_req, res) => {
  res.json({
    statuses: STATUS,
    stages: STAGES,
    roles: ROLES,
    permissions: PERMISSIONS,
    agents: agentCatalogue(),
    segments: Object.keys(db().config.segments),
    autopilot: db().autopilot,
  });
});

/* ────────────────────────────── dashboard ────────────────────────────────── */

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function weeklySeries() {
  const claims = db().claims;
  const baseline = median(claims.map((c) => c.amountClaimed)) || 40000;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const today = new Date().getDay();
  return days.map((label, i) => {
    const dayIndex = (today - 6 + i + 7) % 7;
    const bucket = claims.filter((c) => new Date(c.reportedAt).getDay() === dayIndex);
    const avg = bucket.length ? Math.round(bucket.reduce((s, c) => s + c.amountClaimed, 0) / bucket.length) : Math.round(baseline * (0.72 + ((i * 13) % 30) / 60));
    const med = bucket.length > 2 ? median(bucket.map((c) => c.amountClaimed)) : Math.round(avg * 0.84);
    return { day: label, average: Math.max(4000, avg), median: Math.max(3000, med) };
  });
}

api.get('/dashboard', authenticate, (req, res) => {
  const all = db().claims;
  const mine = req.user.role === 'CLIENT' ? all.filter((c) => c.clientId === req.user.id) : all;
  const open = mine.filter((c) => !['CLOSED', 'REJECTED'].includes(c.status));
  const paid = mine.filter((c) => ['PAID', 'CLOSED'].includes(c.status));
  const declined = mine.filter((c) => c.status === 'REJECTED');
  const partial = mine.filter((c) => c.status === 'PAYMENT_FAILED');
  const byType = mine.reduce((acc, c) => {
    acc[c.claimType] = (acc[c.claimType] ?? 0) + c.amountClaimed;
    return acc;
  }, {});
  const policies = db().policies.filter((p) => req.user.role !== 'CLIENT' || p.clientId === req.user.id);
  const reserveAvailable = policies.reduce((s, p) => s + Math.max(0, p.sumInsured - p.used), 0);
  const repaid = mine.reduce((s, c) => s + c.payments.filter((p) => p.status === 'PAID').reduce((x, p) => x + p.amount, 0), 0);
  const decisionQueue = ['RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAYMENT_FAILED', 'ON_HOLD'];
  const attention = open
    .filter((c) => slaFor(c).breached || decisionQueue.includes(c.status))
    .sort((a, b) => slaFor(a).remainingHours - slaFor(b).remainingHours)
    .slice(0, 6)
    .map(summary);
  const runs = mine.flatMap((c) => c.aiRuns);
  const accepted = runs.filter((r) => r.humanDecision === 'ACCEPTED').length;
  const decided = runs.filter((r) => r.humanDecision !== 'PENDING').length;
  const closed = mine.filter((c) => c.closure);
  const cycleDays = closed.length
    ? Math.round((closed.reduce((s, c) => s + (new Date(c.closure.decidedAt) - new Date(c.reportedAt)) / 864e5, 0) / closed.length) * 10) / 10
    : 0;

  res.json({
    kpis: {
      activeMembers: db().users.filter((u) => u.role === 'CLIENT').length,
      openClaims: open.length,
      pendingClaims: all.filter((c) => !['CLOSED', 'REJECTED'].includes(c.status)).length,
      totalClaims: all.length,
      reserveAvailable,
      paidToDate: repaid,
      avgClaimAmount: Math.round(mine.reduce((s, c) => s + c.amountClaimed, 0) / Math.max(1, mine.length)),
      cycleDays,
      slaCompliance: Math.round((open.filter((c) => !slaFor(c).breached).length / Math.max(1, open.length)) * 100),
      aiAcceptance: Math.round((accepted / Math.max(1, decided)) * 100),
    },
    claimsBreakdown: [
      { name: 'Approved', value: paid.length, color: '#5b3df5' },
      { name: 'Declined', value: declined.length, color: '#c4b5fd' },
      { name: 'Partially approved', value: partial.length, color: '#e879f9' },
    ],
    consumption: Object.entries(byType).map(([name, value]) => ({ name, value })),
    weekly: weeklySeries(),
    attention,
    automation: autopilotSummary(db()),
    activity: db().auditLogs.slice(0, 6).map((a) => ({ action: a.action, actor: a.actor, role: a.role, entity: a.entity, at: a.at })),
    myTasks: db().tasks.filter((t) => t.status === 'OPEN' && (t.ownerId === req.user.id || t.ownerRole === req.user.role)).slice(0, 5).map((t) => ({ ...t, claim: summary(db().claims.find((c) => c.id === t.claimId)) })),
  });
});

/* ─────────────────────────────── claims ──────────────────────────────────── */

api.get('/claims', authenticate, requirePermission('claim:read'), (req, res) => {
  const { status, q, segment, claimType, page = '1', pageSize = '25' } = req.query;
  let rows = db().claims.filter((c) => canSeeClaim(req.user, c));
  if (status) rows = rows.filter((c) => String(status).split(',').includes(c.status));
  if (segment) rows = rows.filter((c) => c.segment === segment);
  if (claimType) rows = rows.filter((c) => c.claimType === claimType);
  if (q) {
    const term = String(q).toLowerCase();
    rows = rows.filter((c) => [c.number, c.clientName, c.claimType, c.status].join(' ').toLowerCase().includes(term));
  }
  rows = [...rows].sort((a, b) => new Date(b.reportedAt) - new Date(a.reportedAt));
  const size = Math.min(100, Number(pageSize) || 25);
  const start = (Number(page) - 1) * size;
  res.json({
    data: rows.slice(start, start + size).map(summary),
    page: Number(page),
    pageSize: size,
    total: rows.length,
    counts: Object.keys(STATUS).reduce((acc, s) => {
      acc[s] = db().claims.filter((c) => canSeeClaim(req.user, c) && c.status === s).length;
      return acc;
    }, {}),
  });
});

api.get('/policies', authenticate, requirePermission('claim:read'), (req, res) => {
  const rows = db().policies.filter((p) => req.user.role !== 'CLIENT' || p.clientId === req.user.id);
  res.json({
    data: rows.map((p) => ({
      ...p,
      client: db().users.find((u) => u.id === p.clientId)?.name ?? null,
      available: Math.max(0, p.sumInsured - p.used),
    })),
  });
});

api.get('/claims/stats', authenticate, requirePermission('claim:read'), (req, res) => {
  const rows = db().claims.filter((c) => canSeeClaim(req.user, c));
  res.json({
    byStatus: Object.keys(STATUS).map((s) => ({ status: s, label: STATUS[s].label, count: rows.filter((c) => c.status === s).length })),
    bySegment: ['personal', 'commercial'].map((s) => ({ segment: s, count: rows.filter((c) => c.segment === s).length })),
    breached: rows.filter((c) => !['CLOSED', 'REJECTED'].includes(c.status) && slaFor(c).breached).length,
  });
});

api.get('/claims/:id', authenticate, requirePermission('claim:read'), (req, res) => {
  const claim = findClaim(req.params.id, req.user);
  res.json(detail(claim, req.user));
});

const fnolSchema = z.object({
  policyId: z.string(),
  claimType: z.string(),
  lossDate: z.string(),
  location: z.string().min(2),
  description: z.string().min(10),
  amountClaimed: z.number().positive(),
  declarationAccepted: z.literal(true),
});

api.post('/claims', authenticate, requirePermission('claim:create'), (req, res, next) => {
  try {
    const body = fnolSchema.parse(req.body);
    const idempotencyKey = req.header('Idempotency-Key');
    if (idempotencyKey && db().idempotency?.[idempotencyKey]) {
      const existing = db().claims.find((c) => c.id === db().idempotency[idempotencyKey]);
      return res.status(200).json({ claim: detail(existing, req.user), replayed: true });
    }
    const policy = db().policies.find((p) => p.id === body.policyId);
    if (!policy) throw fail(400, 'POLICY_NOT_FOUND', 'That policy does not exist');
    if (req.user.role === 'CLIENT' && policy.clientId !== req.user.id) throw fail(403, 'FORBIDDEN', 'You can only claim on your own policy');
    const client = db().users.find((u) => u.id === policy.clientId);
    if (policy.status !== 'ACTIVE') throw fail(422, 'POLICY_INELIGIBLE', 'Policy is not active');
    if (body.amountClaimed > policy.sumInsured) throw fail(422, 'POLICY_INELIGIBLE', 'Claim exceeds the sum insured');
    const duplicate = db().claims.find((c) => c.policyId === policy.id && c.claimType === body.claimType && Math.abs(new Date(c.lossDate) - new Date(body.lossDate)) < 3 * 864e5);
    const com = db().users.find((u) => u.role === 'CLAIMS_OPS_MANAGER');
    const idx = db().claims.length + 1;
    const artifacts = (db().config.segments[policy.segment].requiredArtifacts[body.claimType] ?? ['Proof of loss']).map((name, i) => ({
      id: `${idx}-${i}`, name, status: 'PENDING', requestedAt: new Date().toISOString(),
      dueAt: new Date(Date.now() + (policy.segment === 'personal' ? 14 : 21) * 864e5).toISOString(), waived: false,
    }));
    const claim = {
      id: randomUUID(),
      number: `HPC-2026-${String(200 + idx).padStart(6, '0')}`,
      policyId: policy.id, policyNumber: policy.number, policyEligible: true, declarationAccepted: true,
      clientId: client.id, clientName: client.name, clientCity: client.city,
      segment: policy.segment, claimType: body.claimType, status: 'SUBMITTED', heldStatus: null,
      lossDate: body.lossDate, reportedAt: new Date().toISOString(), statusEnteredAt: new Date().toISOString(),
      location: body.location, amountClaimed: body.amountClaimed, description: body.description,
      severity: body.amountClaimed > 200000 ? 'High' : body.amountClaimed > 50000 ? 'Medium' : 'Low',
      complexity: 1, fraudScore: 0, fraudReasons: [], authorityLimit: db().config.authorityLimits.ADJUSTER[policy.segment],
      ownerId: com.id, adjusterId: null,
      coverage: { outcome: 'PENDING', clauses: [], checks: [], checkedAt: null, by: null },
      intakeChecklist: { coverage: false, payee: false, documents: false, route: false, reviewed: false },
      payee: { name: client.name, bankMasked: '•••• new', bankHash: null, verified: false, verifiedBy: null, changedBy: null },
      artifacts, documents: [], evaluation: { status: 'DRAFT', version: 0 },
      reserve: { amount: 0, status: 'NOT_SET', requestedBy: null, reviewedBy: null, reviewedAt: null, history: [] },
      compliance: { cleared: false, hold: false, holdReason: null, reviewedBy: null, flagged: false, notes: null },
      approvals: [], payments: [], blocks: [], recovery: null, closure: null, denial: null,
      aiRuns: [], notes: [], blockingTasks: 0, precomputed: null,
      timeline: [{ at: new Date().toISOString(), from: null, to: 'SUBMITTED', actor: client.name, role: 'CLIENT', reason: 'FNOL submitted' }],
      duplicateWarning: Boolean(duplicate),
    };
    db().claims.unshift(claim);
    db().idempotency = { ...(db().idempotency ?? {}), ...(idempotencyKey ? { [idempotencyKey]: claim.id } : {}) };
    db().tasks.push({
      id: randomUUID(), claimId: claim.id, claimNumber: claim.number,
      title: 'Acknowledge and start verification', ownerRole: 'CLAIMS_OPS_MANAGER', ownerId: com.id,
      dueAt: new Date(Date.now() + 24 * 36e5).toISOString(), status: 'OPEN', blocking: false,
      stage: 'SUBMITTED', createdAt: new Date().toISOString(),
    });
    db().notifications.push({
      id: randomUUID(), userId: com.id, title: `New claim ${claim.number}`,
      body: `${claim.clientName} filed a ${claim.claimType} claim for ₹${claim.amountClaimed.toLocaleString('en-IN')}.`,
      claimId: claim.id, read: false, at: new Date().toISOString(),
    });
    audit(req, { action: 'CLAIM_CREATED', entity: 'claim', entityId: claim.id, diff: { amountClaimed: claim.amountClaimed, duplicateWarning: claim.duplicateWarning } });
    if (env.autopilotEnabled && db().autopilot.enabled) {
      autopilotSweep(db(), { actor: { name: 'Beacon Auto-Pilot' } });
    }
    res.status(201).json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.get('/claims/:id/next-steps', authenticate, requirePermission('claim:read'), (req, res) => {
  const claim = findClaim(req.params.id, req.user);
  res.json({ nextSteps: availableTransitions(claim, req.user), stage: stageProgress(claim.status) });
});

api.post('/claims/:id/transitions', authenticate, requirePermission('claim:transition'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { to, reason } = z.object({ to: z.string(), reason: z.string().max(500).optional() }).parse(req.body);
    const guard = separationOfDuties(req.user, claim);
    if (guard && req.user.role !== 'CLIENT') throw fail(403, 'SEPARATION_OF_DUTIES', guard);
    const from = claim.status;
    const entry = applyTransition(claim, to, req.user, reason);
    db().tasks.filter((t) => t.claimId === claim.id && t.status === 'OPEN').forEach((t) => {
      if (t.stage === from) t.status = 'DONE';
    });
    if (['DOCUMENT_REVIEW', 'RESERVE_APPROVAL', 'COMPLIANCE_REVIEW', 'SETTLEMENT_APPROVAL', 'PAID'].includes(claim.status)) {
      claim.blockingTasks = db().tasks.filter((t) => t.claimId === claim.id && t.status === 'OPEN' && t.blocking).length;
    }
    audit(req, { action: `STATUS_${claim.status}`, entity: 'claim', entityId: claim.id, diff: { from, to: claim.status, reason: reason ?? null } });
    res.json({ claim: detail(claim, req.user), transition: entry });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/notes', authenticate, requirePermission('claim:note'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { body } = z.object({ body: z.string().min(3).max(2000) }).parse(req.body);
    const note = { id: randomUUID(), body, by: req.user.name, at: new Date().toISOString(), internal: true };
    claim.notes.unshift(note);
    audit(req, { action: 'NOTE_ADDED', entity: 'claim', entityId: claim.id });
    res.status(201).json({ note });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/assign', authenticate, requirePermission('claim:assign'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { adjusterId } = z.object({ adjusterId: z.string() }).parse(req.body);
    const adjuster = db().users.find((u) => u.id === adjusterId && u.role === 'ADJUSTER');
    if (!adjuster) throw fail(400, 'INVALID_ASSIGNEE', 'Choose an adjuster');
    claim.adjusterId = adjuster.id;
    claim.intakeChecklist.route = true;
    if (claim.status === 'ADJUSTER_ASSIGNMENT') {
      applyTransition(claim, 'INVESTIGATION', req.user, `Assigned to ${adjuster.name}`);
      db().tasks.filter((t) => t.claimId === claim.id && t.stage === 'ADJUSTER_ASSIGNMENT').forEach((t) => { t.status = 'DONE'; });
    }
    audit(req, { action: 'ADJUSTER_ASSIGNED', entity: 'claim', entityId: claim.id, diff: { adjuster: adjuster.name } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.get('/assignments/assignees', authenticate, requirePermission('claim:assign'), (_req, res) => {
  res.json({
    assignees: db().users.filter((u) => u.role === 'ADJUSTER').map((u) => ({
      ...publicUser(u),
      load: db().claims.filter((c) => c.adjusterId === u.id && !['CLOSED', 'REJECTED'].includes(c.status)).length,
    })),
  });
});

/* ─────────────────────────────── coverage ────────────────────────────────── */

api.post('/claims/:id/coverage-check', authenticate, requirePermission('coverage:verify'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const result = runAgent('coverage-checker', claim);
    claim.aiRuns.unshift({ id: randomUUID(), agent: result.agent, agentLabel: result.agentLabel, version: result.version, confidence: result.confidence, summary: `Coverage: ${result.fields.outcome}. ${result.rationale[0]}`, humanDecision: 'PENDING', decidedBy: null, createdAt: result.createdAt, provider: 'beacon', fields: result.fields });
    audit(req, { action: 'AI_RUN', entity: 'claim', entityId: claim.id, diff: { agent: 'coverage-checker', outcome: result.fields.outcome } });
    res.json({ run: result, claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/coverage', authenticate, requirePermission('coverage:verify'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { outcome, clauses } = z.object({ outcome: z.enum(['COVERED', 'NOT_COVERED', 'NEEDS_REVIEW']), clauses: z.array(z.string()).default([]) }).parse(req.body);
    const hardFail = claim.fraudReasons.includes('premises not found');
    if (outcome === 'COVERED' && hardFail) throw fail(422, 'HARD_CHECK_FAILED', 'Covered cannot be recorded while a hard policy check fails');
    claim.coverage = { outcome, clauses, checks: claim.coverage.checks ?? [], checkedAt: new Date().toISOString(), by: req.user.name, confidence: 1 };
    claim.intakeChecklist.coverage = true;
    audit(req, { action: 'COVERAGE_RECORDED', entity: 'claim', entityId: claim.id, diff: { outcome, clauses } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

/* ─────────────────────────────── documents ───────────────────────────────── */

api.post('/claims/:id/documents', authenticate, requirePermission('document:upload'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { name, artifact, sizeKb, contentBase64 } = z.object({
      name: z.string().min(3).max(200),
      artifact: z.string().min(2),
      sizeKb: z.number().positive().max(10240),
      contentBase64: z.string().max(20_000_000).optional(),
    }).parse(req.body);
    const buffer = contentBase64 ? Buffer.from(contentBase64, 'base64') : null;
    if (buffer && buffer.length > MAX_DOCUMENT_BYTES) {
      throw fail(413, 'DOCUMENT_TOO_LARGE', 'Documents must be 10 MB or smaller');
    }
    const hash = buffer ? createHash('sha256').update(buffer).digest('hex') : null;
    const duplicateMatches = hash
      ? db().claims
          .filter((c) => c.id !== claim.id && c.documents.some((d) => d.sha256 === hash))
          .map((c) => c.number)
          .slice(0, 3)
      : [];
    const analysis = analyseDocument({ buffer, name, claim, duplicateMatches });
    const doc = {
      id: randomUUID(), name, artifact, sizeKb: analysis.sizeKb || Math.round(sizeKb), status: 'PENDING',
      uploadedBy: req.user.name, uploadedAt: new Date().toISOString(),
      mime: analysis.mime, hasContent: analysis.hasContent, sha256: analysis.sha256,
      contentBase64: buffer ? buffer.toString('base64') : null,
      forensicRisk: analysis.verification.status === 'FRAUD' ? 'High' : analysis.verification.status === 'SUSPICIOUS' ? 'Medium' : 'Low',
      ocrConfidence: analysis.verification.ocr.confidence, relevance: 'RELEVANT',
      unreadable: !analysis.verification.ocr.complete, reviewNote: null,
      verification: analysis.verification,
      storage: 'in-memory content, write-once hash (reference build)',
    };
    claim.documents.push(doc);
    claim.intakeChecklist.documents = claim.artifacts.every((a) => claim.documents.some((d) => d.artifact === a.name));
    if (claim.status === 'DOCUMENTS_REQUIRED') {
      const from = claim.status;
      claim.status = 'DOCUMENT_REVIEW';
      claim.statusEnteredAt = new Date().toISOString();
      claim.timeline.unshift({ at: claim.statusEnteredAt, from, to: 'DOCUMENT_REVIEW', actor: req.user.name, role: req.user.role, reason: 'Documents uploaded, awaiting review' });
    }
    audit(req, { action: 'DOCUMENT_UPLOADED', entity: 'document', entityId: doc.id, diff: { claim: claim.number, name, artifact, sha256: doc.sha256, verification: analysis.verification.status } });
    const reviewers = db().users.filter((u) => u.role === 'DOCUMENT_REVIEWER' && u.active).map((u) => u.id);
    notify([claim.ownerId, ...reviewers], {
      title: `${claim.number} · ${name} uploaded`,
      body: `${req.user.name} added ${artifact}. ${analysis.verification.status === 'VERIFIED'
        ? 'OCR and forensic checks passed.'
        : `Verification ${analysis.verification.status.toLowerCase()} — ${analysis.verification.fraudSignals[0] ?? 'manual review needed'}.`}`,
      claimId: claim.id,
      tone: analysis.verification.status === 'FRAUD' ? 'rose' : analysis.verification.status === 'SUSPICIOUS' ? 'amber' : 'violet',
      excludeUserId: req.user.id,
    });
    if (analysis.verification.status === 'FRAUD') {
      notify(db().users.filter((u) => ['COMPLIANCE', 'OPS_MANAGER', 'CLAIMS_OPS_MANAGER'].includes(u.role)).map((u) => u.id), {
        title: `Fraud signal on ${claim.number}`,
        body: `${name}: ${analysis.verification.fraudSignals.join('; ')}`,
        claimId: claim.id,
        tone: 'rose',
      });
    }
    res.status(201).json({ document: publicDoc(doc), claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/documents/:id/review', authenticate, requirePermission('document:review'), (req, res, next) => {
  try {
    const { decision, reason } = z.object({ decision: z.enum(['ACCEPT', 'REJECT']), reason: z.string().max(400).optional() }).parse(req.body);
    const claim = db().claims.find((c) => c.documents.some((d) => d.id === req.params.id));
    if (!claim || !canSeeClaim(req.user, claim)) throw fail(404, 'NOT_FOUND', 'Document not found');
    const doc = claim.documents.find((d) => d.id === req.params.id);
    if (doc.uploadedBy === req.user.name) throw fail(403, 'SEPARATION_OF_DUTIES', 'You cannot review a document you uploaded');
    if (decision === 'REJECT' && !reason) throw fail(422, 'REASON_REQUIRED', 'A rejection reason is required');
    doc.status = decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
    doc.reviewNote = decision === 'ACCEPT' ? `Accepted by ${req.user.name}` : `Rejected: ${reason}`;
    const artifact = claim.artifacts.find((a) => a.name === doc.artifact);
    if (artifact) artifact.status = decision === 'ACCEPT' ? 'ACCEPTED' : 'PENDING';
    let transitioned = false;
    if (decision === 'REJECT' && ['DOCUMENT_REVIEW', 'DOCUMENTS_REQUIRED'].includes(claim.status)) {
      claim.status = 'DOCUMENTS_REQUIRED';
      claim.statusEnteredAt = new Date().toISOString();
      claim.timeline.unshift({ at: claim.statusEnteredAt, from: 'DOCUMENT_REVIEW', to: 'DOCUMENTS_REQUIRED', actor: req.user.name, role: req.user.role, reason });
      transitioned = true;
    }
    audit(req, { action: decision === 'ACCEPT' ? 'DOCUMENT_ACCEPTED' : 'DOCUMENT_REJECTED', entity: 'document', entityId: doc.id, diff: { claim: claim.number, reason: reason ?? null } });
    const uploader = db().users.find((u) => u.name === doc.uploadedBy);
    notify([uploader?.id, claim.ownerId, claim.adjusterId], {
      title: `${claim.number} · ${doc.name} ${decision === 'ACCEPT' ? 'accepted' : 'rejected'}`,
      body: decision === 'ACCEPT'
        ? `${req.user.name} accepted ${doc.artifact ?? doc.name}.`
        : `${req.user.name} rejected ${doc.artifact ?? doc.name}: ${reason}`,
      claimId: claim.id,
      tone: decision === 'ACCEPT' ? 'green' : 'amber',
      excludeUserId: req.user.id,
    });
    res.json({ document: publicDoc(doc), transitioned, claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

/**
 * Streams the stored bytes (or a rendered stand-in for seeded records).
 * The session travels in the Authorization header only: a token in the query
 * string would be written to access logs, proxy caches and browser history, and
 * this response is claim evidence.
 */
api.get('/documents/:id/content', authenticate, async (req, res, next) => {
  try {
    const user = req.user;
    if (!can(user.role, 'claim:read')) throw fail(403, 'FORBIDDEN', 'Your role cannot view documents');
    const claim = db().claims.find((c) => c.documents.some((d) => d.id === req.params.id));
    if (!claim || !canSeeClaim(user, claim)) throw fail(404, 'NOT_FOUND', 'Document not found');
    const doc = claim.documents.find((d) => d.id === req.params.id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.name)}"`);
    if (doc.sha256) res.setHeader('X-Document-Sha256', doc.sha256);
    if (doc.contentBase64) {
      res.type(doc.mime ?? 'application/octet-stream').send(Buffer.from(doc.contentBase64, 'base64'));
      return;
    }
    res.type('image/svg+xml').send(renderDemoDocument(doc, claim));
  } catch (err) {
    next(err);
  }
});

api.post('/documents/:id/review/auto', authenticate, requirePermission('document:review'), (req, res, next) => {
  try {
    const claim = db().claims.find((c) => c.documents.some((d) => d.id === req.params.id));
    if (!claim) throw fail(404, 'NOT_FOUND', 'Document not found');
    const result = runAgent('intake-parser', claim, {});
    res.json({ suggestion: result });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/artifacts/:artifactId/waive', authenticate, requirePermission('document:exception'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const artifact = claim.artifacts.find((a) => a.id === req.params.artifactId);
    if (!artifact) throw fail(404, 'NOT_FOUND', 'Artifact requirement not found');
    artifact.status = 'WAIVED';
    artifact.waived = true;
    audit(req, { action: 'DOCUMENT_EXCEPTION', entity: 'claim', entityId: claim.id, diff: { artifact: artifact.name } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

/* ───────────────────────── evaluation & money ────────────────────────────── */

api.post('/claims/:id/evaluations', authenticate, requirePermission('evaluation:write'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const body = z.object({
      lossValue: z.number().positive(), liabilityPercent: z.number().min(0).max(100),
      recommendedSettlement: z.number().positive(), reserve: z.number().nonnegative(),
      findings: z.string().min(10),
    }).parse(req.body);
    claim.evaluation = {
      status: 'SUBMITTED', ...body, preparedBy: req.user.name,
      submittedAt: new Date().toISOString(),
      version: (claim.evaluation?.version ?? 0) + 1,
      checklist: claim.evaluation?.checklist ?? { siteVisit: true, evidence: true, liability: true, deductible: true },
    };
    claim.reserve = {
      amount: body.reserve,
      status: body.reserve > claim.authorityLimit ? 'PENDING_APPROVAL' : 'WITHIN_AUTHORITY',
      requestedBy: req.user.name, reviewedBy: null, reviewedAt: null,
      history: [...(claim.reserve.history ?? []), { type: 'POST', amount: body.reserve, at: new Date().toISOString(), by: req.user.name }],
    };
    audit(req, { action: 'EVALUATION_SUBMITTED', entity: 'claim', entityId: claim.id, diff: { reserve: body.reserve, version: claim.evaluation.version } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/reserve/review', authenticate, requirePermission('evaluation:review'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { decision, amount, reason } = z.object({
      decision: z.enum(['APPROVE', 'RETURN', 'MODIFY']),
      amount: z.number().nonnegative().optional(),
      reason: z.string().max(500).optional(),
    }).parse(req.body);
    if (claim.reserve.requestedBy === req.user.name) throw fail(403, 'SEPARATION_OF_DUTIES', 'The preparer cannot approve this reserve');
    if (decision === 'RETURN' && !reason) throw fail(422, 'REASON_REQUIRED', 'A return reason is required');
    if (decision === 'APPROVE' || decision === 'MODIFY') {
      const value = decision === 'MODIFY' ? amount : claim.reserve.amount;
      if (value > db().config.authorityLimits[req.user.role]?.[claim.segment]) throw fail(403, 'AUTHORITY_EXCEEDED', 'Amount exceeds your authority limit');
      claim.reserve.amount = value;
      claim.reserve.status = 'APPROVED';
      claim.reserve.reviewedBy = req.user.name;
      claim.reserve.reviewedAt = new Date().toISOString();
      claim.reserve.history.push({ type: 'APPROVED', amount: value, at: new Date().toISOString(), by: req.user.name });
    } else {
      claim.reserve.status = 'RETURNED';
      claim.reserve.history.push({ type: 'RETURNED', amount: claim.reserve.amount, at: new Date().toISOString(), by: req.user.name });
    }
    audit(req, { action: `RESERVE_${decision}`, entity: 'reserve', entityId: claim.id, diff: { amount: claim.reserve.amount, reason: reason ?? null } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/compliance', authenticate, requirePermission('compliance:review'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const { decision, reason } = z.object({ decision: z.enum(['CLEAR', 'HOLD', 'RELEASE']), reason: z.string().max(500).optional() }).parse(req.body);
    if (decision === 'HOLD' && !reason) throw fail(422, 'REASON_REQUIRED', 'A hold reason is required');
    if (decision === 'CLEAR') {
      claim.compliance.cleared = true;
      claim.compliance.reviewedBy = req.user.name;
      claim.compliance.hold = false;
    } else if (decision === 'HOLD') {
      claim.compliance.hold = true;
      claim.compliance.holdReason = reason;
      if (claim.status !== 'ON_HOLD') {
        claim.heldStatus = claim.status;
        claim.timeline.unshift({ at: new Date().toISOString(), from: claim.status, to: 'ON_HOLD', actor: req.user.name, role: req.user.role, reason });
        claim.status = 'ON_HOLD';
        claim.statusEnteredAt = new Date().toISOString();
      }
    } else {
      claim.compliance.hold = false;
      claim.compliance.reviewedBy = req.user.name;
      if (claim.status === 'ON_HOLD' && claim.heldStatus) {
        claim.timeline.unshift({ at: new Date().toISOString(), from: 'ON_HOLD', to: claim.heldStatus, actor: req.user.name, role: req.user.role, reason });
        claim.status = claim.heldStatus;
        claim.heldStatus = null;
        claim.statusEnteredAt = new Date().toISOString();
      }
    }
    audit(req, { action: `COMPLIANCE_${decision}`, entity: 'claim', entityId: claim.id, diff: { reason: reason ?? null } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/settlement/approve', authenticate, requirePermission('settlement:approve'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    if (claim.evaluation?.status !== 'SUBMITTED') throw fail(422, 'NO_EVALUATION', 'There is no submitted evaluation to approve');
    if (claim.evaluation.preparedBy === req.user.name) throw fail(403, 'SEPARATION_OF_DUTIES', 'The preparer of a settlement cannot approve it');
    if (claim.compliance.hold) throw fail(422, 'HOLD_ACTIVE', 'A compliance hold blocks settlement');
    const amount = claim.evaluation.recommendedSettlement;
    const limit = db().config.authorityLimits[req.user.role]?.[claim.segment];
    if (!limit || amount > limit) throw fail(403, 'AUTHORITY_EXCEEDED', 'Amount exceeds your authority limit');
    claim.approvals = [{ amount, preparedBy: claim.evaluation.preparedBy, approvedBy: req.user.name, approvedAt: new Date().toISOString(), status: 'APPROVED', withinAuthority: true }];
    audit(req, { action: 'SETTLEMENT_APPROVED', entity: 'settlement', entityId: claim.id, diff: { amount } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/payee/verify', authenticate, requirePermission('payee:verify'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    if (claim.payee.changedBy && claim.payee.changedBy === req.user.name) throw fail(403, 'SEPARATION_OF_DUTIES', 'The person who changed the bank details cannot verify them');
    claim.payee.verified = true;
    claim.payee.verifiedBy = req.user.name;
    claim.intakeChecklist.payee = true;
    audit(req, { action: 'PAYEE_VERIFIED', entity: 'payee', entityId: claim.id });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/payments', authenticate, requirePermission('payment:issue'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    if (!['PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(claim.status)) throw fail(422, 'NOT_READY', 'Claim is not ready for payment');
    if (!claim.approvals.some((a) => a.status === 'APPROVED')) throw fail(422, 'NO_APPROVAL', 'No approved settlement');
    if (!claim.payee.verified) throw fail(422, 'PAYEE_UNVERIFIED', 'Payee must be verified before payment');
    if (claim.blocks.some((b) => !b.resolvedAt)) throw fail(422, 'BLOCK_OPEN', 'A payment block is still open');
    const approver = claim.approvals.find((a) => a.status === 'APPROVED')?.approvedBy;
    if (approver === req.user.name) throw fail(403, 'SEPARATION_OF_DUTIES', 'The settlement approver cannot issue its payment');
    if (claim.payments.some((p) => p.status === 'PAID')) throw fail(409, 'ALREADY_PAID', 'This claim has already been paid');
    const amount = claim.approvals[0].amount;
    const payment = {
      id: randomUUID(), reference: `SIM-${Date.now().toString().slice(-8)}`, amount,
      status: 'PAID', issuedBy: req.user.name, issuedAt: new Date().toISOString(),
      reconciled: false, adapter: 'simulated',
    };
    claim.payments.push(payment);
    claim.status = 'PAID';
    claim.statusEnteredAt = payment.issuedAt;
    claim.timeline.unshift({ at: payment.issuedAt, from: 'PAYMENT_PENDING', to: 'PAID', actor: req.user.name, role: req.user.role, reason: `Payment ${payment.reference}` });
    db().tasks.filter((t) => t.claimId === claim.id && t.stage === 'PAYMENT_PENDING').forEach((t) => { t.status = 'DONE'; });
    audit(req, { action: 'PAYMENT_ISSUED', entity: 'payment', entityId: payment.id, diff: { amount, reference: payment.reference } });
    res.json({ payment, claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/payments/:id/reconcile', authenticate, requirePermission('payment:issue'), (req, res, next) => {
  try {
    for (const claim of db().claims) {
      const payment = claim.payments.find((p) => p.id === req.params.id);
      if (payment) {
        payment.reconciled = true;
        payment.reconciledBy = req.user.name;
        audit(req, { action: 'PAYMENT_RECONCILED', entity: 'payment', entityId: payment.id });
        return res.json({ payment, claim: summary(claim) });
      }
    }
    throw fail(404, 'NOT_FOUND', 'Payment not found');
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/blocks/:blockId/resolve', authenticate, requirePermission('payment:issue'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const block = claim.blocks.find((b) => b.id === req.params.blockId);
    if (!block) throw fail(404, 'NOT_FOUND', 'Block not found');
    block.resolvedAt = new Date().toISOString();
    block.resolvedBy = req.user.name;
    audit(req, { action: 'PAYMENT_BLOCK_RESOLVED', entity: 'claim', entityId: claim.id });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/claims/:id/closure', authenticate, requirePermission('closure:decide'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    if (claim.status !== 'PAID') throw fail(422, 'NOT_READY', 'Only a paid claim can be closed');
    if (claim.blocks.some((b) => !b.resolvedAt)) throw fail(422, 'BLOCK_OPEN', 'Resolve payment blocks first');
    claim.closure = { requestedBy: claim.adjusterId ? db().users.find((u) => u.id === claim.adjusterId)?.name : req.user.name, decidedBy: req.user.name, decidedAt: new Date().toISOString(), reason: 'Settlement complete' };
    claim.reserve.history.push({ type: 'RELEASE', amount: claim.reserve.amount, at: claim.closure.decidedAt, by: req.user.name });
    claim.reserve.amount = 0;
    applyTransition(claim, 'CLOSED', req.user, 'Settlement complete, reserves released');
    audit(req, { action: 'CLAIM_CLOSED', entity: 'claim', entityId: claim.id, diff: { reservesReleased: true } });
    res.json({ claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

/* ─────────────────────────────── agents ──────────────────────────────────── */

api.post('/claims/:id/agents/:agent', authenticate, requirePermission('agent:run'), (req, res, next) => {
  try {
    const claim = findClaim(req.params.id, req.user);
    const allowed = AGENT_PERMISSIONS[req.user.role] ?? [];
    if (!allowed.includes(req.params.agent)) throw fail(403, 'FORBIDDEN', 'Your role cannot run this agent');
    const result = runAgent(req.params.agent, claim, { adjuster: db().users.find((u) => u.role === 'ADJUSTER')?.name });
    const run = {
      id: randomUUID(), agent: result.agent, agentLabel: result.agentLabel, version: result.version,
      confidence: result.confidence, summary: result.rationale[0], humanDecision: 'PENDING',
      decidedBy: null, createdAt: result.createdAt, provider: 'beacon', fields: result.fields,
      rationale: result.rationale,
    };
    claim.aiRuns.unshift(run);
    audit(req, { action: 'AI_RUN', entity: 'claim', entityId: claim.id, diff: { agent: result.agent, version: result.version } });
    res.json({ run, fields: result.fields, claim: detail(claim, req.user) });
  } catch (err) {
    next(err);
  }
});

api.post('/agent-runs/:id/apply', authenticate, requirePermission('agent:run'), (req, res, next) => {
  try {
    let claim; let run;
    for (const c of db().claims) {
      run = c.aiRuns.find((r) => r.id === req.params.id);
      if (run) { claim = c; break; }
    }
    if (!claim || !canSeeClaim(req.user, claim)) throw fail(404, 'NOT_FOUND', 'Agent run not found');
    if (run.humanDecision !== 'PENDING') throw fail(409, 'ALREADY_DECIDED', 'This run has already been reviewed');
    if (run.agent === 'coverage-checker') {
      if (!can(req.user.role, 'coverage:verify')) throw fail(403, 'FORBIDDEN', 'Only a Claims Ops Manager can apply coverage');
      claim.coverage = { outcome: run.fields.outcome, clauses: run.fields.clauses ?? [], checks: run.fields.checks ?? [], checkedAt: new Date().toISOString(), by: req.user.name, confidence: run.confidence };
      if (run.fields.outcome === 'COVERED') claim.intakeChecklist.coverage = true;
    } else if (run.agent === 'triage-router') {
      claim.severity = run.fields.severity ?? claim.severity;
      claim.complexity = run.fields.complexity ?? claim.complexity;
    } else if (run.agent === 'reserve-recommender') {
      if (!can(req.user.role, 'evaluation:write')) throw fail(403, 'FORBIDDEN', 'Only the assigned adjuster can set a reserve');
      claim.reserve.amount = run.fields.point;
      claim.reserve.status = 'WITHIN_AUTHORITY';
      claim.reserve.requestedBy = req.user.name;
      claim.reserve.history.push({ type: 'POST', amount: run.fields.point, at: new Date().toISOString(), by: req.user.name });
    } else if (run.agent === 'denial-letter-drafter') {
      claim.denial = { ...(claim.denial ?? {}), letter: run.fields.body, reason: run.fields.citedClauses?.join(', '), letterApprovedBy: null };
    } else if (run.agent === 'subrogation-assessor') {
      claim.recovery = { target: run.fields.liableThirdParty, expected: run.fields.expectedRecovery, deadline: run.fields.limitationDeadline, status: 'DRAFT', createdBy: req.user.name };
    } else if (run.agent === 'intake-parser') {
      claim.amountClaimed = Number(run.fields.estimatedLoss) || claim.amountClaimed;
    }
    run.humanDecision = 'ACCEPTED';
    run.decidedBy = req.user.name;
    run.decidedAt = new Date().toISOString();
    audit(req, { action: 'AI_SUGGESTION_APPLIED', entity: 'claim', entityId: claim.id, diff: { agent: run.agent }, actorType: 'USER' });
    res.json({ claim: detail(claim, req.user), run });
  } catch (err) {
    next(err);
  }
});

api.post('/agent-runs/:id/discard', authenticate, requirePermission('agent:run'), (req, res, next) => {
  try {
    let claim; let run;
    for (const c of db().claims) {
      run = c.aiRuns.find((r) => r.id === req.params.id);
      if (run) { claim = c; break; }
    }
    if (!claim || !canSeeClaim(req.user, claim)) throw fail(404, 'NOT_FOUND', 'Agent run not found');
    if (run.humanDecision !== 'PENDING') throw fail(409, 'ALREADY_DECIDED', 'This run has already been reviewed');
    run.humanDecision = 'DISCARDED';
    run.decidedBy = req.user.name;
    run.decidedAt = new Date().toISOString();
    audit(req, { action: 'AI_SUGGESTION_DISCARDED', entity: 'claim', entityId: claim.id, diff: { agent: run.agent } });
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

/* ─────────────────────────── automation / queues ─────────────────────────── */

api.get('/automation/status', authenticate, requirePermission('autopilot:view'), (_req, res) => {
  res.json({ autopilot: db().autopilot, provider: env.aiProvider, summary: autopilotSummary(db()), agents: agentCatalogue() });
});

api.get('/automation/summary', authenticate, requirePermission('autopilot:view'), (_req, res) => {
  res.json({ summary: autopilotSummary(db()), actions: db().autopilotActions.slice(0, 40) });
});

api.put('/automation/autopilot', authenticate, requirePermission('autopilot:switch'), (req, res, next) => {
  try {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    db().autopilot.enabled = enabled;
    db().autopilot.switchBy = req.user.name;
    db().autopilot.switchedAt = new Date().toISOString();
    audit(req, { action: 'AUTOPILOT_SWITCHED', entity: 'autopilot', entityId: 'global', diff: { enabled } });
    res.json({ autopilot: db().autopilot });
  } catch (err) {
    next(err);
  }
});

api.post('/automation/autopilot/run', authenticate, requirePermission('autopilot:run'), (req, res) => {
  if (!db().autopilot.enabled) return res.status(409).json({ error: { code: 'AUTOPILOT_OFF', message: 'Auto-Pilot is switched off' } });
  const result = autopilotSweep(db(), { actor: req.user });
  db().autopilotSweepCount = (db().autopilotSweepCount ?? 0) + 1;
  audit(req, { action: 'AI_AUTOPILOT_SWEEP', entity: 'autopilot', entityId: 'global', diff: { automated: result.intake + result.documents + result.routing + result.precomputed, escalated: result.escalated }, actorType: 'AGENT' });
  return res.json({ result, summary: autopilotSummary(db()) });
});

api.get('/queues/:name', authenticate, requirePermission('claim:read'), (req, res) => {
  const scope = {
    intake: ['SUBMITTED', 'POLICY_VERIFICATION'],
    documents: ['DOCUMENTS_REQUIRED', 'DOCUMENT_REVIEW'],
    reserves: ['RESERVE_APPROVAL'],
    compliance: ['COMPLIANCE_REVIEW', 'ON_HOLD'],
    payments: ['PAYMENT_PENDING', 'PAYMENT_FAILED'],
    closure: ['SETTLEMENT_APPROVAL', 'PAID'],
    assignment: ['ADJUSTER_ASSIGNMENT'],
  }[req.params.name];
  if (!scope) throw fail(404, 'NOT_FOUND', 'Unknown queue');
  const rows = db().claims.filter((c) => canSeeClaim(req.user, c) && scope.includes(c.status)).map(summary);
  res.json({ queue: req.params.name, data: rows, total: rows.length });
});

/* ──────────────────────────────── tasks ──────────────────────────────────── */

api.get('/tasks', authenticate, (req, res) => {
  const mine = req.query.scope === 'all'
    ? db().tasks
    : db().tasks.filter((t) => t.ownerId === req.user.id || t.ownerRole === req.user.role);
  const rows = mine
    .filter((t) => (req.query.status ? t.status === req.query.status : true))
    .map((t) => {
      const claim = db().claims.find((c) => c.id === t.claimId);
      return { ...t, overdue: new Date(t.dueAt) < new Date(), claim: claim ? summary(claim) : null };
    })
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  res.json({ data: rows, total: rows.length });
});

api.patch('/tasks/:id', authenticate, (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(['OPEN', 'DONE', 'CANCELLED']) }).parse(req.body);
    const task = db().tasks.find((t) => t.id === req.params.id);
    if (!task) throw fail(404, 'NOT_FOUND', 'Task not found');
    if (req.user.role !== 'COMPLIANCE' && task.ownerId !== req.user.id && task.ownerRole !== req.user.role) {
      throw fail(403, 'FORBIDDEN', 'This task belongs to another queue');
    }
    task.status = status;
    task.completedAt = status === 'DONE' ? new Date().toISOString() : null;
    const claim = db().claims.find((c) => c.id === task.claimId);
    if (claim) claim.blockingTasks = db().tasks.filter((t) => t.claimId === claim.id && t.status === 'OPEN' && t.blocking).length;
    audit(req, { action: `TASK_${status}`, entity: 'task', entityId: task.id });
    res.json({ task });
  } catch (err) {
    next(err);
  }
});

/* ───────────────────────── notifications & reports ───────────────────────── */

api.get('/notifications', authenticate, (req, res) => {
  const rows = db().notifications
    .filter((n) => n.userId === req.user.id)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 50);
  res.json({ data: rows, unread: rows.filter((n) => !n.read).length });
});

api.post('/notifications/read-all', authenticate, (req, res) => {
  db().notifications.filter((n) => n.userId === req.user.id).forEach((n) => { n.read = true; });
  res.json({ ok: true });
});

api.get('/reports/summary', authenticate, requirePermission('report:read'), (_req, res) => {
  const claims = db().claims;
  const stageCounts = STAGES.map((stage) => ({
    stage,
    claims: claims.filter((c) => stageProgress(c.status).stage === stage).length,
  }));
  const workload = db().users.filter((u) => u.role === 'ADJUSTER').map((u) => ({
    name: u.name,
    open: claims.filter((c) => c.adjusterId === u.id && !['CLOSED', 'REJECTED'].includes(c.status)).length,
    resolved: claims.filter((c) => c.adjusterId === u.id && ['CLOSED', 'REJECTED'].includes(c.status)).length,
  }));
  const payments = claims.flatMap((c) => c.payments);
  res.json({
    stageCounts,
    workload,
    totals: {
      open: claims.filter((c) => !['CLOSED', 'REJECTED'].includes(c.status)).length,
      closed: claims.filter((c) => c.status === 'CLOSED').length,
      rejected: claims.filter((c) => c.status === 'REJECTED').length,
      paid: payments.filter((p) => p.status === 'PAID').reduce((s, p) => s + p.amount, 0),
      reserve: claims.reduce((s, c) => s + c.reserve.amount, 0),
      fraudFlags: claims.filter((c) => c.fraudScore >= 60).length,
      recoveries: claims.reduce((s, c) => s + (c.recovery?.expected ?? 0), 0),
    },
    slaBreached: claims.filter((c) => !['CLOSED', 'REJECTED', 'PAID'].includes(c.status) && slaFor(c).breached).length,
    autopilot: autopilotSummary(db()),
  });
});

/* ────────────────────────── governance & admin ───────────────────────────── */

api.get('/audit-logs', authenticate, requirePermission('audit:read'), (req, res) => {
  const page = Number(req.query.page ?? 1);
  const size = Math.min(100, Number(req.query.pageSize ?? 30));
  res.json({ data: db().auditLogs.slice((page - 1) * size, page * size), total: db().auditLogs.length, page, pageSize: size });
});

api.get('/audit-logs/verify', authenticate, requirePermission('audit:read'), (_req, res) => {
  const rows = [...db().auditLogs].reverse();
  let prevHash = 'GENESIS';
  let broken = null;
  rows.forEach((row) => {
    const body = {
      seq: row.seq, at: row.at, actor: row.actor, actorType: row.actorType, role: row.role,
      action: row.action, entity: row.entity, entityId: row.entityId, requestId: row.requestId,
      diff: row.diff, prevHash,
    };
    const expected = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    if (row.prevHash !== prevHash || row.hash !== expected) broken = broken ?? row.seq;
    prevHash = row.hash;
  });
  res.json({ valid: !broken, entries: rows.length, firstBrokenSeq: broken, verifiedAt: new Date().toISOString() });
});

api.get('/admin/users', authenticate, requirePermission('users:manage'), (_req, res) => {
  res.json({
    data: db().users.map((u) => ({
      ...publicUser(u),
      openClaims: db().claims.filter((c) => c.adjusterId === u.id || c.clientId === u.id).length,
    })),
  });
});

/** Provision a staff account directly (used by administrators). */
api.post('/admin/users', authenticate, requirePermission('users:manage'), async (req, res, next) => {
  try {
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(160),
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(),
      role: z.string().max(40),
      title: z.string().trim().max(120).optional(),
      password: z.string().min(10).max(200),
    }).parse(req.body);
    if (!ROLES[body.role] || ['CLIENT', 'SYSTEM'].includes(body.role)) throw fail(422, 'INVALID_ROLE', 'Choose a staff role');
    const email = body.email.toLowerCase();
    if (db().users.some((u) => u.email.toLowerCase() === email)) throw fail(409, 'EMAIL_TAKEN', 'That email already has an account');
    const username = (body.username ?? email.split('@')[0]).toLowerCase();
    if (db().users.some((u) => (u.username ?? '').toLowerCase() === username)) throw fail(409, 'USERNAME_TAKEN', 'That username is already taken');

    const user = {
      id: randomUUID(), username, email, name: body.name, role: body.role, title: body.title ?? null,
      passwordHash: await hashPassword(body.password), active: true, requestedRole: null,
      city: null, phoneEnc: null, mfa: false, authority: null,
      createdAt: new Date().toISOString(), lastLoginAt: null, mustChangePassword: false,
    };
    db().users.push(user);
    audit(req, { action: 'USER_CREATED', entity: 'user', entityId: user.id, diff: { role: user.role, email } });
    res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

api.patch('/admin/users/:id', authenticate, requirePermission('users:manage'), async (req, res, next) => {
  try {
    const user = db().users.find((u) => u.id === req.params.id);
    if (!user) throw fail(404, 'NOT_FOUND', 'User not found');
    const { active, role, password } = z.object({
      active: z.boolean().optional(),
      role: z.string().optional(),
      password: z.string().min(10).max(200).optional(),
    }).parse(req.body);
    if (user.id === req.user.id) throw fail(409, 'SELF_EDIT', 'You cannot change your own role or status here — use your account menu');
    if (role && role !== user.role) {
      if (!ROLES[role] || role === 'SYSTEM') throw fail(422, 'INVALID_ROLE', 'Unknown role');
      if (user.role === 'CLIENT' || role === 'CLIENT') throw fail(422, 'INVALID_ROLE', 'Client and staff roles cannot be swapped');
      const from = user.role;
      user.role = role;
      user.requestedRole = null;
      audit(req, { action: 'ROLE_CHANGED', entity: 'user', entityId: user.id, diff: { from, to: role } });
    }
    if (typeof active === 'boolean') {
      user.active = active;
      if (active && user.requestedRole) user.requestedRole = null;
      audit(req, { action: active ? 'USER_ENABLED' : 'USER_DISABLED', entity: 'user', entityId: user.id });
    }
    if (password) {
      user.passwordHash = await hashPassword(password);
      user.mustChangePassword = true;
      audit(req, { action: 'PASSWORD_RESET', entity: 'user', entityId: user.id });
    }
    res.json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

api.get('/admin/permissions', authenticate, requirePermission('users:manage'), (_req, res) => {
  res.json({ roles: ROLES, permissions: PERMISSIONS });
});

api.get('/config/segments', authenticate, (_req, res) => {
  res.json({ segments: db().config.segments, authorityLimits: db().config.authorityLimits });
});

api.post('/config/segments/:segment', authenticate, requirePermission('config:propose'), (req, res, next) => {
  try {
    const segment = db().config.segments[req.params.segment];
    if (!segment) throw fail(404, 'NOT_FOUND', 'Unknown segment');
    const { slaHours, fraudReviewThreshold, escalationHours } = z.object({
      slaHours: z.record(z.number().positive()).optional(),
      fraudReviewThreshold: z.number().min(0).max(100).optional(),
      escalationHours: z.number().positive().optional(),
    }).parse(req.body);
    segment.pendingApproval = {
      proposedBy: req.user.name, proposedAt: new Date().toISOString(),
      changes: { slaHours, fraudReviewThreshold, escalationHours },
    };
    audit(req, { action: 'SEGMENT_CONFIG_PROPOSED', entity: 'config', entityId: req.params.segment });
    res.json({ segment });
  } catch (err) {
    next(err);
  }
});

api.post('/config/segments/:segment/decision', authenticate, requirePermission('config:approve'), (req, res, next) => {
  try {
    const segment = db().config.segments[req.params.segment];
    if (!segment?.pendingApproval) throw fail(422, 'NO_PROPOSAL', 'There is no pending proposal');
    if (segment.pendingApproval.proposedBy === req.user.name) throw fail(403, 'FOUR_EYES', 'A second person must approve this change');
    const { decision } = z.object({ decision: z.enum(['APPROVE', 'REJECT']) }).parse(req.body);
    if (decision === 'APPROVE') {
      const { changes } = segment.pendingApproval;
      if (changes.slaHours) segment.slaHours = { ...segment.slaHours, ...changes.slaHours };
      if (changes.fraudReviewThreshold != null) segment.fraudReviewThreshold = changes.fraudReviewThreshold;
      if (changes.escalationHours != null) segment.escalationHours = changes.escalationHours;
    }
    audit(req, { action: decision === 'APPROVE' ? 'SEGMENT_CONFIG_APPROVED' : 'SEGMENT_CONFIG_REJECTED', entity: 'config', entityId: req.params.segment });
    segment.pendingApproval = null;
    res.json({ segment });
  } catch (err) {
    next(err);
  }
});

api.get('/customers', authenticate, requirePermission('customer:read'), (_req, res) => {
  const clients = db().users.filter((u) => u.role === 'CLIENT').map((c) => ({
    ...publicUser(c),
    claims: db().claims.filter((cl) => cl.clientId === c.id).length,
    policies: db().policies.filter((p) => p.clientId === c.id).length,
    consents: db().consents.filter((x) => x.userId === c.id),
    possibleDuplicate: db().users.filter((u) => u.role === 'CLIENT' && u.id !== c.id && u.name === c.name).length > 0,
  }));
  res.json({ data: clients, total: clients.length });
});

api.get('/customers/export', authenticate, requirePermission('customer:export'), (_req, res) => {
  const clients = db().users.filter((u) => u.role === 'CLIENT');
  const header = 'id,name,email,city,claims,consents\n';
  const rows = clients.map((c) => {
    const consent = db().consents.filter((x) => x.userId === c.id).map((x) => `${x.purpose}:${x.granted ? 'granted' : 'withdrawn'}`).join('|');
    return [c.id, c.name, c.email, c.city ?? '', db().claims.filter((cl) => cl.clientId === c.id).length, `"${consent}"`].join(',');
  }).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nexusclaim-dsr-export.csv"');
  res.send(header + rows);
});

api.get('/consents', authenticate, requirePermission('customer:read'), (_req, res) => {
  res.json({
    data: db().consents.map((c) => ({ ...c, user: db().users.find((u) => u.id === c.userId)?.name ?? 'Unknown' })),
  });
});

api.get('/integrations', authenticate, requirePermission('integration:read'), (_req, res) => {
  res.json(db().integrations);
});

api.get('/health', (_req, res) => {
  res.json({
    status: 'ok', service: 'nexusclaim-api', version: '1.0.0',
    uptimeSeconds: Math.round(process.uptime()), provider: env.aiProvider,
    storage: databaseEnabled() ? 'postgres' : 'memory',
    claims: db().claims.length, at: new Date().toISOString(),
  });
});

/* ─────────────────────────── error observability ─────────────────────────── */

const clientErrorLimiter = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
});

// The SPA reports failures it caught itself (render crashes, failed requests) so
// the operator console shows the same picture the user saw. Public on purpose:
// a crash before sign-in still deserves a record, and no claim data is accepted.
api.post('/errors/client', clientErrorLimiter, (req, res) => {
  const parsed = z.object({
    message: z.string().min(1).max(1000),
    stack: z.string().max(4000).optional(),
    code: z.string().max(80).optional(),
    kind: z.enum(['api', 'network', 'runtime', 'render']).default('runtime'),
    status: z.number().int().min(100).max(599).optional(),
    route: z.string().max(300).optional(),
    requestId: z.string().max(80).optional(),
  }).safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'The error report is malformed', details: parsed.error.issues, requestId: req.id },
    });
  }

  const { message, stack, code, kind, status, route, requestId } = parsed.data;
  const entry = recordError({
    req,
    error: { message, stack },
    status: status ?? 500,
    code: code ?? 'CLIENT_ERROR',
    source: 'client',
    context: { route, requestId },
  });
  if (kind === 'render') console.error(`[client:${route ?? 'unknown'}] ${message}`);
  res.status(202).json({ received: true, id: entry.id, requestId: req.id });
});

// Read-only window on recent failures for Claims Managers, Compliance and the
// payment desk — the same people who read the audit trail.
api.get('/errors/recent', authenticate, requirePermission('audit:read'), (req, res) => {
  const limit = Number(req.query.limit) || 50;
  res.json({ data: recentErrors(limit), stats: errorStats(), at: new Date().toISOString() });
});

api.get('/system', authenticate, requirePermission('users:manage'), async (_req, res, next) => {
  try {
    res.json({
      node: process.version, env: env.nodeEnv, aiProvider: env.aiProvider,
      autopilot: db().autopilot, uptimeSeconds: Math.round(process.uptime()),
      counts: { users: db().users.length, claims: db().claims.length, tasks: db().tasks.length, auditEntries: db().auditLogs.length },
      integrations: db().integrations.runs.length,
      storage: databaseEnabled() ? 'Neon PostgreSQL · schema nexusclaim' : 'In-memory reference store',
      database: await databaseStats().catch((error) => ({ engine: 'unavailable', error: error.message })),
      errors: errorStats(),
    });
  } catch (err) {
    next(err);
  }
});
