import { env } from './env.js';
import { initStore } from './store.js';
import { createApp } from './app.js';
import { recordError } from './errors.js';

await initStore();

const app = createApp();

const server = app.listen(env.port, '127.0.0.1', () => {
  console.log(`NexusClaim API listening on http://127.0.0.1:${env.port} (${env.nodeEnv}, AI: ${env.aiProvider})`);
});

/**
 * Last line of defence. A rejected promise that no route awaited used to take
 * the process down with an opaque stack; now it is recorded and the process
 * keeps serving. Uncaught synchronous exceptions are still fatal after the log,
 * because continuing with unknown state is worse than a clean restart.
 */
process.on('unhandledRejection', (reason) => {
  recordError({ error: reason instanceof Error ? reason : new Error(String(reason)), status: 500, code: 'UNHANDLED_REJECTION' });
  console.error('[fatal] unhandled promise rejection:', reason);
});

process.on('uncaughtException', (error) => {
  recordError({ error, status: 500, code: 'UNCAUGHT_EXCEPTION' });
  console.error('[fatal] uncaught exception:', error);
  server.close(() => process.exit(1));
  setTimeout(() => process.exit(1), 5000).unref();
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n${signal} received — closing listener`);
    server.close(() => process.exit(0));
  });
}
