import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { insertAlert, insertToolEvent } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { EventBus, busOf, payloadFor, type BusMessage } from '../src/events/bus.js';
import { installEventBus, publishTurn } from '../src/events/publish.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import { startCallRuntime } from '../src/relay/call-runtime.js';

const VIEW_KEY = 'c'.repeat(32);

function setup() {
  const db = openDatabase(':memory:');
  seedIfEmpty(db, { now: new Date() });
  const bus = new EventBus();
  installEventBus(db, bus);
  const messages: BusMessage[] = [];
  bus.subscribe((message) => messages.push(message));
  return { db, bus, messages };
}

function startRuntime(db: Database, customParameters: Record<string, string>, from?: string) {
  const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: () => undefined };
  return startCallRuntime(
    {
      db,
      router,
      clock: () => new Date('2030-01-01T10:00:00Z'),
      send: () => undefined,
      log: () => undefined,
      logError: () => undefined,
      setTimer: () => () => undefined,
    },
    { callSid: 'CA-events', ...(from ? { from } : {}), customParameters },
  );
}

describe('EventBus filtering', () => {
  const message: BusMessage = {
    event: 'call.turn',
    callId: 1,
    guest: true,
    viewKey: VIEW_KEY,
    full: { callId: 1, turn: { text: 'secret' } },
    redacted: { callId: 1 },
  };

  it('gives events to admins and the matching view key in full, and nothing to anyone else', () => {
    expect(payloadFor(message, { admin: true, viewKey: null })).toBe(message.full);
    expect(payloadFor(message, { admin: false, viewKey: VIEW_KEY })).toBe(message.full);
    expect(payloadFor(message, { admin: false, viewKey: 'd'.repeat(32) })).toBeNull();
    expect(payloadFor(message, { admin: false, viewKey: null })).toBeNull();
  });

  it('applies the same rule to resident events: only admins and the call own view key see them', () => {
    const resident = { ...message, guest: false };
    expect(payloadFor(resident, { admin: false, viewKey: null })).toBeNull();
    expect(payloadFor(resident, { admin: false, viewKey: 'd'.repeat(32) })).toBeNull();
    expect(payloadFor(resident, { admin: false, viewKey: VIEW_KEY })).toBe(resident.full);
    expect(payloadFor(resident, { admin: true, viewKey: null })).toBe(resident.full);
  });

  it('never matches a null view key against a null message view key', () => {
    const noKey = { ...message, viewKey: null };
    expect(payloadFor(noKey, { admin: false, viewKey: null })).toBeNull();
  });

  it('stops delivering after unsubscribe and survives a throwing subscriber', () => {
    const bus = new EventBus();
    const seen: number[] = [];
    bus.subscribe(() => {
      throw new Error('boom');
    });
    const off = bus.subscribe((m) => seen.push(m.callId));
    bus.publish(message);
    off();
    bus.publish(message);
    expect(seen).toEqual([1]);
    expect(bus.subscriberCount).toBe(1);
  });
});

