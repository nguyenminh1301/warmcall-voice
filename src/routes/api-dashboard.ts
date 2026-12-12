import type { FastifyInstance } from 'fastify';
import { findDemoResident } from '../api/demo-resident.js';
import type { AdminAuth } from '../api/admin-auth.js';
import {
  deepseekSpentToday,
  getAlertItem,
  getCallDetail,
  hourlyTtft,
  listAlerts,
  listCalls,
  recentLlmRequests,
  requestsToday,
  startOfUtcDay,
  todayTtft,
  type Viewer,
} from '../api/queries.js';
import { buildSchedule } from '../api/schedule.js';
import type { OutboundGate } from '../calls/spend-guard.js';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import type {
  ModelsResponse,
  OverviewResponse,
  ProviderSnapshot,
  PublicConfig,
  SettingsResponse,
} from '../shared/api-types.js';

export interface DashboardRouteDeps {
  config: Config;
  /** Budget guard; its last decision feeds the paused flag and the spend figures. */
  guard: OutboundGate;
  db: Database;
  auth: AdminAuth;
  /** Read-only provider status; absent for routers that have none (tests). */
  providers?: () => ProviderSnapshot[];
  now?: () => Date;
}

const ID = /^[1-9]\d*$/;
const MISSED_OR_FAILED = ['failed', 'no-answer', 'busy', 'canceled'];

function queryString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function queryInt(value: unknown): number | undefined {
  return typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : undefined;
}

