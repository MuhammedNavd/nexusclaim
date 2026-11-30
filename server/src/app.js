import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { env } from './env.js';
import { api } from './routes.js';
import { normaliseError, recordError } from './errors.js';
import { persist } from './db.js';
import { getDb } from './store.js';

/**
 * One app factory shared by the long-running API (src/index.js) and the
 * serverless entry point (api/index.js at the repo root), so local behaviour
 * and deployed behaviour cannot drift.
 */
export function createApp({ serveSpa = false, staticDir = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (env.isProd) app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: false, // the SPA is served by the static host, not this API
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));
  app.use(cors({
    origin: env.appOrigin.split(',').map((o) => o.trim()),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  }));
  // 10 MB documents are carried as base64 (≈13.4 MB JSON), so the parser limit
  // is set just above the largest accepted upload.
  app.use(express.json({ limit: '15mb' }));

  app.use((req, res, next) => {
    req.id = req.header('X-Request-Id') ?? randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
  });

  // Every mutation is flushed to PostgreSQL before the response leaves, so a
  // serverless instance cannot be frozen mid-write. Failures are logged and the
  // response still goes out: a write problem must not hide the real result.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const send = res.json.bind(res);
    let flushed = false;
    res.json = (payload) => {
      if (flushed || res.statusCode >= 500) return send(payload);
      flushed = true;
      const state = getDb();
      if (!state) return send(payload);
      persist(state)
        .catch((error) => console.error(`[${req.id}] persistence failed:`, error.message))
        .finally(() => send(payload));
      return res;
    };
    next();
  });

  app.use('/api', api);

  app.get('/', (_req, res) => {
    res.json({ service: 'NexusClaim API', docs: '/api/health', version: '1.0.0' });
  });

  if (serveSpa && staticDir) {
    app.use(express.static(staticDir));
    app.get('*', (_req, res) => res.sendFile('index.html', { root: staticDir }));
  }

  /* ── 404 for anything the routers did not claim ───────────────────────────── */
  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: req.id } });
  });

  /* ── the global error filter ─────────────────────────────────────────────── */
  // Express 5 forwards rejected promises here automatically, so no route needs
  // its own try/catch just to keep the process alive.
  app.use((err, req, res, _next) => {
    const { status, code, message, details } = normaliseError(err);
    recordError({ req, error: err, status, code });
    if (status >= 500) {
      console.error(`[${req.id}] ${req.method} ${req.originalUrl} → ${status} ${code}:`, err?.stack ?? err);
    }
    if (res.headersSent) return;
    res.status(status).json({
      error: {
        code,
        message,
        details: details ?? undefined,
        requestId: req.id,
      },
    });
  });

  return app;
}