describe('call runtime publishing', () => {
  it('publishes start, turns, interrupt and end for a resident call in full', () => {
    const { db, messages } = setup();
    const runtime = startRuntime(db, { direction: 'outbound', personId: '1' });
    expect(messages.map((m) => m.event)).toEqual(['call.started']);
    expect(messages[0]).toMatchObject({ guest: false, full: { callId: runtime.ctx.callId } });

    runtime.finish();
    const ended = messages.find((m) => m.event === 'call.ended');
    expect(ended?.full).toEqual({ callId: runtime.ctx.callId, status: 'completed' });
  });

  it('publishes an interrupt event for an interrupted turn', () => {
    const { db, messages } = setup();
    const runtime = startRuntime(db, { direction: 'outbound', personId: '1' });
    publishTurn(db, runtime.ctx.callId, {
      idx: 3, role: 'agent', text: 'Hello there', spokenText: 'Hello', interrupted: true, provider: 'google',
      model: 'm', ttftMs: 200, totalMs: 500, hedged: false, fallback: false, at: new Date().toISOString(),
    });
    expect(messages.map((m) => m.event)).toEqual(['call.started', 'call.turn', 'call.interrupt']);
    expect(messages[2]?.full).toEqual({ callId: runtime.ctx.callId, idx: 3 });
  });

  it('keeps guest turn text out of the redacted payload and stores the view key', async () => {
    const { db, messages } = setup();
    const guest = createGuest(db, { now: new Date() });
    const runtime = startRuntime(db, {
      direction: 'browser',
      purpose: 'guest',
      personId: String(guest.id),
      viewKey: VIEW_KEY,
    });
    const stored = db
      .prepare<[number], { view_key: string }>('SELECT view_key FROM calls WHERE id = ?')
      .get(runtime.ctx.callId);
    expect(stored?.view_key).toBe(VIEW_KEY);

    await runtime.session.handle(
      JSON.stringify({ type: 'prompt', voicePrompt: 'my secret worry', lang: 'en-US', last: true }),
    ).catch(() => undefined);
    const turn = messages.find((m) => m.event === 'call.turn');
    expect(turn).toMatchObject({ guest: true, viewKey: VIEW_KEY });
    expect(JSON.stringify(turn?.full)).toContain('my secret worry');
    expect(turn?.redacted).toEqual({ callId: runtime.ctx.callId });
    expect(JSON.stringify(turn?.redacted)).not.toContain('secret');
  });

  it('ignores a malformed view key', () => {
    const { db } = setup();
    const guest = createGuest(db, { now: new Date() });
    const runtime = startRuntime(db, { direction: 'browser', personId: String(guest.id), viewKey: 'nope' });
    const stored = db
      .prepare<[number], { view_key: string | null }>('SELECT view_key FROM calls WHERE id = ?')
      .get(runtime.ctx.callId);
    expect(stored?.view_key).toBeNull();
  });

  it('marks a demo browser call as the resident verified, but not without demo=1', () => {
    const { db } = setup();
    const demo = startRuntime(db, { direction: 'browser', purpose: 'inbound', personId: '1', demo: '1' });
    expect(demo.ctx.verified).toBe(true);
    expect(demo.ctx.person?.type).toBe('resident');
    const plain = startRuntime(db, { direction: 'browser', purpose: 'inbound', personId: '1' });
    expect(plain.ctx.verified).toBe(false);
    const phoneDemo = startRuntime(db, { direction: 'inbound', purpose: 'inbound', personId: '1', demo: '1' });
    expect(phoneDemo.ctx.verified).toBe(false);
  });
});

describe('database hooks', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  it('publishes every alert insert; alerts are admin only', () => {
    const { db, messages } = ctx;
    insertAlert(db, { personId: 1, level: 'urgent', reason: 'Fell', quote: 'I fell' });
    const guest = createGuest(db, { now: new Date() });
    insertAlert(db, { personId: guest.id, level: 'attention', reason: 'Guest worry', quote: '' });
    const alerts = messages.filter((m) => m.event === 'alert.created');
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatchObject({ guest: false, full: { alert: { level: 'urgent', reason: 'Fell' } } });
    expect(payloadFor(alerts[0] as BusMessage, { admin: false, viewKey: null })).toBeNull();
    expect(payloadFor(alerts[0] as BusMessage, { admin: true, viewKey: null })).not.toBeNull();
    expect(alerts[1]).toMatchObject({ guest: true, redacted: null });
    expect(payloadFor(alerts[1] as BusMessage, { admin: false, viewKey: null })).toBeNull();
    expect(payloadFor(alerts[1] as BusMessage, { admin: true, viewKey: null })).not.toBeNull();
  });

  it('publishes tool events with the verify_identity answer redacted', () => {
    const { db, messages } = ctx;
    const guest = createGuest(db, { now: new Date() });
    const runtime = startRuntime(db, { direction: 'browser', personId: String(guest.id), viewKey: VIEW_KEY });
    insertToolEvent(db, { callId: runtime.ctx.callId, name: 'verify_identity', input: { answer: '1945' }, output: { verified: true } });
    const tool = messages.find((m) => m.event === 'call.tool');
    expect(tool?.guest).toBe(true);
    expect(JSON.stringify(tool?.full)).not.toContain('1945');
    expect(tool?.redacted).toEqual({ callId: runtime.ctx.callId });
  });

  it('does not break inserts when a hook throws', () => {
    const { db, bus } = ctx;
    bus.subscribe(() => {
      throw new Error('subscriber failure');
    });
    expect(() => insertAlert(db, { personId: 1, level: 'attention', reason: 'x', quote: '' })).not.toThrow();
  });
});

