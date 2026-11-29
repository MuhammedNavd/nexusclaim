import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { reportAppError, subscribeAppErrors, type AppErrorEntry } from '../lib/report';

const KIND_TITLE: Record<AppErrorEntry['kind'], string> = {
  api: 'Request failed',
  network: 'Connection problem',
  runtime: 'Application error',
  render: 'This screen stopped rendering',
};

const AUTO_DISMISS_MS = 10_000;

/**
 * The visible half of the global error handler: every failure reported through
 * lib/report (API failures, uncaught exceptions, rejected promises, render
 * crashes) surfaces here as a dismissible pop-up with the request ID the user
 * can quote to support.
 */
export function ErrorToaster() {
  const [items, setItems] = useState<AppErrorEntry[]>([]);
  const timers = useRef(new Map<string, number>());

  useEffect(() => {
    const dismiss = (id: string) => {
      window.clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setItems((current) => current.filter((item) => item.id !== id));
    };

    const unsubscribe = subscribeAppErrors((entry) => {
      setItems((current) => {
        // StrictMode double-invokes effects; identical failures within 4s are one pop-up.
        const duplicate = current.some(
          (item) => item.message === entry.message && item.code === entry.code && entry.at - item.at < 4000,
        );
        if (duplicate) return current;
        return [...current, entry].slice(-3);
      });
      timers.current.set(entry.id, window.setTimeout(() => dismiss(entry.id), AUTO_DISMISS_MS));
    });

    const activeTimers = timers.current;
    return () => {
      unsubscribe();
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-20 z-[100] flex flex-col items-end gap-2 sm:inset-x-auto sm:bottom-4 sm:right-4"
      role="region"
      aria-label="Application errors"
    >
      {items.map((entry) => (
        <div
          key={entry.id}
          role="alert"
          className="pointer-events-auto w-full rounded-2xl border border-rose-200 bg-white p-3.5 shadow-[0_18px_40px_-18px_rgba(20,10,50,0.45)] sm:w-[380px]"
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-rose-50 text-rose-600">
              <AlertTriangle size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold text-rose-700">{KIND_TITLE[entry.kind]}</p>
              <p className="mt-0.5 break-words text-[13px] leading-snug text-ink">{entry.message}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
                {entry.code && <span className="rounded bg-canvas px-1.5 py-0.5 font-mono">{entry.code}</span>}
                {entry.status ? <span>HTTP {entry.status}</span> : null}
                {entry.requestId && <span className="font-mono">req {entry.requestId.slice(0, 8)}</span>}
                {entry.route && <span className="truncate">{entry.route}</span>}
              </p>
            </div>
            <button
              type="button"
              aria-label="Dismiss error"
              className="ml-1 rounded-lg p-1 text-muted transition hover:bg-canvas hover:text-ink"
              onClick={() => setItems((current) => current.filter((item) => item.id !== entry.id))}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

interface BoundaryState {
  error: Error | null;
}

/**
 * A render crash used to leave a blank white page. Anything React cannot render
 * now becomes an explained screen with the error text, request/session context
 * and a way out.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    reportAppError({
      kind: 'render',
      message: error.message || 'A component threw while rendering',
      detail: `${error.stack ?? ''}\n${info.componentStack ?? ''}`.trim(),
    });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="grid min-h-[70vh] place-items-center px-5 py-12">
        <div className="w-full max-w-lg rounded-2xl border border-line bg-white p-6 text-center shadow-[0_24px_60px_-40px_rgba(25,23,49,0.5)]">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertTriangle size={22} />
          </span>
          <h1 className="mt-3 text-lg font-semibold text-ink">This screen could not be displayed</h1>
          <p className="mt-1.5 text-sm text-muted">
            The rest of the app is fine. Reload to continue — if it happens again, send this text to support.
          </p>
          <p className="mt-3 break-words rounded-xl bg-canvas px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-rose-700">
            {error.message}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
              <RefreshCw size={15} /> Reload
            </button>
            <a className="btn-ghost" href="/">Back to the dashboard</a>
          </div>
          <details className="mt-4 text-left">
            <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-muted">Technical detail</summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl bg-ink/95 p-3 font-mono text-[10.5px] leading-relaxed text-white/80">
              {error.stack ?? error.message}
            </pre>
          </details>
        </div>
      </div>
    );
  }
}
