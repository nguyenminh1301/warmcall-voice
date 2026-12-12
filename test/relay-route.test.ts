import twilio from 'twilio';
import { afterEach, describe, expect, it, vi } from 'vitest';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import { describeFrame, registerRelayRoute } from '../src/relay/route.js';

const TOKEN = 'test-auth-token';
const config = loadConfig({
  TWILIO_AUTH_TOKEN: TOKEN,
  PUBLIC_BASE_URL: 'https://example.ngrok.app',
});
const SIGNED_URL = 'wss://example.ngrok.app/relay';

const sign = (url: string): string => twilio.getExpectedTwilioSignature(TOKEN, url, {});

function setup() {
  const db = openDatabase(':memory:');
  seedIfEmpty(db, { now: new Date() });
  const stream = vi.fn<ReplyRouter['stream']>(async function* () {
    await Promise.resolve();
    yield { type: 'meta', provider: 'google', model: 'm', hedged: false, continued: false };
    yield { type: 'text', text: 'Hi' };
    yield { type: 'text', text: ' there' };
  });
  const forgetCall = vi.fn<ReplyRouter['forgetCall']>();
  const router: ReplyRouter = { stream, forgetCall };
  const app = buildApp({ config, db, router });
  return { app, db, stream, forgetCall, router };
}

function nextMessages(ws: { on: (e: 'message', cb: (d: Buffer) => void) => void }, count: number) {
  return new Promise<unknown[]>((resolve) => {
    const received: unknown[] = [];
    ws.on('message', (data) => {
      received.push(JSON.parse(data.toString()));
      if (received.length === count) resolve(received);
    });
  });
}

const waitFor = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !check(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(check()).toBe(true);
};

let current: ReturnType<typeof buildApp> | undefined;
afterEach(async () => {
  await current?.close();
  current = undefined;
});

async function open(app: ReturnType<typeof buildApp>, signedUrl = SIGNED_URL) {
  current = app;
  await app.ready();
  return app.injectWS('/relay', { headers: { 'x-twilio-signature': sign(signedUrl) } });
}

const setupFrame = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ type: 'setup', callSid: 'CA1', ...extra });

const TURNS_OF_CALL =
  "FROM turns WHERE call_id IN (SELECT id FROM calls WHERE twilio_sid = 'CA1')";

const ALERTS_OF_CALL =
  "FROM alerts WHERE call_id IN (SELECT id FROM calls WHERE twilio_sid = 'CA1')";

const callCount = (db: Database): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM calls').get() as { n: number }).n;

const personId = (db: Database): number =>
  (db.prepare('SELECT id FROM people ORDER BY id LIMIT 1').get() as { id: number }).id;

const expected = [
  { type: 'text', token: 'Hi', last: false },
  { type: 'text', token: ' there', last: false },
  { type: 'text', token: '', last: true },
];