describe('GET /api/events', () => {
  let app: FastifyInstance;
  let db: Database;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    app = buildApp({ config: loadConfig({ ADMIN_TOKEN: 'admin-secret-value' }), db });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('answers with event-stream headers, a retry hint and delivers events', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/events',
      headers: { authorization: 'Bearer admin-secret-value' },
      payloadAsStream: true,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/event-stream');
    expect(response.headers['cache-control']).toBe('no-store');

    const stream = response.stream();
    const chunks: string[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
    insertAlert(db, { personId: 1, level: 'urgent', reason: 'Fell', quote: 'I fell' });
    await vi.waitFor(() => {
      expect(chunks.join('')).toContain('event: alert.created');
    });
    const text = chunks.join('');
    expect(text.startsWith('retry: 3000\n\n')).toBe(true);
    expect(text).toContain('"reason":"Fell"');
    stream.destroy();
  });

  it('refuses the stream without a key and hides call text from other view keys', async () => {
    const guest = createGuest(db, { now: new Date() });
    const open = async (url: string, headers: Record<string, string> = {}) => {
      const response = await app.inject({ method: 'GET', url, headers, payloadAsStream: true });
      const chunks: string[] = [];
      response.stream().on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
      return { chunks, close: () => response.stream().destroy() };
    };
    expect((await app.inject({ method: 'GET', url: '/api/events' })).statusCode).toBe(401);
    const otherSub = await open(`/api/events?viewKey=${'d'.repeat(32)}`);
    const ownSub = await open(`/api/events?viewKey=${VIEW_KEY}`);
    const adminSub = await open('/api/events', { authorization: 'Bearer admin-secret-value' });

    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: () => undefined };
    const runtime = startCallRuntime(
      {
        db, router, clock: () => new Date(), send: () => undefined, log: () => undefined,
        logError: () => undefined, setTimer: () => () => undefined,
      },
      { callSid: 'CA-sse', customParameters: { direction: 'browser', personId: String(guest.id), viewKey: VIEW_KEY } },
    );
    await runtime.session
      .handle(JSON.stringify({ type: 'prompt', voicePrompt: 'private words', lang: 'en-US', last: true }))
      .catch(() => undefined);

    await vi.waitFor(() => {
      expect(adminSub.chunks.join('')).toContain('private words');
      expect(ownSub.chunks.join('')).toContain('private words');
    });
    const otherText = otherSub.chunks.join('');
    expect(otherText).not.toContain('event: call.');
    expect(otherText).not.toContain('private words');
    for (const sub of [otherSub, ownSub, adminSub]) sub.close();
  });

  it('removes the subscriber when the client disconnects', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/events',
      headers: { authorization: 'Bearer admin-secret-value' },
      payloadAsStream: true,
    });
    response.stream().resume();
    response.stream().destroy();
    // A later publish must not throw even though the subscriber is gone.
    await vi.waitFor(() => {
      expect(() => insertAlert(db, { personId: 1, level: 'attention', reason: 'later', quote: '' })).not.toThrow();
    });
  });
});

describe('handoff.ringing', () => {
  const token = 'test-auth-token';
  const baseUrl = 'https://example.ngrok.app';
  let app: FastifyInstance;
  let db: Database;

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it('is published for the coordinator only when the relay ends with a handoff', async () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    app = buildApp({ config: loadConfig({ TWILIO_AUTH_TOKEN: token, PUBLIC_BASE_URL: baseUrl }), db });
    const runtime = startRuntime(db, { direction: 'inbound', personId: '1', purpose: 'inbound' });
    db.prepare('UPDATE calls SET twilio_sid = ? WHERE id = ?').run('CA-handoff', runtime.ctx.callId);
    const messages: BusMessage[] = [];
    busOf(db)?.subscribe((message) => messages.push(message));

    const params = {
      CallSid: 'CA-handoff',
      SessionStatus: 'ended',
      HandoffData: JSON.stringify({ reason: 'caller asked', summary: 'Margaret wants a person' }),
    };
    const path = '/twiml/after-relay';
    const signature = twilio.getExpectedTwilioSignature(token, baseUrl + path, params);
    const post = await app.inject({
      method: 'POST',
      url: path,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
      payload: new URLSearchParams(params).toString(),
    });
    expect(post.statusCode).toBe(200);

    const ringing = messages.find((message) => message.event === 'handoff.ringing');
    expect(ringing?.full).toEqual({
      callId: runtime.ctx.callId,
      reason: 'caller asked',
      reasonCode: null,
      summary: 'Margaret wants a person',
    });
    expect(payloadFor(ringing as BusMessage, { admin: false, viewKey: null })).toBeNull();
    expect(payloadFor(ringing as BusMessage, { admin: true, viewKey: null })).not.toBeNull();
  });
});