/** Public configuration, the overview, calls, alerts, schedule, model health and settings. */
export function registerDashboardRoutes(app: FastifyInstance, deps: DashboardRouteDeps): void {
  const { config, db, auth, guard } = deps;
  const now = deps.now ?? (() => new Date());
  const viewerOf = (request: Parameters<AdminAuth['isAdmin']>[0], viewKey?: string): Viewer => ({
    admin: auth.isAdmin(request),
    viewKey: viewKey ?? null,
  });

  app.get('/api/public-config', (): PublicConfig => {
    const resident = findDemoResident(db, config);
    return {
      phoneNumber: config.TWILIO_PHONE_NUMBER ?? null,
      callbacksPaused: !guard.status().outboundAllowed,
      turnstileSiteKey: config.TURNSTILE_SITE_KEY ?? null,
      demoResident: resident ? { id: resident.id, preferredName: resident.preferredName } : null,
    };
  });

  app.get('/api/overview', (request): OverviewResponse => {
    const viewer = viewerOf(request);
    const at = now();
    const today = db
      .prepare<[string], { status: string }>('SELECT status FROM calls WHERE started_at >= ?')
      .all(startOfUtcDay(at));
    const finished = today.filter((call) => call.status !== 'in_progress');
    const answered = finished.filter((call) => !MISSED_OR_FAILED.includes(call.status));
    // Callback tasks first: they are promises to a caller, then the rest newest first.
    const openAlerts = listAlerts(db, { status: 'open', limit: 1000 }, viewer).sort(
      (a, b) => Number(b.kind === 'callback') - Number(a.kind === 'callback'),
    );
    const ttft = todayTtft(db, at);
    return {
      stats: {
        callsToday: today.length,
        answeredRate: finished.length === 0 ? 0 : answered.length / finished.length,
        openAlerts: openAlerts.length,
        medianTtftMs: ttft.medianTtftMs,
        medianTtftProvider: ttft.medianTtftProvider,
      },
      liveCalls: listCalls(db, { status: 'live', limit: 20 }, viewer),
      alerts: openAlerts.slice(0, 5),
      upcoming: buildSchedule(db, at, 7, viewer).slice(0, 6),
      recentCalls: listCalls(db, { limit: 6 }, viewer),
      spend: {
        twilioSpentUsd: guard.status().spentUsd,
        twilioCeilingUsd: config.TWILIO_BUDGET_USD,
        deepseekTodayUsd: deepseekSpentToday(db, at),
        outboundPausedReason: guard.status().reason,
      },
    };
  });

  app.get('/api/calls', (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const viewKey = queryString(query.viewKey);
    return listCalls(
      db,
      {
        status: queryString(query.status),
        personId: queryInt(query.personId),
        limit: queryInt(query.limit),
        viewKey,
      },
      viewerOf(request, viewKey),
    );
  });

  app.get<{ Params: { id: string }; Querystring: { viewKey?: string } }>(
    '/api/calls/:id',
    (request, reply) => {
      if (!ID.test(request.params.id)) return reply.code(404).send({ error: 'not found' });
      const viewKey = queryString(request.query.viewKey);
      const result = getCallDetail(db, Number(request.params.id), viewerOf(request, viewKey));
      if (!result.ok) return reply.code(404).send({ error: 'not found' });
      return result.detail;
    },
  );

  app.get('/api/alerts', (request, reply) => {
    const status = queryString((request.query as Record<string, unknown>).status);
    if (status !== undefined && status !== 'open' && status !== 'resolved') {
      return reply.code(400).send({ error: 'invalid status' });
    }
    return listAlerts(db, { status: status }, viewerOf(request));
  });

  app.post<{ Params: { id: string } }>('/api/alerts/:id/resolve', (request, reply) => {
    if (!auth.require(request, reply)) return reply;
    if (!ID.test(request.params.id)) return reply.code(404).send({ error: 'not found' });
    const result = db
      .prepare("UPDATE alerts SET status = 'resolved' WHERE id = ?")
      .run(Number(request.params.id));
    if (result.changes === 0) return reply.code(404).send({ error: 'not found' });
    return getAlertItem(db, Number(request.params.id));
  });

  app.post<{ Params: { id: string } }>('/api/alerts/:id/assign', (request, reply) => {
    if (!auth.require(request, reply)) return reply;
    const body = (request.body ?? {}) as { owner?: unknown };
    const owner = typeof body.owner === 'string' ? body.owner.trim() : '';
    if (owner === '' || owner.length > 60) return reply.code(400).send({ error: 'invalid owner' });
    if (!ID.test(request.params.id)) return reply.code(404).send({ error: 'not found' });
    const result = db
      .prepare('UPDATE alerts SET owner = ? WHERE id = ?')
      .run(owner, Number(request.params.id));
    if (result.changes === 0) return reply.code(404).send({ error: 'not found' });
    return getAlertItem(db, Number(request.params.id));
  });

  app.get('/api/schedule', (request) => {
    const days = queryInt((request.query as Record<string, unknown>).days) ?? 7;
    return buildSchedule(db, now(), Math.min(Math.max(days, 1), 30), viewerOf(request));
  });

  app.get('/api/models', (): ModelsResponse => {
    const at = now();
    const counts = requestsToday(db, at);
    const providers = (deps.providers?.() ?? []).map((provider) => ({
      ...provider,
      // Counts survive restarts when taken from the usage log.
      requestsToday: Math.max(provider.requestsToday, counts.get(`${provider.id}/${provider.model}`) ?? 0),
    }));
    return { providers, recent: recentLlmRequests(db, 50), hourly: hourlyTtft(db, at) };
  });

  app.get('/api/settings', (request, reply) => {
    if (!auth.require(request, reply)) return reply;
    const settings: SettingsResponse = {
      voice: config.RELAY_VOICE,
      transcriptionProvider: config.RELAY_TRANSCRIPTION_PROVIDER,
      transcriptionModel: config.RELAY_SPEECH_MODEL,
      outboundEnabled: config.OUTBOUND_CALLS_ENABLED,
      hedgeMs: config.LLM_HEDGE_MS,
      spend: guard.status(),
      limits: {
        callWrapUpS: config.CALL_WRAP_UP_S,
        callMaxS: config.CALL_MAX_S,
        guestCallWrapUpS: config.GUEST_CALL_WRAP_UP_S,
        guestCallMaxS: config.GUEST_CALL_MAX_S,
        handoffDialTimeoutS: config.HANDOFF_DIAL_TIMEOUT_S,
        guestCallbackDailyCap: config.GUEST_CALLBACK_DAILY_CAP,
        guestBrowserCallsDailyCap: config.GUEST_BROWSER_CALLS_DAILY_CAP,
        guestBrowserTokensPerIpHour: config.GUEST_BROWSER_TOKENS_PER_IP_HOUR,
        outboundMaxRetries: config.OUTBOUND_MAX_RETRIES,
        outboundRetryDelayS: config.OUTBOUND_RETRY_DELAY_S,
        twilioBudgetUsd: config.TWILIO_BUDGET_USD,
        deepseekDailySpendCapUsd: config.DEEPSEEK_DAILY_SPEND_CAP_USD,
      },
    };
    return settings;
  });
}
