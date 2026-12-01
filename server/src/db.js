/**
 * Neon PostgreSQL persistence.
 *
 * The API's domain model is a small object graph (claims → artifacts,
 * documents, agent runs, …). This module owns the bridge to Postgres:
 *
 *   ensureSchema()  creates the `nexusclaim` schema, every table and the
 *                   reporting views (idempotent, runs on cold start).
 *   loadState()     hydrates the graph the routes already understand.
 *   saveState()     writes only rows whose JSON changed, in one transaction.
 *
 * Every entity is normalised into a real table; the nested, rarely-queried
 * parts (coverage checks, payee, approvals, timeline) stay in JSONB columns so
 * the schema stays auditable without 40 child tables. Documents are stored as
 * metadata + bytes in `document_blobs` (Postgres is the only free store wired
 * up here; object storage is the documented production path).
 *
 * Concurrency: a transaction-scoped advisory lock serialises writers so two
 * warm serverless instances cannot interleave a half-written snapshot.
 */
import pg from 'pg';
import { createHash } from 'node:crypto';
import { env } from './env.js';

export const SCHEMA = 'nexusclaim';
export const SEED_VERSION = '2026-11-30.1';

const DDL = `
create schema if not exists ${SCHEMA};
comment on schema ${SCHEMA} is 'NexusClaim claims operations hub — application data';

create table if not exists ${SCHEMA}.users (
  id uuid primary key,
  username text unique,
  email text unique,
  name text,
  role text,
  title text,
  password_hash text,
  active boolean default true,
  city text,
  phone_enc text,
  mfa boolean default false,
  authority jsonb,
  last_login_at timestamptz,
  created_at timestamptz default now(),
  requested_role text,
  must_change_password boolean default false
);

-- Sign-in sessions, kept outside the hydrated object graph: they change on
-- every request, and they are not part of the claims domain model.
create table if not exists ${SCHEMA}.sessions (
  id uuid primary key,
  user_id uuid not null references ${SCHEMA}.users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists ${SCHEMA}.policies (
  id uuid primary key,
  number text unique,
  client_id uuid,
  product text,
  segment text,
  claim_type text,
  sum_insured numeric,
  used numeric,
  status text,
  start_date timestamptz,
  end_date timestamptz,
  deductibles jsonb
);

create table if not exists ${SCHEMA}.claims (
  id uuid primary key,
  number text unique,
  policy_id uuid,
  policy_number text,
  policy_eligible boolean,
  declaration_accepted boolean,
  client_id uuid,
  client_name text,
  client_city text,
  segment text,
  claim_type text,
  status text,
  held_status text,
  loss_date timestamptz,
  reported_at timestamptz,
  status_entered_at timestamptz,
  location text,
  description text,
  amount_claimed numeric,
  severity text,
  complexity integer,
  fraud_score integer,
  fraud_reasons jsonb,
  authority_limit numeric,
  owner_id uuid,
  adjuster_id uuid,
  coverage jsonb,
  intake_checklist jsonb,
  payee jsonb,
  evaluation jsonb,
  reserve jsonb,
  compliance jsonb,
  approvals jsonb,
  blocks jsonb,
  recovery jsonb,
  closure jsonb,
  denial jsonb,
  notes jsonb,
  timeline jsonb,
  precomputed jsonb,
  duplicate_warning boolean,
  created_at timestamptz default now()
);

create table if not exists ${SCHEMA}.claim_artifacts (
  claim_id uuid not null references ${SCHEMA}.claims(id) on delete cascade,
  id text not null,
  name text,
  status text,
  requested_at timestamptz,
  due_at timestamptz,
  waived boolean default false,
  primary key (claim_id, id)
);

create table if not exists ${SCHEMA}.documents (
  id uuid primary key,
  claim_id uuid not null references ${SCHEMA}.claims(id) on delete cascade,
  name text,
  artifact text,
  size_kb integer,
  status text,
  uploaded_by text,
  uploaded_at timestamptz,
  mime text,
  sha256 text,
  has_content boolean default false,
  forensic_risk text,
  ocr_confidence numeric,
  relevance text,
  unreadable boolean default false,
  review_note text,
  verification jsonb,
  storage text
);

create table if not exists ${SCHEMA}.document_blobs (
  document_id uuid primary key references ${SCHEMA}.documents(id) on delete cascade,
  mime text,
  byte_size integer,
  sha256 text,
  bytes_base64 text,
  created_at timestamptz default now()
);

create table if not exists ${SCHEMA}.agent_runs (
  id uuid primary key,
  claim_id uuid not null references ${SCHEMA}.claims(id) on delete cascade,
  agent text,
  agent_label text,
  version text,
  confidence numeric,
  summary text,
  human_decision text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz,
  provider text,
  fields jsonb,
  rationale jsonb
);

create table if not exists ${SCHEMA}.tasks (
  id uuid primary key,
  claim_id uuid,
  claim_number text,
  title text,
  owner_role text,
  owner_id uuid,
  due_at timestamptz,
  status text,
  blocking boolean default false,
  stage text,
  created_at timestamptz,
  completed_at timestamptz
);

create table if not exists ${SCHEMA}.notifications (
  id uuid primary key,
  user_id uuid,
  title text,
  body text,
  claim_id uuid,
  tone text,
  read boolean default false,
  at timestamptz default now()
);

create table if not exists ${SCHEMA}.consents (
  id uuid primary key,
  user_id uuid,
  purpose text,
  granted boolean default false,
  basis text,
  updated_at timestamptz,
  unique (user_id, purpose)
);

create table if not exists ${SCHEMA}.audit_logs (
  seq integer primary key,
  at timestamptz,
  actor text,
  actor_type text,
  role text,
  action text,
  entity text,
  entity_id text,
  request_id text,
  diff jsonb,
  prev_hash text,
  hash text
);

create table if not exists ${SCHEMA}.autopilot_actions (
  id uuid primary key,
  claim_id uuid,
  claim_number text,
  stage text,
  action text,
  actor text,
  at timestamptz
);

create table if not exists ${SCHEMA}.integration_runs (
  id uuid primary key,
  source text,
  at timestamptz,
  records integer,
  failures integer,
  status text
);

create table if not exists ${SCHEMA}.integration_xref (
  claim_number text primary key,
  legacy_ref text,
  method text,
  confidence numeric
);

create table if not exists ${SCHEMA}.integration_precedence (
  field_group text primary key,
  rule text,
  source text
);

create table if not exists ${SCHEMA}.app_config (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);

create table if not exists ${SCHEMA}.idempotency_keys (
  key text primary key,
  claim_id uuid,
  created_at timestamptz default now()
);

create table if not exists ${SCHEMA}.app_meta (
  key text primary key,
  value text,
  updated_at timestamptz default now()
);

create index if not exists claims_status_idx on ${SCHEMA}.claims (status);
create index if not exists claims_client_idx on ${SCHEMA}.claims (client_id);
create index if not exists claims_adjuster_idx on ${SCHEMA}.claims (adjuster_id);
create index if not exists claims_reported_idx on ${SCHEMA}.claims (reported_at desc);
create index if not exists documents_claim_idx on ${SCHEMA}.documents (claim_id);
create index if not exists documents_sha_idx on ${SCHEMA}.documents (sha256);
create index if not exists tasks_claim_idx on ${SCHEMA}.tasks (claim_id);
create index if not exists tasks_owner_idx on ${SCHEMA}.tasks (owner_role, status);
create index if not exists notifications_user_idx on ${SCHEMA}.notifications (user_id, at desc);
create index if not exists audit_at_idx on ${SCHEMA}.audit_logs (at desc);
create index if not exists sessions_user_idx on ${SCHEMA}.sessions (user_id);
create index if not exists sessions_last_seen_idx on ${SCHEMA}.sessions (last_seen_at desc);

create or replace view ${SCHEMA}.v_claims_overview as
select c.number,
       c.status,
       c.claim_type,
       c.segment,
       c.amount_claimed,
       coalesce((c.reserve->>'amount')::numeric, 0) as reserve_amount,
       c.fraud_score,
       u.name  as client_name,
       a.name  as adjuster_name,
       c.reported_at,
       c.status_entered_at
  from ${SCHEMA}.claims c
  left join ${SCHEMA}.users u on u.id = c.client_id
  left join ${SCHEMA}.users a on a.id = c.adjuster_id;

create or replace view ${SCHEMA}.v_queue_snapshot as
select status, count(*) as claims, coalesce(sum(amount_claimed), 0) as amount_claimed
  from ${SCHEMA}.claims
 group by status
 order by status;

create or replace view ${SCHEMA}.v_document_verification as
select d.id,
       c.number as claim_number,
       d.name,
       d.artifact,
       d.status,
       d.verification->>'status' as verification_status,
       coalesce((d.verification->>'score')::int, 0) as risk_score,
       d.sha256,
       d.uploaded_by,
       d.uploaded_at
  from ${SCHEMA}.documents d
  join ${SCHEMA}.claims c on c.id = d.claim_id;

create or replace view ${SCHEMA}.v_user_access as
select u.id,
       u.username,
       u.email,
       u.name,
       u.role,
       u.active,
       u.requested_role,
       u.last_login_at,
       (select count(*) from ${SCHEMA}.claims c where c.adjuster_id = u.id) as assigned_claims,
       (select count(*) from ${SCHEMA}.claims c where c.client_id = u.id) as filed_claims
  from ${SCHEMA}.users u;

create or replace view ${SCHEMA}.v_audit_recent as
select seq, at, actor, role, action, entity, entity_id, request_id, hash
  from ${SCHEMA}.audit_logs
 order by seq desc
 limit 200;
`;

