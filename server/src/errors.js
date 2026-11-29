/**
 * Global error plumbing.
 *
 * Every failure — thrown by a route, a middleware, the JSON body parser or a
 * background sweep — is normalised here and rendered through the single error
 * envelope the SPA expects:
 *
 *   { error: { code, message, details, requestId } }
 *
 * The last few errors are also kept in a small ring buffer so an authorised
 * user can look at them in Administration → System (and the API exposes them
 * at GET /api/errors/recent). Nothing here logs request bodies, tokens or
 * personal data: those never reach this module.
 */

const MAX_RECENT = 100;
const recent = [];
let total = 0;

const STATUS_FALLBACK = { 400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 422: 'UNPROCESSABLE', 429: 'RATE_LIMITED', 500: 'INTERNAL_ERROR', 503: 'UNAVAILABLE' };

/** Turn anything thrown anywhere in the stack into a stable, client-safe shape. */
export function normaliseError(err) {
  if (!err) {
    return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong.' };
  }

  // body-parser failures arrive without a status we can trust.
  if (err.type === 'entity.parse.failed') {
    return { status: 400, code: 'INVALID_JSON', message: 'The request body is not valid JSON.' };
  }
  if (err.type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The request body is larger than the 1 MB limit.' };
  }
  if (err.type === 'encoding.unsupported') {
    return { status: 415, code: 'UNSUPPORTED_ENCODING', message: 'That content encoding is not supported.' };
  }
  if (err.name === 'ZodError') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Some fields need attention.', details: err.issues };
  }
  if (err.name === 'SyntaxError' && /JSON/i.test(err.message)) {
    return { status: 400, code: 'INVALID_JSON', message: 'The request body is not valid JSON.' };
  }

  const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  const code = err.code ?? STATUS_FALLBACK[status] ?? 'INTERNAL_ERROR';
  const message = status >= 500 && !err.expose
    ? 'Something went wrong on our side. Quote the request ID to support.'
    : err.message || 'The request could not be completed.';
  return { status, code, message, details: err.details ?? undefined };
}

/** Keep a bounded, redacted record of failures for the operator console. */
export function recordError({ req, error, status, code, source = 'server', context = {} }) {
  total += 1;
  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    source,
    status,
    code,
    message: source === 'client' ? String(error.message ?? '').slice(0, 500) : String(error.message ?? code).slice(0, 500),
    method: req?.method ?? context.method ?? null,
    path: context.route ?? req?.path ?? req?.originalUrl ?? null,
    requestId: req?.id ?? null,
    actor: req?.user ? `${req.user.name} (${req.user.role})` : context.actor ?? null,
    stack: source === 'client' ? String(error.stack ?? '').slice(0, 2000) : undefined,
  };
  recent.unshift(entry);
  if (recent.length > MAX_RECENT) recent.length = MAX_RECENT;
  return entry;
}

export function recentErrors(limit = 50) {
  return recent.slice(0, Math.max(1, Math.min(limit, MAX_RECENT)));
}

export function errorStats() {
  return {
    total,
    retained: recent.length,
    lastAt: recent[0]?.at ?? null,
    lastErrorReported: recent[0]?.message ?? null,
  };
}
