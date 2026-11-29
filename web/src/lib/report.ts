/**
 * One channel for every failure the browser can see.
 *
 * The API client, React's error boundary and the window-level handlers all
 * publish here; the <ErrorToaster> component subscribes and shows a pop-up.
 * Reports are also forwarded to POST /api/errors/client so the operator console
 * in Administration shows what the user actually hit.
 */
export type AppErrorKind = 'api' | 'network' | 'runtime' | 'render';

export interface AppErrorEntry {
  id: string;
  at: number;
  kind: AppErrorKind;
  message: string;
  detail?: string;
  code?: string;
  status?: number;
  requestId?: string;
  route?: string;
}

type Listener = (entry: AppErrorEntry) => void;

const listeners = new Set<Listener>();
const history: AppErrorEntry[] = [];
let inFlight = 0;

export function subscribeAppErrors(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function appErrorHistory() {
  return [...history];
}

export function reportAppError(input: Omit<AppErrorEntry, 'id' | 'at'>) {
  const entry: AppErrorEntry = {
    ...input,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    route: input.route ?? (typeof window === 'undefined' ? undefined : window.location.pathname),
  };
  history.unshift(entry);
  if (history.length > 50) history.length = 50;
  listeners.forEach((listener) => listener(entry));
  void forwardToApi(entry);
  return entry;
}

async function forwardToApi(entry: AppErrorEntry) {
  // A network failure cannot be forwarded, and a failing reporter must never
  // cause a second pop-up, so this is deliberately silent and capped.
  if (entry.kind === 'network' || inFlight >= 4) return;
  inFlight += 1;
  try {
    await fetch('/api/errors/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        message: entry.message.slice(0, 1000),
        detail: undefined,
        code: entry.code,
        kind: entry.kind,
        status: entry.status,
        route: entry.route,
        requestId: entry.requestId,
      }),
    });
  } catch {
    /* the reporter itself must never throw */
  } finally {
    inFlight -= 1;
  }
}

/** Window-level handlers: uncaught errors and rejected promises. */
export function installGlobalErrorHandlers() {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (event) => {
    // Resource load failures (img/script) also fire here without `error`.
    if (!event.error && !event.message) return;
    reportAppError({
      kind: 'runtime',
      message: event.message || 'A script failed to run',
      detail: event.error instanceof Error ? event.error.stack : undefined,
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    reportAppError({
      kind: 'runtime',
      message: reason instanceof Error ? reason.message : String(reason ?? 'A promise was rejected'),
      detail: reason instanceof Error ? reason.stack : undefined,
    });
  });
}