let pool = null;
let schemaReady = null;
const columnCache = new Map();
const written = new Map(); // `${table}:${id}` -> sha256 of the last row written

const sha = (value) => createHash('sha256').update(value).digest('hex');
const camel = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

function snakeRow(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined) continue;
    out[key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = value;
  }
  return out;
}

function camelRow(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) out[camel(key)] = value;
  return out;
}

/** node-postgres rejects `channel_binding`; TLS is set explicitly instead. */
function normaliseUri(uri) {
  try {
    const url = new URL(uri);
    url.searchParams.delete('channel_binding');
    url.searchParams.delete('sslmode');
    return url.toString();
  } catch {
    return uri;
  }
}

export function databaseEnabled() {
  return Boolean(env.databaseUrl);
}

function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: normaliseUri(env.databaseUrl),
      application_name: 'nexusclaim-api',
      max: env.isProd ? 4 : 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
      ssl: env.databaseSsl ? { rejectUnauthorized: false } : undefined,
    });
    pool.on('error', (error) => console.error('[db] idle client error:', error.message));
  }
  return pool;
}

// Every statement is schema-qualified on purpose: Neon's pooled endpoint rejects
// the `options` startup parameter, and a per-connection SET would race queries.
async function connect() {
  return getPool().connect();
}

