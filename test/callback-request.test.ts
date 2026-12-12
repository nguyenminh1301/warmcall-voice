import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { fixedGuard } from './spend-fakes.js';
import { registerCallbackRequestRoute } from '../src/routes/callback-request.js';

const now = new Date('2026-06-10T16:00:00.000Z');

describe('POST /api/callback-request', () => {
  let app: FastifyInstance;
  let db: Database;
  let fetchCalls: { url: string; body: string }[];
  let turnstileOk: boolean;

  async function start(env: Record<string, string> = { OUTBOUND_CALLS_ENABLED: 'true' }) {
    db = openDatabase(':memory:');
    fetchCalls = [];
    turnstileOk = true;
    app = Fastify();
    registerCallbackRequestRoute(app, {
      config: loadConfig(env),
      db,
      guard: fixedGuard(env.OUTBOUND_CALLS_ENABLED === 'true'),
      clock: () => now,
      fetch: (input, init) => {
        fetchCalls.push({ url: input as string, body: init?.body as string });
        return Promise.resolve(Response.json({ success: turnstileOk }));
      },
    });
    await app.ready();
  }

  afterEach(async () => {
    await app.close();
  });

  const post = (payload: unknown, remoteAddress = '10.0.0.1') =>
    app.inject({ method: 'POST', url: '/api/callback-request', payload: payload as object, remoteAddress });

  const count = (table: string): number =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  it('schedules a judge callback for a new guest and stores the name', async () => {
    await start();
    const response = await post({ phone: '(415) 555-0123', firstName: ' Sam ' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, etaSeconds: 60 });
    expect(
      db
        .prepare(
          `SELECT p.type, p.phone_e164, p.preferred_name, s.source, s.reason, s.status, s.due_at
           FROM scheduled_calls s JOIN people p ON p.id = s.person_id`,
        )
        .get(),
    ).toEqual({
      type: 'guest',
      phone_e164: '+14155550123',
      preferred_name: 'Sam',
      source: 'judge',
      reason: 'Try-it callback request',
      status: 'pending',
      due_at: now.toISOString(),
    });
  });

  it('rejects an invalid or non US/CA number', async () => {
    await start();
    for (const phone of ['12345', '+447700900123', '', undefined]) {
      const response = await post({ phone });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ ok: false, reason: 'invalid_phone' });
    }
    expect(count('scheduled_calls')).toBe(0);
  });

  it('refuses a resident number without creating anything', async () => {
    await start();
    db.prepare(
      `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone, default_call_time, created_at)
       VALUES ('resident', 'M H', 'M', '+14155550100', 'America/New_York', '09:00', ?)`,
    ).run(now.toISOString());
    const response = await post({ phone: '415-555-0100' });
    expect(response.statusCode).toBe(409);
    expect(count('scheduled_calls')).toBe(0);
    expect(count('people')).toBe(1);
  });

  it('allows one callback per number per day', async () => {
    await start();
    expect((await post({ phone: '4155550123' })).statusCode).toBe(200);
    const second = await post({ phone: '4155550123' }, '10.0.0.2');
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({ ok: false, reason: 'number_daily_limit' });
    expect(count('scheduled_calls')).toBe(1);
  });

  it('stops at the global daily cap', async () => {
    await start({ OUTBOUND_CALLS_ENABLED: 'true', GUEST_CALLBACK_DAILY_CAP: '1' });
    expect((await post({ phone: '4155550123' }, '10.0.0.1')).statusCode).toBe(200);
    const second = await post({ phone: '4155550124' }, '10.0.0.2');
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({ ok: false, reason: 'global_daily_limit' });
  });

  it('limits each IP to three requests per hour', async () => {
    await start();
    for (const n of [1, 2, 3]) {
      expect((await post({ phone: `415555012${n}` })).statusCode).toBe(200);
    }
    const blocked = await post({ phone: '4155550129' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ ok: false, reason: 'ip_limit' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await post({ phone: '4155550129' }, '10.0.0.9')).statusCode).toBe(200);
  });

  it('verifies the Turnstile token with Cloudflare when a secret is configured', async () => {
    await start({ OUTBOUND_CALLS_ENABLED: 'true', TURNSTILE_SECRET_KEY: 'sekret' });
    const missing = await post({ phone: '4155550123' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toEqual({ ok: false, reason: 'turnstile_failed' });

    const ok = await post({ phone: '4155550123', turnstileToken: 'tok' }, '10.0.0.2');
    expect(ok.statusCode).toBe(200);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const sent = new URLSearchParams(fetchCalls[0]?.body);
    expect(sent.get('secret')).toBe('sekret');
    expect(sent.get('response')).toBe('tok');
    expect(sent.get('remoteip')).toBe('10.0.0.2');
  });

  it('rejects a Turnstile token that Cloudflare refuses', async () => {
    await start({ OUTBOUND_CALLS_ENABLED: 'true', TURNSTILE_SECRET_KEY: 'sekret' });
    turnstileOk = false;
    const response = await post({ phone: '4155550123', turnstileToken: 'bad' });
    expect(response.statusCode).toBe(400);
    expect(count('scheduled_calls')).toBe(0);
  });

  it('records the request but reports callbacks paused when outbound is disabled', async () => {
    await start({});
    const response = await post({ phone: '4155550123' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ ok: false, reason: 'callbacks_paused' });
    expect(count('scheduled_calls')).toBe(1);
  });
});
