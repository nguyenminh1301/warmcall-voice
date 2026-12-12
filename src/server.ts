import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { createTwilioDialer } from './calls/dialer.js';
import { SpendGuard } from './calls/spend-guard.js';
import { startScheduler } from './calls/scheduler.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';
import { buildRouter } from './llm/router/build.js';
import { startJobWorker } from './postcall/jobs.js';
import { createShutdown } from './shutdown.js';
import { findDemoResident } from './api/demo-resident.js';
import { insertAlert } from './db/calls.js';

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
  // Pausing outbound calls raises an attention alert, attached to the demo resident
  // because every alert belongs to a person.
  const guard = new SpendGuard({
    config,
    log: {
      info: (data, message) => app.log.info(data, message),
      warn: (data, message) => app.log.warn(data, message),
    },
    onPaused: (status) => {
      const person = findDemoResident(db, config);
      if (!person) return;
      insertAlert(db, {
        personId: person.id,
        level: 'attention',
        reason: 'Outbound calls paused to protect the Twilio budget',
        quote: `Reason: ${status.reason ?? 'unknown'}; spent ${String(status.spentUsd ?? 'unknown')} USD`,
      });
    },
  });
  const app = buildApp({ logger: true, config, db, router, guard });
  app.log.info({ seededPeople: seeded }, 'database ready');
  // Bind to all interfaces: the hosting platform routes traffic to $PORT on 0.0.0.0.
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  const stops: (() => void)[] = [guard.start()];
  stops.push(startJobWorker({
    db,
    router,
    now: () => new Date(),
    log: (event, data) => app.log.info(data ?? {}, event),
  }));
  app.log.info('postcall.worker_started');
  if (config.OUTBOUND_CALLS_ENABLED) {
        stops.push(
      startScheduler(
        { db, dialer: createTwilioDialer(config), guard, config, log: app.log },
        config.SCHEDULER_TICK_S,
      ),
    );
    app.log.info({ tickS: config.SCHEDULER_TICK_S }, 'scheduler.started');
  } else {
    app.log.info('scheduler.disabled');
  }
  const shutdown = createShutdown({
    stops,
    closeApp: () => app.close(),
    closeDatabase: () => db.close(),
    log: { info: (message) => app.log.info(message), error: (data, message) => app.log.error(data, message) },
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void shutdown(signal).then((code) => process.exit(code));
    });
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
