import { resolve } from 'node:path';
import formbody from '@fastify/formbody';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { SpendGuard, type OutboundGate } from './calls/spend-guard.js';
import { registerAdminGate } from './api/admin-gate.js';
import { ADMIN_KEY_MIN_LENGTH, AdminAuth } from './api/admin-auth.js';
import { GuestSessions } from './api/guest-sessions.js';
import { loadConfig, type Config } from './config.js';
import { insertLlmUsage } from './db/calls.js';
import { openDatabase, type Database } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';
import { EventBus } from './events/bus.js';
import { installEventBus } from './events/publish.js';
import { ProviderHealth } from './llm/router/health.js';
import { buildRegistry } from './llm/router/registry.js';
import { LlmRouter, type ReplyRouter } from './llm/router/router.js';
import { registerRelayRoute } from './relay/route.js';
import { registerCallPageRoute } from './routes/call-page.js';
import { registerCallStatusRoute } from './routes/call-status.js';
import { registerCallbackRequestRoute } from './routes/callback-request.js';
import { registerAdminSessionRoutes } from './routes/api-admin.js';
import { registerDashboardRoutes } from './routes/api-dashboard.js';
import { registerEventsRoute } from './routes/api-events.js';
import { registerPeopleDetailRoutes } from './routes/api-people.js';
import { registerPeopleRoutes } from './routes/people.js';
import { registerTwimlRoutes } from './routes/twiml.js';
import { registerGuestVoiceTokenRoute, registerVoiceTokenRoute } from './routes/voice-token.js';
import { registerWebApp } from './routes/web.js';

const TURNSTILE_HOST = 'https://challenges.cloudflare.com';
const TWILIO_CONNECT = 'wss://*.twilio.com https://*.twilio.com https://eventgw.twilio.com wss://eventgw.twilio.com';

/**
 * Browser security policy sent with every response. The Twilio Voice SDK needs signalling and
 * event-gateway connections plus its ringtone files; the callback form loads Cloudflare Turnstile.
 */
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': [
    "default-src 'self'",
    `script-src 'self' ${TURNSTILE_HOST}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: https://*.twilio.com",
    "font-src 'self' data:",
    `connect-src 'self' ${TWILIO_CONNECT} ${TURNSTILE_HOST}`,
    `frame-src ${TURNSTILE_HOST}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-content-type-options': 'nosniff',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
};

export interface BuildAppOptions {
  logger?: boolean;
  config?: Config;
  db?: Database;
  router?: ReplyRouter;
  /** Outbound spend guard; defaults to one built from the config. */
  guard?: OutboundGate;
}

/**
 * Builds the HTTP application without listening, so tests can drive it with
 * `app.inject` and the entry point decides where to bind.
 */
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const config = options.config ?? loadConfig(process.env);
  const app = Fastify({
    logger: options.logger ?? false,
    // ngrok and Render sit one proxy hop in front of the app; trusting exactly one hop
    // gives per-IP limits the caller's address without trusting client-supplied headers.
    trustProxy: (_address: string, hop: number) => hop < 1,
  });

  app.addHook('onSend', (_request, reply, payload, done) => {
    void reply.headers(SECURITY_HEADERS);
    done(null, payload);
  });

  // Twilio webhooks are form-encoded.
  void app.register(formbody);

  void app.register(websocket);

  app.get('/health', () => ({ status: 'ok' }));

  let db = options.db;
  if (db === undefined) {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
  }
  const database = db;

  const bus = new EventBus();
  installEventBus(database, bus);
  const auth = new AdminAuth(config);
  registerAdminGate(app, auth);
  if (config.ADMIN_TOKEN !== undefined && config.ADMIN_TOKEN !== '' && config.ADMIN_TOKEN.length < ADMIN_KEY_MIN_LENGTH) {
    app.log.warn(`ADMIN_TOKEN is shorter than ${ADMIN_KEY_MIN_LENGTH} characters; use a longer admin key.`);
  }
  const guestSessions = new GuestSessions();
  const guard = options.guard ?? new SpendGuard({ config, log: app.log });

  registerTwimlRoutes(app, config, database, guestSessions);
  registerVoiceTokenRoute(app, config, auth);
  registerGuestVoiceTokenRoute(app, config, { db: database, sessions: guestSessions });
  registerCallPageRoute(app);
  registerCallStatusRoute(app, { config, db: database });
  registerCallbackRequestRoute(app, { config, db: database, guard });
  registerPeopleRoutes(app, { config, db: database, auth });
  const router =
    options.router ??
    new LlmRouter({
      entries: buildRegistry(config),
      health: new ProviderHealth({
        now: Date.now,
        windowSize: config.LLM_TTFT_WINDOW,
        defaultCooldownMs: config.LLM_COOLDOWN_DEFAULT_S * 1000,
        geminiReserve: config.GEMINI_DAILY_RESERVE,
        dailySpendCapUsd: config.DEEPSEEK_DAILY_SPEND_CAP_USD,
      }),
      hedgeMs: config.LLM_HEDGE_MS,
      now: Date.now,
      onMetric: (metric) => {
        insertLlmUsage(database, {
          ...metric,
          callId: metric.callId === undefined ? null : Number(metric.callId),
        });
      },
      log: (event, data) => app.log.info({ event, ...data }, event),
    });
  registerAdminSessionRoutes(app, auth);
  registerPeopleDetailRoutes(app, { config, db: database, auth, guard });
  registerEventsRoute(app, { bus, auth });
  registerDashboardRoutes(app, {
    config,
    guard,
    db: database,
    auth,
    ...('snapshot' in router && typeof router.snapshot === 'function'
      ? { providers: () => (router as LlmRouter).snapshot() }
      : {}),
  });
  // Registered inside a plugin so the WebSocket plugin is loaded before the route is added.
  void app.register((instance) => {
    registerRelayRoute(instance, { config, db: database, router });
    return Promise.resolve();
  });

  // The web app comes last so API and webhook routes always win; dist/web sits next to dist/server.js.
  registerWebApp(app, { distDir: resolve(import.meta.dirname, '..', 'dist', 'web') });

  return app;
}
