import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdminAuth, ADMIN_KEY_MIN_LENGTH } from '../src/api/admin-auth.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { getCallDetail, listCalls } from '../src/api/queries.js';
import { createCall, insertTurn } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { CallDetailResponse, CallSummary } from '../src/shared/api-types.js';
import { fixedGuard } from './spend-fakes.js';

const ADMIN_TOKEN = 'a-long-admin-key-for-tests';
const admin = { authorization: `Bearer ${ADMIN_TOKEN}` };
const VIEW_KEY = 'e'.repeat(32);

const CARE_ROUTES: { method: 'GET' | 'POST' | 'PUT'; url: string }[] = [
  { method: 'GET', url: '/api/overview' },
  { method: 'GET', url: '/api/calls' },
  { method: 'GET', url: '/api/calls/1' },
  { method: 'GET', url: '/api/alerts' },
  { method: 'GET', url: '/api/schedule' },
  { method: 'GET', url: '/api/models' },
  { method: 'GET', url: '/api/settings' },
  { method: 'GET', url: '/api/people' },
  { method: 'GET', url: '/api/people/1' },
  { method: 'GET', url: '/api/people/1/weekly-report' },
  { method: 'GET', url: '/api/events' },
  { method: 'POST', url: '/api/alerts/1/resolve' },
  { method: 'PUT', url: '/api/people/1/memory' },
  { method: 'POST', url: '/api/people/1/call-now' },
  { method: 'POST', url: '/api/voice-token' },
  { method: 'GET', url: '/api/nope' },
];

