#!/usr/bin/env node
/**
 * Provision and inspect the NexusClaim database.
 *
 *   npm run db:init        create schema + tables + views, seed when empty
 *   npm run db:inspect     print the table/view inventory and row counts
 *
 * The schema is idempotent: running it against a populated database only adds
 * anything that is missing. Reads DATABASE_URL from the environment (or from
 * server/.env via node --env-file-if-exists).
 */
import { initStore, getDb } from '../server/src/store.js';
import { SCHEMA, closePool, databaseEnabled, databaseStats, schemaInventory } from '../server/src/db.js';

if (!databaseEnabled()) {
  console.error('[db] DATABASE_URL is not set. Add it to server/.env or export it first.');
  process.exitCode = 1;
} else {
  const started = Date.now();
  await initStore();
  const db = getDb();
  const stats = await databaseStats();
  const inventory = await schemaInventory();

  console.log(`\nNexusClaim → PostgreSQL schema "${SCHEMA}" in ${stats.engine}`);
  const documentCount = db.claims.reduce((sum, claim) => sum + claim.documents.length, 0);
  console.log(`  ${stats.tables} tables · ${db.users.length} accounts · ${db.claims.length} claims · ${documentCount} documents · ${db.auditLogs.length} audit rows`);
  console.table(inventory);

  const records = [
    { entity: 'users', rows: db.users.length },
    { entity: 'policies', rows: db.policies.length },
    { entity: 'claims', rows: db.claims.length },
    { entity: 'claim_artifacts', rows: db.claims.reduce((sum, claim) => sum + claim.artifacts.length, 0) },
    { entity: 'documents', rows: db.claims.reduce((sum, claim) => sum + claim.documents.length, 0) },
    { entity: 'agent_runs', rows: db.claims.reduce((sum, claim) => sum + claim.aiRuns.length, 0) },
    { entity: 'tasks', rows: db.tasks.length },
    { entity: 'notifications', rows: db.notifications.length },
    { entity: 'consents', rows: db.consents.length },
    { entity: 'audit_logs', rows: db.auditLogs.length },
  ];
  console.table(records);
  console.log(`Done in ${Date.now() - started} ms\n`);
  await closePool();
}
