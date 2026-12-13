import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  createCall,
  endCall,
  insertAlert,
  insertLlmUsage,
  insertScheduledCall,
  insertToolEvent,
  insertTurn,
} from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest, setGuestName } from '../src/db/guests.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type {
  AlertItem,
  CallDetailResponse,
  CallSummary,
  ModelsResponse,
  OverviewResponse,
  PersonDetailResponse,
  ScheduleItem,
} from '../src/shared/api-types.js';
import { ProviderHealth } from '../src/llm/router/health.js';
import { LlmRouter } from '../src/llm/router/router.js';
import { fixedGuard } from './spend-fakes.js';
import type { ProviderEntry } from '../src/llm/router/types.js';

const ADMIN_TOKEN = 'admin-secret-value';
const admin = { authorization: `Bearer ${ADMIN_TOKEN}` };
const VIEW_KEY = 'a'.repeat(32);

describe('dashboard API', () => {
  let app: FastifyInstance;
  let db: Database;
  let margaretId: number;
  let guestId: number;
  let guestCallId: number;
  let residentCallId: number;

  function start(env: Record<string, string> = {}, router?: LlmRouter): void {
    app = buildApp({
      config: loadConfig({ ADMIN_TOKEN, ...env }),
      db,
      guard: fixedGuard(env.OUTBOUND_CALLS_ENABLED === 'true'),
      ...(router ? { router } : {}) });
  }

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    margaretId = (db.prepare("SELECT id FROM people WHERE full_name = 'Margaret Ellis'").get() as { id: number }).id;
    const guest = createGuest(db, { now: new Date(), phoneE164: '+15557654323' });
    guestId = guest.id;
    setGuestName(db, guestId, 'Priya');
    const now = new Date();
    guestCallId = createCall(db, {
      personId: guestId,
      direction: 'inbound',
      viewKey: VIEW_KEY,
      startedAt: now,
    });
    insertTurn(db, { callId: guestCallId, idx: 0, role: 'user', text: 'My knee hurts, call me at home' });
    insertTurn(db, { callId: guestCallId, idx: 1, role: 'assistant', text: 'Sorry to hear that', provider: 'google', ttftMs: 300 });
    insertToolEvent(db, {
      callId: guestCallId,
      name: 'verify_identity',
      input: { answer: '[redacted]' },
      output: { verified: true },
    });
    endCall(db, guestCallId, { endedAt: now, status: 'completed', durationS: 30 });
    db.prepare('UPDATE calls SET summary = ? WHERE id = ?').run('Guest talked about knee pain', guestCallId);
    residentCallId = createCall(db, { personId: margaretId, direction: 'outbound', startedAt: now });
    insertTurn(db, { callId: residentCallId, idx: 0, role: 'user', text: 'Hello Wren' });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('serves the public configuration', async () => {
    start({ TWILIO_PHONE_NUMBER: '+15551230000', TURNSTILE_SITE_KEY: 'site-key' });
    const response = await app.inject({ method: 'GET', url: '/api/public-config' });
    expect(response.json()).toEqual({
      phoneNumber: '+15551230000',
      callbacksPaused: true,
      turnstileSiteKey: 'site-key',
      demoResident: { id: margaretId, preferredName: 'Margaret' },
    });
  });

  describe('calls and privacy', () => {
    it('masks guest phone numbers and refuses the list without the admin key', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: '/api/calls' })).statusCode).toBe(401);
      const response = await app.inject({ method: 'GET', url: '/api/calls', headers: admin });
      const calls = response.json<CallSummary[]>();
      const guestCall = calls.find((call) => call.id === guestCallId);
      expect(guestCall).toMatchObject({
        personName: 'Priya',
        personType: 'guest',
        maskedPhone: '•• 23',
        turns: 2,
        live: false,
        direction: 'inbound',
        channel: 'phone',
      });
      expect(JSON.stringify(calls)).not.toContain('+1555');
      expect(calls.find((call) => call.id === residentCallId)).toMatchObject({
        personName: 'Margaret',
        personType: 'resident',
        live: true,
        direction: 'outbound',
      });
    });

    it('shows a guest summary to admins and filters by status and person', async () => {
      start();
      const adminCalls = await app.inject({ method: 'GET', url: '/api/calls', headers: admin });
      expect(adminCalls.json<CallSummary[]>().find((call) => call.id === guestCallId)?.summary).toBe(
        'Guest talked about knee pain',
      );
      const live = await app.inject({ method: 'GET', url: '/api/calls?status=live', headers: admin });
      expect(live.json<CallSummary[]>().map((call) => call.id)).toEqual([residentCallId]);
      const byPerson = await app.inject({ method: 'GET', url: `/api/calls?personId=${guestId}&limit=5`, headers: admin });
      expect(byPerson.json<CallSummary[]>().map((call) => call.id)).toEqual([guestCallId]);
    });

    it('uses "Guest" when the guest gave no name', async () => {
      const nameless = createGuest(db, { now: new Date() });
      createCall(db, { personId: nameless.id, direction: 'browser', startedAt: new Date() });
      start();
      const calls = (await app.inject({ method: 'GET', url: '/api/calls', headers: admin })).json<CallSummary[]>();
      const browser = calls.find((call) => call.personId === nameless.id);
      expect(browser).toMatchObject({ personName: 'Guest', channel: 'browser', maskedPhone: null });
    });

    it('returns resident call detail to admins with turns, tools and llm usage', async () => {
      insertLlmUsage(db, {
        callId: residentCallId,
        taskClass: 'conversation',
        provider: 'google',
        model: 'm',
        ttftMs: 250,
        totalMs: 900,
        inputTokens: 10,
        outputTokens: 5,
        costUsd: 0,
        hedged: false,
        fallback: false,
      });
      start();
      const response = await app.inject({ method: 'GET', url: `/api/calls/${residentCallId}`, headers: admin });
      expect(response.statusCode).toBe(200);
      const detail = response.json<CallDetailResponse>();
      expect(detail.turns[0]).toMatchObject({ idx: 0, role: 'caller', text: 'Hello Wren' });
      expect(detail.llm[0]).toMatchObject({ provider: 'google', ttftMs: 250, error: null });
    });

    it('hides a call detail without the admin key or its own view key', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: `/api/calls/${guestCallId}` })).statusCode).toBe(401);
      expect(
        (await app.inject({ method: 'GET', url: `/api/calls/${guestCallId}?viewKey=${'b'.repeat(32)}` })).statusCode,
      ).toBe(404);
      const asAdmin = await app.inject({ method: 'GET', url: `/api/calls/${guestCallId}`, headers: admin });
      const adminDetail = asAdmin.json<CallDetailResponse>();
      expect(adminDetail.turns).toHaveLength(2);
      expect(adminDetail.turns[1]).toMatchObject({ role: 'agent', provider: 'google', ttftMs: 300 });
      expect(adminDetail.tools[0]?.input).toEqual({ answer: '[redacted]' });
      const own = await app.inject({ method: 'GET', url: `/api/calls/${guestCallId}?viewKey=${VIEW_KEY}` });
      expect(own.statusCode).toBe(200);
      expect(own.json<CallDetailResponse>().call.summary).toBe('Guest talked about knee pain');
      const lookup = await app.inject({ method: 'GET', url: `/api/calls?viewKey=${VIEW_KEY}` });
      expect(lookup.json<CallSummary[]>().map((call) => call.id)).toEqual([guestCallId]);
    });

    it('redacts verify_identity input even if the stored row held the answer', async () => {
      insertToolEvent(db, { callId: residentCallId, name: 'verify_identity', input: { answer: '1945' }, output: {} });
      start();
      const detail = (await app.inject({ method: 'GET', url: `/api/calls/${residentCallId}`, headers: admin })).json<CallDetailResponse>();
      expect(JSON.stringify(detail.tools)).not.toContain('1945');
    });

    it('returns 404 for unknown or malformed call ids', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: '/api/calls/9999', headers: admin })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: '/api/calls/abc', headers: admin })).statusCode).toBe(404);
    });
  });

  describe('handoff fields and callback tasks', () => {
    it('exposes the handoff state on a call and its summary', async () => {
      start();
      db.prepare(
        "UPDATE calls SET handoff_status = 'ringing', handoff_reason_code = 'safety' WHERE id = ?",
      ).run(residentCallId);
      const detail = (await app.inject({ method: 'GET', url: `/api/calls/${String(residentCallId)}`, headers: admin })).json<CallDetailResponse>();
      expect(detail.call).toMatchObject({ handoffStatus: 'ringing', handoffReasonCode: 'safety' });
      const calls = (await app.inject({ method: 'GET', url: '/api/calls', headers: admin })).json<CallSummary[]>();
      expect(calls.find((call) => call.id === residentCallId)?.handoffStatus).toBe('ringing');
      expect(calls.find((call) => call.id === guestCallId)?.handoffStatus).toBeNull();
    });

    it('marks callback tasks and lists them first on the overview', async () => {
      start();
      insertAlert(db, { personId: margaretId, level: 'attention', reason: 'Older concern', quote: 'x' });
      const task = insertAlert(db, {
        personId: margaretId,
        level: 'attention',
        reason: 'Call back Margaret: wants a person',
        quote: '',
        kind: 'callback',
      });
      insertAlert(db, { personId: margaretId, level: 'urgent', reason: 'Newer concern', quote: 'y' });
      const alerts = (await app.inject({ method: 'GET', url: '/api/alerts?status=open', headers: admin })).json<AlertItem[]>();
      expect(alerts.find((alert) => alert.id === task)?.kind).toBe('callback');
      expect(alerts.filter((alert) => alert.kind === 'callback')).toHaveLength(1);
      const overview = (await app.inject({ method: 'GET', url: '/api/overview', headers: admin })).json<OverviewResponse>();
      expect(overview.alerts[0]?.id).toBe(task);
    });
  });

  describe('alerts', () => {
    let residentAlert: number;
    let guestAlert: number;

    beforeEach(() => {
      residentAlert = insertAlert(db, { personId: margaretId, callId: residentCallId, level: 'urgent', reason: 'Fell', quote: 'I fell' });
      guestAlert = insertAlert(db, { personId: guestId, level: 'attention', reason: 'Guest worry', quote: '' });
    });

    it('lists open alerts with mapped levels and refuses the list without the admin key', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: '/api/alerts?status=open' })).statusCode).toBe(401);
      const publicList = (await app.inject({ method: 'GET', url: '/api/alerts?status=open', headers: admin })).json<AlertItem[]>();
      expect(publicList.find((alert) => alert.id === residentAlert)).toMatchObject({
        level: 'urgent',
        quote: 'I fell',
        owner: null,
        callId: residentCallId,
        person: { id: margaretId, preferredName: 'Margaret', type: 'resident' },
      });
      const adminList = (await app.inject({ method: 'GET', url: '/api/alerts', headers: admin })).json<AlertItem[]>();
      expect(adminList.find((alert) => alert.id === guestAlert)).toMatchObject({ level: 'warning', quote: null });
    });

    it('rejects an invalid status filter', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: '/api/alerts?status=bogus', headers: admin })).statusCode).toBe(400);
    });

    it('requires admin to resolve or assign', async () => {
      start();
      expect((await app.inject({ method: 'POST', url: `/api/alerts/${residentAlert}/resolve` })).statusCode).toBe(401);
      expect(
        (await app.inject({ method: 'POST', url: `/api/alerts/${residentAlert}/assign`, payload: { owner: 'Dana' } })).statusCode,
      ).toBe(401);
    });

    it('assigns and resolves as admin', async () => {
      start();
      const assigned = await app.inject({
        method: 'POST',
        url: `/api/alerts/${residentAlert}/assign`,
        headers: admin,
        payload: { owner: 'Dana' },
      });
      expect(assigned.json<AlertItem>()).toMatchObject({ owner: 'Dana', status: 'open' });
      const resolved = await app.inject({ method: 'POST', url: `/api/alerts/${residentAlert}/resolve`, headers: admin });
      expect(resolved.json<AlertItem>()).toMatchObject({ status: 'resolved', owner: 'Dana' });
      const open = (await app.inject({ method: 'GET', url: '/api/alerts?status=open', headers: admin })).json<AlertItem[]>();
      expect(open.some((alert) => alert.id === residentAlert)).toBe(false);
      const missing = await app.inject({ method: 'POST', url: '/api/alerts/9999/resolve', headers: admin });
      expect(missing.statusCode).toBe(404);
      const badOwner = await app.inject({
        method: 'POST',
        url: `/api/alerts/${residentAlert}/assign`,
        headers: admin,
        payload: { owner: '  ' },
      });
      expect(badOwner.statusCode).toBe(400);
    });
  });

  describe('schedule', () => {
    it('returns real scheduled calls and simulated defaults for residents without a phone', async () => {
      const due = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const id = insertScheduledCall(db, { personId: margaretId, dueAt: due, reason: 'Check-in', source: 'default' });
      insertScheduledCall(db, { personId: guestId, dueAt: due, reason: 'Try-it callback', source: 'judge' });
      start();
      expect((await app.inject({ method: 'GET', url: '/api/schedule?days=3' })).statusCode).toBe(401);
      const items = (await app.inject({ method: 'GET', url: '/api/schedule?days=3', headers: admin })).json<ScheduleItem[]>();
      expect(items.find((item) => item.id === id)).toMatchObject({
        personName: 'Margaret',
        simulated: false,
        status: 'pending',
        source: 'default',
      });
      expect(items.some((item) => item.personId === guestId)).toBe(true);
      const simulated = items.filter((item) => item.simulated);
      expect(simulated.length).toBeGreaterThan(0);
      expect(simulated.every((item) => item.id === null && item.dueAt >= new Date().toISOString())).toBe(true);
    });
  });

  describe('overview', () => {
    it('summarises the day', async () => {
      insertLlmUsage(db, {
        taskClass: 'conversation', provider: 'deepseek', model: 'm', ttftMs: 400, totalMs: 900,
        inputTokens: 1, outputTokens: 1, costUsd: 0.01, hedged: false, fallback: false,
      });
      insertLlmUsage(db, {
        taskClass: 'conversation', provider: 'deepseek', model: 'm', ttftMs: 600, totalMs: 900,
        inputTokens: 1, outputTokens: 1, costUsd: 0.02, hedged: false, fallback: false,
      });
      const seededOpen = (db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE status = 'open'").get() as { n: number }).n;
      insertAlert(db, { personId: margaretId, level: 'attention', reason: 'x', quote: '' });
      start();
      const overview = (await app.inject({ method: 'GET', url: '/api/overview', headers: admin })).json<OverviewResponse>();
      expect(overview.stats).toMatchObject({
        callsToday: 2,
        answeredRate: 1,
        openAlerts: seededOpen + 1,
        medianTtftMs: 500,
        medianTtftProvider: 'deepseek',
      });
      expect(overview.liveCalls.map((call) => call.id)).toEqual([residentCallId]);
      expect(overview.recentCalls).toHaveLength(6);
      expect(overview.recentCalls.find((call) => call.id === guestCallId)?.summary).toBe('Guest talked about knee pain');
      expect(overview.spend).toEqual({
        twilioSpentUsd: 20,
        twilioCeilingUsd: 20,
        deepseekTodayUsd: 0.03,
        outboundPausedReason: 'budget_reached',
      });
      expect(overview.alerts.length).toBeLessThanOrEqual(5);
    });
  });

  describe('models', () => {
    it('reports provider status, recent requests and hourly latency', async () => {
      const entry: ProviderEntry = {
        id: 'google',
        modelId: 'gemini-test',
        model: {} as ProviderEntry['model'],
        classes: ['conversation', 'dev'],
        priority: 1,
        rpd: 500,
        paid: false,
      };
      const health = new ProviderHealth({ now: Date.now, windowSize: 5, defaultCooldownMs: 1000, geminiReserve: 0.15 });
      health.recordStart(entry);
      health.recordSuccess(entry, 320, 0);
      const router = new LlmRouter({ entries: [entry], health, hedgeMs: 700, now: Date.now });
      insertLlmUsage(db, {
        taskClass: 'conversation', provider: 'google', model: 'gemini-test', ttftMs: 320, totalMs: 800,
        inputTokens: 1, outputTokens: 1, costUsd: 0, hedged: true, fallback: false,
      });
      start({}, router);
      const models = (await app.inject({ method: 'GET', url: '/api/models', headers: admin })).json<ModelsResponse>();
      expect(models.providers).toEqual([
        {
          id: 'google',
          model: 'gemini-test',
          classes: ['conversation', 'dev'],
          available: true,
          cooldownUntil: null,
          medianTtftMs: 320,
          requestsToday: 1,
          rpd: 500,
          spentTodayUsd: 0,
        },
      ]);
      expect(models.recent[0]).toMatchObject({ provider: 'google', taskClass: 'conversation', hedged: true });
      expect(models.hourly[0]).toMatchObject({ provider: 'google', medianTtftMs: 320, count: 1 });
    });

    it('reports a provider in cooldown without changing its state', () => {
      const entry: ProviderEntry = {
        id: 'deepseek', modelId: 'm', model: {} as ProviderEntry['model'], classes: ['conversation'], priority: 2, paid: true,
      };
      const health = new ProviderHealth({ now: Date.now, windowSize: 5, defaultCooldownMs: 60_000, geminiReserve: 0 });
      health.recordStart(entry);
      health.recordFailure(entry, Object.assign(new Error('x'), { name: 'TimeoutError' }));
      const router = new LlmRouter({ entries: [entry], health, hedgeMs: 700, now: Date.now });
      const first = router.snapshot()[0];
      expect(first?.available).toBe(false);
      expect(first?.cooldownUntil).not.toBeNull();
      expect(router.snapshot()).toEqual(router.snapshot());
    });
  });

  describe('settings', () => {
    it('is admin only', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(401);
      const settings = (await app.inject({ method: 'GET', url: '/api/settings', headers: admin })).json<Record<string, unknown>>();
      expect(settings).toMatchObject({ outboundEnabled: false, hedgeMs: 700 });
      expect(typeof settings.voice).toBe('string');
    });
  });

  describe('person detail', () => {
    it('returns the resident detail to admins', async () => {
      insertAlert(db, { personId: margaretId, level: 'attention', reason: 'x', quote: 'q' });
      start();
      const detail = (await app.inject({ method: 'GET', url: `/api/people/${margaretId}`, headers: admin })).json<PersonDetailResponse>();
      expect(detail.person).toMatchObject({ id: margaretId, type: 'resident', preferredName: 'Margaret' });
      expect(detail.memory.rollingSummary.length).toBeGreaterThan(0);
      expect(Array.isArray(detail.memory.openItems)).toBe(true);
      expect(detail.recentCalls.length).toBeGreaterThan(0);
      expect(detail.alerts.length).toBeGreaterThan(0);
      expect(Array.isArray(detail.notes)).toBe(true);
      expect(JSON.stringify(detail)).not.toMatch(/verification|\+1\d{10}/);
    });

    it('refuses person detail without the admin key and shows guests masked to admins', async () => {
      start();
      expect((await app.inject({ method: 'GET', url: `/api/people/${guestId}` })).statusCode).toBe(401);
      const detail = (await app.inject({ method: 'GET', url: `/api/people/${guestId}`, headers: admin })).json<PersonDetailResponse>();
      expect(detail.person).toMatchObject({ type: 'guest', maskedPhone: '•• 23' });
      expect(JSON.stringify(detail)).not.toContain('+15557654323');
    });
  });

  describe('memory edits', () => {
    it('requires admin and validates the body', async () => {
      start();
      const url = `/api/people/${margaretId}/memory`;
      expect((await app.inject({ method: 'PUT', url, payload: { rollingSummary: 'x' } })).statusCode).toBe(401);
      const bad = await app.inject({ method: 'PUT', url, headers: admin, payload: { openItems: [1] } });
      expect(bad.statusCode).toBe(400);
      const missing = await app.inject({ method: 'PUT', url: '/api/people/9999/memory', headers: admin, payload: {} });
      expect(missing.statusCode).toBe(404);
    });

    it('updates the summary and items, keeping the field that was not sent', async () => {
      start();
      const url = `/api/people/${margaretId}/memory`;
      const first = await app.inject({ method: 'PUT', url, headers: admin, payload: { rollingSummary: 'New summary' } });
      expect(first.json<{ rollingSummary: string; openItems: string[] }>().rollingSummary).toBe('New summary');
      const items = first.json<{ openItems: string[] }>().openItems;
      const second = await app.inject({ method: 'PUT', url, headers: admin, payload: { openItems: ['Ask about tomatoes'] } });
      expect(second.json()).toMatchObject({ rollingSummary: 'New summary', openItems: ['Ask about tomatoes'] });
      expect(items).not.toEqual(['Ask about tomatoes']);
    });
  });

  describe('call now', () => {
    it('requires admin', async () => {
      start({ OUTBOUND_CALLS_ENABLED: 'true' });
      expect((await app.inject({ method: 'POST', url: `/api/people/${margaretId}/call-now` })).statusCode).toBe(401);
    });

    it('refuses residents without a phone and guests', async () => {
      start({ OUTBOUND_CALLS_ENABLED: 'true' });
      const noPhone = await app.inject({ method: 'POST', url: `/api/people/${margaretId}/call-now`, headers: admin });
      expect(noPhone.statusCode).toBe(422);
      const guest = await app.inject({ method: 'POST', url: `/api/people/${guestId}/call-now`, headers: admin });
      expect(guest.statusCode).toBe(404);
    });

    it('returns 409 callbacks_paused while outbound calls are off', async () => {
      db.prepare('UPDATE people SET phone_e164 = ? WHERE id = ?').run('+15550001111', margaretId);
      start();
      const response = await app.inject({ method: 'POST', url: `/api/people/${margaretId}/call-now`, headers: admin });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: 'callbacks_paused' });
    });

    it('inserts a manual scheduled call due now', async () => {
      db.prepare('UPDATE people SET phone_e164 = ? WHERE id = ?').run('+15550001111', margaretId);
      start({ OUTBOUND_CALLS_ENABLED: 'true' });
      const response = await app.inject({ method: 'POST', url: `/api/people/${margaretId}/call-now`, headers: admin });
      expect(response.statusCode).toBe(201);
      const { scheduledCallId } = response.json<{ scheduledCallId: number }>();
      const row = db
        .prepare<[number], { source: string; status: string; due_at: string; person_id: number }>(
          'SELECT source, status, due_at, person_id FROM scheduled_calls WHERE id = ?',
        )
        .get(scheduledCallId);
      expect(row).toMatchObject({ source: 'manual', status: 'pending', person_id: margaretId });
      expect(Date.parse(row?.due_at ?? '')).toBeLessThanOrEqual(Date.now());
    });
  });
});