describe('admin gate', () => {
  let app: FastifyInstance;
  let db: Database;
  let residentCallId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    residentCallId = createCall(db, { personId: 1, direction: 'browser', viewKey: VIEW_KEY, startedAt: new Date() });
    insertTurn(db, { callId: residentCallId, idx: 0, role: 'user', text: 'private words' });
    app = buildApp({ config: loadConfig({ ADMIN_TOKEN }), db, guard: fixedGuard(false) });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it.each(CARE_ROUTES)('refuses $method $url without the admin key', async ({ method, url }) => {
    const response = await app.inject({ method, url, payload: method === 'GET' ? undefined : {} });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });
  });

  it.each(CARE_ROUTES.filter((route) => route.url !== '/api/events'))(
    'lets $method $url through with the admin key',
    async ({ method, url }) => {
      const response = await app.inject({ method, url, headers: admin, payload: method === 'GET' ? undefined : {} });
      expect(response.statusCode).not.toBe(401);
    },
  );

  it('keeps the public routes open', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/public-config' })).statusCode).toBe(200);
    const session = await app.inject({ method: 'GET', url: '/api/admin/session' });
    expect(session.json()).toEqual({ admin: false });
    expect((await app.inject({ method: 'DELETE', url: '/api/admin/session' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/admin/session', payload: { token: 'x' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).not.toBe(401);
  });

  it('refuses a view-key read with an empty key and other methods on the call routes', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/calls?viewKey=' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/calls/${residentCallId}?viewKey=` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/calls/abc?viewKey=k' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: `/api/calls?viewKey=${VIEW_KEY}` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/people?viewKey=${VIEW_KEY}` })).statusCode).toBe(401);
  });

  it('lists nothing for a wrong view key', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/calls?viewKey=wrong' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it('shows a view-key call, resident or guest, only to its own key', async () => {
    const own = await app.inject({ method: 'GET', url: `/api/calls?viewKey=${VIEW_KEY}` });
    expect(own.json<CallSummary[]>().map((call) => call.id)).toEqual([residentCallId]);
    const detail = await app.inject({ method: 'GET', url: `/api/calls/${residentCallId}?viewKey=${VIEW_KEY}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<CallDetailResponse>().turns[0]?.text).toBe('private words');

    const otherKey = 'f'.repeat(32);
    expect((await app.inject({ method: 'GET', url: `/api/calls/${residentCallId}?viewKey=${otherKey}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/calls?viewKey=${otherKey}` })).json()).toEqual([]);
    // Another call (no key of its own) is not readable with this key either.
    const other = createCall(db, { personId: 1, direction: 'outbound', startedAt: new Date() });
    expect((await app.inject({ method: 'GET', url: `/api/calls/${other}?viewKey=${VIEW_KEY}` })).statusCode).toBe(404);
  });

  it('sends no-store on every API response', async () => {
    for (const [url, headers] of [
      ['/api/public-config', {}],
      ['/api/overview', {}],
      ['/api/overview', admin],
      ['/api/calls?viewKey=wrong', {}],
    ] as const) {
      const response = await app.inject({ method: 'GET', url, headers });
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('accepts a signed session cookie as well as the bearer key', async () => {
    const signIn = await app.inject({ method: 'POST', url: '/api/admin/session', payload: { token: ADMIN_TOKEN } });
    expect(signIn.statusCode).toBe(200);
    const cookie = String(signIn.headers['set-cookie']).split(';')[0] as string;
    expect((await app.inject({ method: 'GET', url: '/api/overview', headers: { cookie } })).statusCode).toBe(200);
  });
});

describe('call queries for non-admin viewers', () => {
  it('return nothing without a view key and only the matching call with one', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const keyed = createCall(db, { personId: 1, direction: 'browser', viewKey: VIEW_KEY, startedAt: new Date() });
    const plain = createCall(db, { personId: 1, direction: 'outbound', startedAt: new Date() });
    expect(listCalls(db, {}, { admin: false })).toEqual([]);
    expect(listCalls(db, {}, { admin: false, viewKey: null })).toEqual([]);
    expect(listCalls(db, {}, { admin: false, viewKey: VIEW_KEY }).map((call) => call.id)).toEqual([keyed]);
    expect(listCalls(db, {}, { admin: true }).map((call) => call.id)).toContain(plain);
    expect(getCallDetail(db, plain, { admin: false, viewKey: VIEW_KEY }).ok).toBe(false);
    expect(getCallDetail(db, keyed, { admin: false, viewKey: null }).ok).toBe(false);
    db.close();
  });
});

describe('admin key checks', () => {
  it('works with a short key but rejects a prefix, an extension and an empty value', () => {
    const short = 'shortkey';
    expect(short.length).toBeLessThan(ADMIN_KEY_MIN_LENGTH);
    const auth = new AdminAuth({ ADMIN_TOKEN: short, PUBLIC_BASE_URL: undefined });
    expect(auth.checkToken(short)).toBe(true);
    expect(auth.checkToken('short')).toBe(false);
    expect(auth.checkToken(`${short}x`)).toBe(false);
    expect(auth.checkToken('')).toBe(false);
  });

  it('refuses everything when no key is configured', () => {
    const auth = new AdminAuth({ ADMIN_TOKEN: undefined, PUBLIC_BASE_URL: undefined });
    expect(auth.checkToken('')).toBe(false);
    expect(auth.checkToken('anything')).toBe(false);
  });

  it('serves the app with a short key configured', async () => {
    const app = buildApp({ config: loadConfig({ ADMIN_TOKEN: 'short' }), db: openDatabase(':memory:') });
    const response = await app.inject({ method: 'GET', url: '/api/overview', headers: { authorization: 'Bearer short' } });
    expect(response.statusCode).toBe(200);
    await app.close();
  });
});

describe('failed sign-in tracking', () => {
  it('keeps answering after many different clients failed', async () => {
    const app = buildApp({ config: loadConfig({ ADMIN_TOKEN }), db: openDatabase(':memory:') });
    for (let i = 0; i < 1005; i += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/admin/session',
        remoteAddress: `10.0.${String(Math.floor(i / 250))}.${String(i % 250)}`,
        payload: { token: 'wrong' },
      });
      expect(response.statusCode).toBe(401);
    }
    await app.close();
  });
});
