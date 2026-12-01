import { randomBytes } from 'node:crypto';

const isProd = process.env.NODE_ENV === 'production';

/**
 * Secrets policy (see docs/SECRETS-AND-ENVIRONMENTS.md):
 *  - Production MUST inject JWT_SECRET / FIELD_ENCRYPTION_KEY / DATABASE_URL.
 *  - Development gets an ephemeral, per-boot secret so the repo never carries
 *    a default credential. Sessions simply reset when the dev server restarts.
 */
function secret(name, { requiredInProd = true } = {}) {
  const value = process.env[name];
  if (value && value.trim().length >= 24) return value.trim();
  if (isProd && requiredInProd) {
    throw new Error(`[config] ${name} must be injected in production (>=24 chars)`);
  }
  const ephemeral = randomBytes(48).toString('base64url');
  console.warn(`[config] ${name} not set — using an ephemeral development value`);
  return ephemeral;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 8787,
  appOrigin: process.env.APP_ORIGIN ?? 'http://127.0.0.1:5173',
  jwtSecret: secret('JWT_SECRET'),
  fieldKey: secret('FIELD_ENCRYPTION_KEY'),
  cronSecret: process.env.CRON_SECRET ?? '',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 8),
  // Idle window, enforced by the API on every request and handed to the web
  // client on sign-in and /auth/me so the two cannot disagree. Clamped to
  // 1–480 minutes; anything unset or nonsensical falls back to 10.
  sessionIdleMinutes: (() => {
    const minutes = Number(process.env.SESSION_IDLE_MINUTES ?? 10);
    return Number.isFinite(minutes) && minutes >= 1 ? Math.min(minutes, 480) : 10;
  })(),
  aiProvider: process.env.AI_PROVIDER ?? 'beacon',
  autopilotEnabled: (process.env.AI_AUTOPILOT_ENABLED ?? 'true') === 'true',
  autopilotMaxLoss: Number(process.env.AI_AUTOPILOT_STP_MAX_LOSS ?? 25000),
  mailAdapter: process.env.MAIL_ADAPTER ?? 'console',
  // Data layer. With DATABASE_URL set, every mutation is written to Neon
  // PostgreSQL (schema `nexusclaim`); without it the API falls back to the
  // in-memory reference store so `npm run dev` needs no account.
  databaseUrl: process.env.DATABASE_URL ?? '',
  databaseSsl: (process.env.DB_SSL ?? 'true') !== 'false',
  // Platform owner account, seeded once. ADMIN_INITIAL_PASSWORD is injected at
  // deploy time; when absent a random one is generated and logged.
  adminUsername: process.env.ADMIN_USERNAME ?? 'naveeduuu',
  adminEmail: process.env.ADMIN_EMAIL ?? 'naveed@ideassion.com',
  adminName: process.env.ADMIN_NAME ?? 'Naveed · Super Admin',
  adminPassword: process.env.ADMIN_INITIAL_PASSWORD ?? '',
};