async function all(client, sql, params) {
  const { rows } = await client.query(sql, params);
  return rows;
}

export async function ensureSchema() {
  if (!databaseEnabled()) return false;
  if (!schemaReady) {
    schemaReady = (async () => {
      const client = await getPool().connect();
      try {
        await client.query(DDL);
      } finally {
        client.release();
      }
      return true;
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

async function columns(client, table) {
  if (columnCache.has(table)) return columnCache.get(table);
  const rows = await all(
    client,
    `select column_name from information_schema.columns
      where table_schema = $1 and table_name = $2 order by ordinal_position`,
    [SCHEMA, table],
  );
  const list = rows.map((row) => row.column_name);
  columnCache.set(table, list);
  return list;
}

/**
 * Upserts one row without knowing its column list at build time:
 * jsonb_populate_record maps the JSON keys onto the table's row type, so the
 * code and the schema cannot drift.
 */
async function upsertRow(client, table, row, keys) {
  const cols = await columns(client, table);
  const updates = cols.filter((col) => !keys.includes(col)).map((col) => `${col} = excluded.${col}`);
  const conflict = keys.join(', ');
  const sql = `insert into ${SCHEMA}.${table}
               select * from jsonb_populate_record(null::${SCHEMA}.${table}, $1::jsonb)
               on conflict (${conflict}) do update set ${updates.join(', ')}`;
  await client.query(sql, [JSON.stringify(row)]);
}

async function deleteRow(client, table, keys, values) {
  const where = keys.map((key, i) => `${key} = $${i + 1}`).join(' and ');
  await client.query(`delete from ${SCHEMA}.${table} where ${where}`, values);
}

/** Writes only rows whose content changed, and removes rows that disappeared. */
async function syncTable(client, table, rows, idOf, keys = ['id'], { force = false } = {}) {
  const seen = new Set();
  for (const object of rows) {
    const row = snakeRow(object);
    const id = String(idOf(object));
    const marker = `${table}:${id}`;
    seen.add(id);
    const hash = sha(JSON.stringify(row));
    if (!force && written.get(marker) === hash) continue;
    await upsertRow(client, table, row, keys);
    written.set(marker, hash);
  }
  if (!force) {
    for (const marker of [...written.keys()]) {
      if (!marker.startsWith(`${table}:`)) continue;
      const id = marker.slice(table.length + 1);
      if (seen.has(id)) continue;
      const values = id.split('|');
      await deleteRow(client, table, keys, values);
      written.delete(marker);
    }
  }
}

const artifactId = (row) => `${row.claimId}|${row.id}`;

function blobRow(doc) {
  return {
    documentId: doc.id,
    mime: doc.mime ?? 'application/octet-stream',
    byteSize: Math.round(Buffer.byteLength(doc.contentBase64, 'base64')),
    sha256: doc.sha256 ?? null,
    bytesBase64: doc.contentBase64,
  };
}

function docRow(claim, doc) {
  return {
    id: doc.id,
    claimId: claim.id,
    name: doc.name,
    artifact: doc.artifact,
    sizeKb: Math.round(Number(doc.sizeKb) || 0),
    status: doc.status,
    uploadedBy: doc.uploadedBy ?? null,
    uploadedAt: doc.uploadedAt ?? null,
    mime: doc.mime ?? null,
    sha256: doc.sha256 ?? null,
    hasContent: Boolean(doc.contentBase64),
    forensicRisk: doc.forensicRisk ?? null,
    ocrConfidence: doc.ocrConfidence ?? null,
    relevance: doc.relevance ?? null,
    unreadable: Boolean(doc.unreadable),
    reviewNote: doc.reviewNote ?? null,
    verification: doc.verification ?? null,
    storage: doc.storage ?? null,
  };
}

export async function saveState(state, { force = false } = {}) {
  if (!databaseEnabled() || !state) return;
  await ensureSchema();
  const client = await connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock($1)', [918_273_645]);

    await syncTable(client, 'users', state.users, (row) => row.id, ['id'], { force });
    await syncTable(client, 'policies', state.policies, (row) => row.id, ['id'], { force });
    await syncTable(client, 'claims', state.claims, (row) => row.id, ['id'], { force });

    const artifacts = state.claims.flatMap((claim) => claim.artifacts.map((a) => ({ ...a, claimId: claim.id })));
    await syncTable(client, 'claim_artifacts', artifacts, artifactId, ['claim_id', 'id'], { force });

    const documents = state.claims.flatMap((claim) => claim.documents.map((doc) => docRow(claim, doc)));
    await syncTable(client, 'documents', documents, (row) => row.id, ['id'], { force });

    const blobs = state.claims.flatMap((claim) => claim.documents
      .filter((doc) => doc.contentBase64)
      .map(blobRow));
    await syncTable(client, 'document_blobs', blobs, (row) => row.documentId, ['document_id'], { force });

    const runs = state.claims.flatMap((claim) => claim.aiRuns.map((run) => ({ ...run, claimId: claim.id })));
    await syncTable(client, 'agent_runs', runs, (row) => row.id, ['id'], { force });

    await syncTable(client, 'tasks', state.tasks, (row) => row.id, ['id'], { force });
    await syncTable(client, 'notifications', state.notifications, (row) => row.id, ['id'], { force });
    await syncTable(client, 'consents', state.consents, (row) => row.id, ['id'], { force });
    await syncTable(client, 'autopilot_actions', state.autopilotActions, (row) => row.id, ['id'], { force });
    await syncTable(client, 'integration_runs', state.integrations.runs, (row) => row.id, ['id'], { force });
    await syncTable(client, 'integration_xref', state.integrations.xref, (row) => row.claimNumber, ['claim_number'], { force });
    await syncTable(client, 'integration_precedence', state.integrations.precedence, (row) => row.fieldGroup, ['field_group'], { force });

    const idempotency = Object.entries(state.idempotency ?? {})
      .map(([key, claimId]) => ({ key, claimId, createdAt: new Date().toISOString() }));
    await syncTable(client, 'idempotency_keys', idempotency, (row) => row.key, ['key'], { force });

    // Audit is append-only: insert unseen sequence numbers, never update them.
    const auditSeen = written.get('audit_logs') ?? new Set();
    for (const entry of [...state.auditLogs].reverse()) {
      const marker = `audit_logs:${entry.seq}`;
      if (!force && written.get(marker)) continue;
      const cols = await columns(client, 'audit_logs');
      const row = snakeRow(entry);
      const values = cols.map((col) => {
        const value = row[col];
        if (col === 'diff' && value != null) return JSON.stringify(value);
        return value ?? null;
      });
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      await client.query(
        `insert into ${SCHEMA}.audit_logs (${cols.join(', ')}) values (${placeholders}) on conflict (seq) do nothing`,
        values,
      );
      written.set(marker, '1');
    }
    void auditSeen;

    const configRows = [
      { key: 'config', value: state.config },
      { key: 'autopilot', value: state.autopilot ?? state.config.autopilot },
      { key: 'autopilot_sweep_count', value: state.autopilotSweepCount ?? 0 },
    ];
    for (const row of configRows) {
      await client.query(
        `insert into ${SCHEMA}.app_config (key, value, updated_at) values ($1, $2::jsonb, now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [row.key, JSON.stringify(row.value ?? null)],
      );
    }

    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/* ── sessions ─────────────────────────────────────────────────────────────── */

export async function insertSession({ id, userId, userAgent }) {
  await ensureSchema();
  const client = await connect();
  try {
    await client.query(
      `insert into ${SCHEMA}.sessions (id, user_id, user_agent) values ($1, $2, $3)`,
      [id, userId, userAgent ? String(userAgent).slice(0, 200) : null],
    );
  } finally {
    client.release();
  }
}

/**
 * Authorises and records activity in one statement: the row is updated only
 * while it is live, so no result means unknown, revoked or idle. `now()` is the
 * database's, so an instance with a wrong clock cannot extend a session.
 */
export async function touchSession({ id, userId, idleSeconds }) {
  const client = await connect();
  try {
    const { rows } = await client.query(
      `update ${SCHEMA}.sessions
          set last_seen_at = now()
        where id = $1
          and user_id = $2
          and revoked_at is null
          and last_seen_at > now() - ($3::int * interval '1 second')
        returning last_seen_at`,
      [id, userId, idleSeconds],
    );
    return rows[0]?.last_seen_at ?? null;
  } finally {
    client.release();
  }
}

/** Live sessions for one user, newest activity first — the "where am I signed in" view. */
export async function listSessions({ userId, idleSeconds }) {
  const client = await connect();
  try {
    const { rows } = await client.query(
      `select id, user_agent, created_at, last_seen_at
         from ${SCHEMA}.sessions
        where user_id = $1
          and revoked_at is null
          and last_seen_at > now() - ($2::int * interval '1 second')
        order by last_seen_at desc`,
      [userId, idleSeconds],
    );
    return rows;
  } finally {
    client.release();
  }
}

/**
 * Ends every live session for a user except the one named. Used after a password
 * change, so whoever else held a token cannot keep using it.
 */
export async function revokeUserSessions({ userId, exceptId = null }) {
  const client = await connect();
  try {
    const { rows } = await client.query(
      `update ${SCHEMA}.sessions set revoked_at = now()
        where user_id = $1
          and revoked_at is null
          and ($2::uuid is null or id <> $2::uuid)
        returning id`,
      [userId, exceptId],
    );
    return rows.map((row) => row.id);
  } finally {
    client.release();
  }
}

export async function revokeSessionRecord(id) {
  const client = await connect();
  try {
    await client.query(
      `update ${SCHEMA}.sessions set revoked_at = now() where id = $1 and revoked_at is null`,
      [id],
    );
  } finally {
    client.release();
  }
}

/** Signed-out and long-idle sessions are kept briefly as evidence, then dropped. */
export async function pruneSessions({ keepDays = 30 } = {}) {
  const client = await connect();
  try {
    await client.query(
      `delete from ${SCHEMA}.sessions where last_seen_at < now() - ($1::int * interval '1 day')`,
      [keepDays],
    );
  } finally {
    client.release();
  }
}

export async function getMeta(key) {
  const client = await connect();
  try {
    const rows = await all(client, `select value from ${SCHEMA}.app_meta where key = $1`, [key]);
    return rows[0]?.value ?? null;
  } finally {
    client.release();
  }
}

export async function setMeta(key, value) {
  const client = await connect();
  try {
    await client.query(
      `insert into ${SCHEMA}.app_meta (key, value, updated_at) values ($1, $2, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [key, value],
    );
  } finally {
    client.release();
  }
}

const iso = (value) => (value instanceof Date ? value.toISOString() : value ?? null);

function claimFromRow(row) {
  const claim = camelRow(row);
  delete claim.createdAt;
  claim.fraudReasons = claim.fraudReasons ?? [];
  claim.amountClaimed = Number(claim.amountClaimed ?? 0);
  claim.authorityLimit = Number(claim.authorityLimit ?? 0);
  claim.fraudScore = Number(claim.fraudScore ?? 0);
  claim.complexity = Number(claim.complexity ?? 1);
  claim.lossDate = iso(claim.lossDate);
  claim.reportedAt = iso(claim.reportedAt);
  claim.statusEnteredAt = iso(claim.statusEnteredAt);
  claim.artifacts = [];
  claim.documents = [];
  claim.aiRuns = [];
  claim.timeline = claim.timeline ?? [];
  claim.notes = claim.notes ?? [];
  claim.approvals = claim.approvals ?? [];
  claim.blocks = claim.blocks ?? [];
  claim.payments = claim.payments ?? [];
  return claim;
}

/** Marks everything just loaded as already written, so a flush is a real diff. */
function primeCache(state) {
  const mark = (table, rows, idOf) => rows.forEach((row) => {
    written.set(`${table}:${idOf(row)}`, sha(JSON.stringify(snakeRow(row))));
  });
  mark('users', state.users, (row) => row.id);
  mark('policies', state.policies, (row) => row.id);
  mark('claims', state.claims, (row) => row.id);
  mark('claim_artifacts', state.claims.flatMap((claim) => claim.artifacts.map((a) => ({ ...a, claimId: claim.id }))), artifactId);
  mark('documents', state.claims.flatMap((claim) => claim.documents.map((doc) => docRow(claim, doc))), (row) => row.id);
  mark('document_blobs', state.claims.flatMap((claim) => claim.documents.filter((doc) => doc.contentBase64).map(blobRow)), (row) => row.documentId);
  mark('agent_runs', state.claims.flatMap((claim) => claim.aiRuns.map((run) => ({ ...run, claimId: claim.id }))), (row) => row.id);
  mark('tasks', state.tasks, (row) => row.id);
  mark('notifications', state.notifications, (row) => row.id);
  mark('consents', state.consents, (row) => row.id);
  mark('autopilot_actions', state.autopilotActions, (row) => row.id);
  mark('integration_runs', state.integrations.runs, (row) => row.id);
  mark('integration_xref', state.integrations.xref, (row) => row.claimNumber);
  mark('integration_precedence', state.integrations.precedence, (row) => row.fieldGroup);
  state.auditLogs.forEach((row) => written.set(`audit_logs:${row.seq}`, '1'));
}

/**
 * Cross-process guard for first-time provisioning. Two cold serverless
 * instances booting together must not both seed the same empty schema.
 */
export async function withMigrationLock(fn) {
  const client = await connect();
  try {
    await client.query('select pg_advisory_lock($1)', [918_273_646]);
    return await fn();
  } finally {
    await client.query('select pg_advisory_unlock($1)', [918_273_646]).catch(() => {});
    client.release();
  }
}

export async function loadState() {
  await ensureSchema();
  const client = await connect();
  try {
    // Sequential on one connection: pg deprecates concurrent queries on a client.
    const users = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.users t`);
    const policies = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.policies t`);
    const claims = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.claims t order by reported_at desc`);
    const artifacts = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.claim_artifacts t`);
    const documents = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.documents t order by uploaded_at`);
    const blobs = await all(client, `select document_id, bytes_base64 from ${SCHEMA}.document_blobs`);
    const runs = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.agent_runs t order by created_at desc`);
    const tasks = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.tasks t`);
    const notifications = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.notifications t order by at desc`);
    const consents = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.consents t`);
    const audit = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.audit_logs t order by seq desc limit 5000`);
    const actions = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.autopilot_actions t order by at desc`);
    const integrationRuns = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.integration_runs t order by at desc`);
    const xref = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.integration_xref t`);
    const precedence = await all(client, `select to_jsonb(t) as doc from ${SCHEMA}.integration_precedence t`);
    const configRows = await all(client, `select key, value from ${SCHEMA}.app_config`);
    const idempotency = await all(client, `select key, claim_id from ${SCHEMA}.idempotency_keys`);

    const claimById = new Map(claims.map((row) => [row.doc.id, claimFromRow(row.doc)]));
    const blobByDoc = new Map(blobs.map((row) => [row.document_id, row.bytes_base64]));

    artifacts.forEach(({ doc }) => {
      const claim = claimById.get(doc.claim_id);
      if (claim) claim.artifacts.push(camelRow(doc));
    });

    documents.forEach(({ doc }) => {
      const claim = claimById.get(doc.claim_id);
      if (!claim) return;
      const document = camelRow(doc);
      document.sizeKb = Number(document.sizeKb ?? 0);
      document.uploadedAt = iso(document.uploadedAt);
      document.ocrConfidence = document.ocrConfidence == null ? null : Number(document.ocrConfidence);
      delete document.claimId;
      const content = blobByDoc.get(document.id);
      document.contentBase64 = content ?? null;
      document.hasContent = Boolean(content);
      claim.documents.push(document);
    });

    runs.forEach(({ doc }) => {
      const claim = claimById.get(doc.claim_id);
      if (!claim) return;
      const run = camelRow(doc);
      run.confidence = Number(run.confidence ?? 0);
      run.createdAt = iso(run.createdAt);
      run.decidedAt = iso(run.decidedAt);
      delete run.claimId;
      claim.aiRuns.push(run);
    });

    const config = Object.fromEntries(configRows.map((row) => [row.key, row.value]));
    const state = {
      users: users.map(({ doc }) => ({ ...camelRow(doc), lastLoginAt: iso(doc.last_login_at) })),
      policies: policies.map(({ doc }) => {
        const policy = camelRow(doc);
        policy.sumInsured = Number(policy.sumInsured ?? 0);
        policy.used = Number(policy.used ?? 0);
        policy.startDate = iso(policy.startDate);
        policy.endDate = iso(policy.endDate);
        return policy;
      }),
      claims: [...claimById.values()],
      tasks: tasks.map(({ doc }) => ({ ...camelRow(doc), dueAt: iso(doc.due_at), createdAt: iso(doc.created_at), completedAt: iso(doc.completed_at) })),
      notifications: notifications.map(({ doc }) => ({ ...camelRow(doc), at: iso(doc.at) })),
      consents: consents.map(({ doc }) => ({ ...camelRow(doc), updatedAt: iso(doc.updated_at) })),
      auditLogs: audit.map(({ doc }) => ({ ...camelRow(doc), at: iso(doc.at) })),
      autopilotActions: actions.map(({ doc }) => ({ ...camelRow(doc), at: iso(doc.at) })),
      integrations: {
        runs: integrationRuns.map(({ doc }) => ({ ...camelRow(doc), at: iso(doc.at) })),
        xref: xref.map(({ doc }) => ({ ...camelRow(doc), confidence: Number(doc.confidence ?? 0) })),
        precedence: precedence.map(({ doc }) => camelRow(doc)),
      },
      config: config.config ?? null,
      autopilot: config.autopilot ?? config.config?.autopilot ?? null,
      autopilotSweepCount: Number(config.autopilot_sweep_count ?? 0),
      idempotency: Object.fromEntries(idempotency.map((row) => [row.key, row.claim_id])),
      dsr: [],
    };

    primeCache(state);
    return state;
  } finally {
    client.release();
  }
}

/** Tables and views with exact row counts — printed by `npm run db:init`. */
export async function schemaInventory() {
  if (!databaseEnabled()) return [];
  await ensureSchema();
  const client = await connect();
  try {
    const objects = await all(
      client,
      `select table_name, table_type from information_schema.tables
        where table_schema = $1 order by table_type desc, table_name`,
      [SCHEMA],
    );
    const inventory = [];
    for (const object of objects) {
      let rows = null;
      if (object.table_type === 'BASE TABLE') {
        const counted = await all(client, `select count(*)::int as n from ${SCHEMA}."${object.table_name}"`);
        rows = counted[0]?.n ?? 0;
      }
      inventory.push({ name: object.table_name, type: object.table_type === 'VIEW' ? 'view' : 'table', rows });
    }
    return inventory;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end().catch(() => {});
  }
}

/** Flushes the live graph; used by the request middleware and the seeder. */
export async function persist(state) {
  return saveState(state);
}

/** Counts for the admin console / health check. */
export async function databaseStats() {
  if (!databaseEnabled()) return { engine: 'in-memory', tables: 0, claims: 0 };
  const client = await connect();
  try {
    const rows = await all(
      client,
      `select
         (select count(*) from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE')::int as tables,
         (select count(*) from ${SCHEMA}.claims)::int as claims,
         (select count(*) from ${SCHEMA}.users)::int as users,
         (select count(*) from ${SCHEMA}.documents)::int as documents,
         (select count(*) from ${SCHEMA}.audit_logs)::int as audit_entries`,
      [SCHEMA],
    );
    return { engine: 'postgres', schema: SCHEMA, ...rows[0] };
  } finally {
    client.release();
  }
}
