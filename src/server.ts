import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { createTwilioDialer } from './calls/dialer.js';
import { startScheduler } from './calls/scheduler.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';
import { buildRouter } from './llm/router/build.js';
import { startJobWorker } from './postcall/jobs.js';

// A local `.env` is optional: CI and hosted environments provide variables
// directly, so the server must start on defaults when the file is absent.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

try {
  const config = loadConfig(process.env);
  const db = openDatabase(config.DATABASE_PATH);
  const seeded = seedIfEmpty(db, {
    demoResidentPhone: config.DEMO_RESIDENT_PHONE,
    now: new Date(),
  });
  // The router is built here so the post-call worker shares it with the relay route.
  const router = buildRouter(config, db, (event, data) => app.log.info({ event, ...data }, event));
  const app = buildApp({ logger: true, config, db, router });
  app.log.info({ seededPeople: seeded }, 'database ready');
  // Bind to all interfaces: the hosting platform routes traffic to $PORT on 0.0.0.0.
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  startJobWorker({
    db,
    router,
    now: () => new Date(),
    log: (event, data) => app.log.info(data ?? {}, event),
  });
  app.log.info('postcall.worker_started');
  if (config.OUTBOUND_CALLS_ENABLED) {
    // The timer lives as long as the process; shutdown ends it.
    startScheduler(
      { db, dialer: createTwilioDialer(config), config, log: app.log },
      config.SCHEDULER_TICK_S,
    );
    app.log.info({ tickS: config.SCHEDULER_TICK_S }, 'scheduler.started');
  } else {
    app.log.info('scheduler.disabled');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
