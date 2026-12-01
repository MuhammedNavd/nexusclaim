/**
 * Server-side session registry.
 *
 * A signed JWT proves who signed in, but not that the person is still there: it
 * stays cryptographically valid until it expires. Every token therefore carries
 * a session id (`sid`) that must still be alive in this registry, and a session
 * stays alive only while it is used. Ten minutes of silence ends it, so a token
 * copied out of the browser stops working long before its JWT lifetime does.
 *
 * Cost control, since this sits on the path of every authenticated request:
 *   - a verified session is answered from an in-process cache for up to a
 *     minute, so a busy session costs one database statement a minute rather
 *     than one per request;
 *   - that one statement both authorises and records the activity, and uses the
 *     database's own `now()` so instance clock skew cannot stretch a session;
 *   - a cache hit is only trusted while the session is inside the idle window,
 *     so the limit itself is never cached.
 *
 * Signing out revokes the row and forgets the cached entry, so the token is
 * rejected on this instance immediately and everywhere else within one cache
 * window.
 */
import { randomUUID } from 'node:crypto';
import {
  databaseEnabled, insertSession, listSessions, pruneSessions, revokeSessionRecord, revokeUserSessions, touchSession,
} from './db.js';
import { env } from './env.js';

/**
 * The idle window, from SESSION_IDLE_MINUTES. The API returns this value to the
 * web client on sign-in and /auth/me, so the tab's timer and this check use the
 * same number instead of two hard-coded copies.
 */
export const IDLE_SECONDS = env.sessionIdleMinutes * 60;
export const IDLE_MS = IDLE_SECONDS * 1000;

/** How long a verified request may be served without asking the database. */
const CACHE_TTL_MS = 60_000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

const cache = new Map(); // sessionId -> { userId, lastSeen, checkedAt }
const local = new Map(); // fallback store when no DATABASE_URL is configured
let prunedAt = 0;

function remember(sessionId, userId) {
  const at = Date.now();
  cache.set(sessionId, { userId, lastSeen: at, checkedAt: at });
}

/** Called on sign-in and registration: opens a session for the new token. */
export async function startSession(user, req) {
  const id = randomUUID();
  if (databaseEnabled()) {
    await insertSession({ id, userId: user.id, userAgent: req.headers['user-agent'] ?? null });
    if (Date.now() - prunedAt > PRUNE_INTERVAL_MS) {
      prunedAt = Date.now();
      // Housekeeping must never hold up a sign-in.
      pruneSessions().catch((error) => console.error('[sessions] prune failed:', error.message));
    }
  } else {
    const at = Date.now();
    local.set(id, { userId: user.id, userAgent: req.headers['user-agent'] ?? null, createdAt: at, lastSeen: at });
  }
  remember(id, user.id);
  return id;
}

/**
 * Returns the session when it is still alive, and records the activity.
 * `null` means unknown, revoked, owned by someone else, or idle for too long —
 * the caller answers 401 either way.
 */
export async function verifySession(sessionId, userId) {
  if (!sessionId || !userId) return null;
  const now = Date.now();
  const cached = cache.get(sessionId);

  // Hot path: seen recently by this instance and not idle.
  if (
    cached &&
    cached.userId === userId &&
    now - cached.checkedAt < CACHE_TTL_MS &&
    now - cached.lastSeen < IDLE_MS
  ) {
    cached.lastSeen = now;
    return { id: sessionId, userId };
  }

  let alive = false;
  if (databaseEnabled()) {
    alive = Boolean(await touchSession({ id: sessionId, userId, idleSeconds: IDLE_SECONDS }));
  } else {
    const record = local.get(sessionId);
    if (record && record.userId === userId && now - record.lastSeen < IDLE_MS) {
      record.lastSeen = now;
      alive = true;
    }
  }

  if (!alive) {
    cache.delete(sessionId);
    local.delete(sessionId);
    return null;
  }
  remember(sessionId, userId);
  return { id: sessionId, userId };
}

/**
 * The user's live sessions, newest first, with the calling one flagged. Idle
 * sessions are omitted: they can never be used again.
 */
export async function listUserSessions(userId, currentId) {
  if (!databaseEnabled()) {
    const now = Date.now();
    return [...local.entries()]
      .filter(([, record]) => record.userId === userId && now - record.lastSeen < IDLE_MS)
      .map(([id, record]) => ({
        id,
        current: id === currentId,
        userAgent: record.userAgent ?? null,
        createdAt: new Date(record.createdAt).toISOString(),
        lastSeenAt: new Date(record.lastSeen).toISOString(),
      }))
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  const rows = await listSessions({ userId, idleSeconds: IDLE_SECONDS });
  return rows.map((row) => ({
    id: row.id,
    current: row.id === currentId,
    userAgent: row.user_agent ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    lastSeenAt: new Date(row.last_seen_at).toISOString(),
  }));
}

/**
 * Ends every other session the user has, keeping the caller signed in. This is
 * what makes a password change a real reset: tokens held elsewhere stop working.
 */
export async function endOtherSessions(userId, keepSessionId) {
  const forgotten = new Set();
  for (const [id, entry] of cache) {
    if (entry.userId === userId && id !== keepSessionId) {
      cache.delete(id);
      forgotten.add(id);
    }
  }
  for (const [id, record] of local) {
    if (record.userId === userId && id !== keepSessionId) {
      local.delete(id);
      forgotten.add(id);
    }
  }
  if (!databaseEnabled()) return forgotten.size;
  try {
    const revoked = await revokeUserSessions({ userId, exceptId: keepSessionId });
    return revoked.length;
  } catch (error) {
    // The password is already changed; report the failure without hiding it.
    console.error('[sessions] revoking other sessions failed:', error.message);
    return forgotten.size;
  }
}

/** Sign-out: revoke the row, then forget anything cached about it. */
export async function endSession(sessionId) {
  if (!sessionId) return;
  cache.delete(sessionId);
  local.delete(sessionId);
  if (!databaseEnabled()) return;
  try {
    await revokeSessionRecord(sessionId);
  } catch (error) {
    // The client is signing out either way; the idle window ends the row.
    console.error('[sessions] revoke failed:', error.message);
  }
}