describe('/relay', () => {
  it.each([
    ['wss', 'wss://example.ngrok.app/relay'],
    ['https', 'https://example.ngrok.app/relay'],
  ])('streams a reply when the signature covers the %s URL', async (_name, url) => {
    const { app } = setup();
    const ws = await open(app, url);
    const frames = nextMessages(ws, 3);
    ws.send(setupFrame());
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    expect(await frames).toEqual(expected);
    ws.terminate();
  });

  it.each([
    ['missing', undefined],
    ['wrong', 'bm90LWEtc2lnbmF0dXJl'],
  ])('refuses the upgrade when the signature is %s', async (_name, signature) => {
    const { app, stream } = setup();
    current = app;
    await app.ready();
    const headers = signature ? { 'x-twilio-signature': signature } : {};
    await expect(app.injectWS('/relay', { headers })).rejects.toThrow();
    expect(stream).not.toHaveBeenCalled();
  });

  it('creates a call row for the person named in the setup parameters', async () => {
    const { app, db } = setup();
    const id = personId(db);
    const before = callCount(db);
    const ws = await open(app);
    ws.send(
      setupFrame({
        customParameters: { personId: String(id), direction: 'outbound', purpose: 'checkin' },
      }),
    );
    await waitFor(() => callCount(db) === before + 1);

    expect(
      db
        .prepare("SELECT twilio_sid, person_id, direction, ended_at FROM calls WHERE twilio_sid = 'CA1'")
        .get(),
    ).toEqual({
      twilio_sid: 'CA1',
      person_id: id,
      direction: 'outbound',
      ended_at: null,
    });
    ws.terminate();
  });

  it('writes user and assistant turns for a prompt', async () => {
    const { app, db } = setup();
    const ws = await open(app);
    const frames = nextMessages(ws, 3);
    ws.send(setupFrame({ customParameters: { direction: 'text' } }));
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    await frames;
    await waitFor(() => db.prepare(`SELECT 1 ${TURNS_OF_CALL}`).all().length === 2);

    expect(db.prepare(`SELECT idx, role, text, provider ${TURNS_OF_CALL} ORDER BY idx`).all()).toEqual([
      { idx: 0, role: 'user', text: 'hello', provider: null },
      { idx: 1, role: 'assistant', text: 'Hi there', provider: 'google' },
    ]);
    ws.terminate();
  });

  it.each([
    [{ direction: 'inbound' }, 'conversation'],
    [{ direction: 'text' }, 'dev'],
    [{ direction: 'outbound', channel: 'text' }, 'dev'],
  ])('routes setup %j as the %s task class', async (params, taskClass) => {
    const { app, stream } = setup();
    const ws = await open(app);
    const frames = nextMessages(ws, 3);
    ws.send(setupFrame({ customParameters: params }));
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    await frames;
    expect(stream.mock.calls[0]?.[0].taskClass).toBe(taskClass);
    ws.terminate();
  });

  it('writes an urgent alert for the person on a crisis phrase', async () => {
    const { db, stream, router } = setup();
    // A bare app so the wait before `end` can be skipped.
    const app = Fastify();
    void app.register(websocket);
    void app.register((instance) => {
      registerRelayRoute(instance, { config, db, router, endDelayMs: () => 0 });
    });
    const id = personId(db);
    const ws = await open(app);
    const frames = nextMessages(ws, 3);
    ws.send(setupFrame({ customParameters: { personId: String(id) } }));
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'I want to end my life', last: true }));
    const received = (await frames) as { type: string }[];

    expect(received[2]).toMatchObject({ type: 'end' });
    await waitFor(() => db.prepare(`SELECT 1 ${ALERTS_OF_CALL}`).all().length === 1);
    expect(
      db.prepare(`SELECT person_id, level, reason, quote ${ALERTS_OF_CALL}`).get(),
    ).toEqual({
      person_id: id,
      level: 'urgent',
      reason: 'Crisis phrase (self-harm)',
      quote: 'I want to end my life',
    });
    expect(stream).not.toHaveBeenCalled();
    ws.terminate();
  });

  it('applies the configured call limits to the runtime', async () => {
    const limitConfig = loadConfig({
      TWILIO_AUTH_TOKEN: TOKEN,
      PUBLIC_BASE_URL: 'https://example.ngrok.app',
      CALL_WRAP_UP_S: '0',
      CALL_MAX_S: '1',
    });
    const { db, router } = setup();
    const app = Fastify();
    void app.register(websocket);
    void app.register((instance) => {
      registerRelayRoute(instance, { config: limitConfig, db, router, endDelayMs: () => 0 });
    });
    const ws = await open(app);
    const frames = nextMessages(ws, 3);
    ws.send(setupFrame({ customParameters: { personId: String(personId(db)) } }));
    const received = (await frames) as { type: string }[];

    expect(received[2]).toMatchObject({ type: 'end' });
    ws.terminate();
  });

  it('ends the call and forgets the router state when the socket closes', async () => {
    const { app, db, forgetCall } = setup();
    const ws = await open(app);
    const before = callCount(db);
    ws.send(setupFrame());
    await waitFor(() => callCount(db) === before + 1);

    ws.terminate();

    await waitFor(() => forgetCall.mock.calls.length === 1);
    const row = db.prepare("SELECT id, ended_at, status FROM calls WHERE twilio_sid = 'CA1'").get() as {
      id: number;
      ended_at: string | null;
      status: string;
    };
    expect(row.ended_at).not.toBeNull();
    expect(row.status).toBe('completed');
    expect(forgetCall).toHaveBeenCalledWith(String(row.id));
  });

  it('ignores frames that arrive before setup', async () => {
    const { app, db, stream } = setup();
    const before = callCount(db);
    const ws = await open(app);
    ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(stream).not.toHaveBeenCalled();
    expect(callCount(db)).toBe(before);
    ws.terminate();
  });
});

describe('describeFrame', () => {
  it('summarizes prompts with their text and setups without phone numbers', () => {
    expect(
      describeFrame(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true, lang: 'en-US' })),
    ).toEqual({ type: 'prompt', voicePrompt: 'hello', last: true, lang: 'en-US' });
    const setup = describeFrame(
      JSON.stringify({ type: 'setup', callSid: 'CA1', from: '+15551234567', to: '+15557654321', direction: 'outbound-api' }),
    );
    expect(setup).toEqual({ type: 'setup', direction: 'outbound-api' });
    expect(JSON.stringify(setup)).not.toContain('555');
    expect(describeFrame('not json')).toEqual({ type: 'invalid-json', length: 8 });
  });
});
