import { describeFrame } from '../src/relay/route.js';
import twilio from 'twilio';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ReplyStreamer } from '../src/relay/session.js';

const TOKEN = 'test-auth-token';
const config = loadConfig({
  TWILIO_AUTH_TOKEN: TOKEN,
  PUBLIC_BASE_URL: 'https://example.ngrok.app',
});

const sign = (url: string): string => twilio.getExpectedTwilioSignature(TOKEN, url, {});

function setup() {
  const streamer = vi.fn<ReplyStreamer>(async function* () {
    await Promise.resolve();
    yield 'Hi';
    yield ' there';
  });
  const app = buildApp({ config, replyStreamer: streamer });
  return { app, streamer };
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

let current: ReturnType<typeof buildApp> | undefined;
afterEach(async () => {
  await current?.close();
  current = undefined;
});

async function converse(signedUrl: string): Promise<unknown[]> {
  const { app } = setup();
  current = app;
  await app.ready();
  const ws = await app.injectWS('/relay', {
    headers: { 'x-twilio-signature': sign(signedUrl) },
  });
  const frames = nextMessages(ws, 3);
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CA1' }));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }));
  const result = await frames;
  ws.terminate();
  return result;
}

const expected = [
  { type: 'text', token: 'Hi', last: false },
  { type: 'text', token: ' there', last: false },
  { type: 'text', token: '', last: true },
];

describe('/relay', () => {
  it('streams a reply when the signature covers the wss URL', async () => {
    expect(await converse('wss://example.ngrok.app/relay')).toEqual(expected);
  });

  it('also accepts a signature over the https URL', async () => {
    expect(await converse('https://example.ngrok.app/relay')).toEqual(expected);
  });

  it.each([
    ['missing', undefined],
    ['wrong', 'bm90LWEtc2lnbmF0dXJl'],
  ])('refuses the upgrade when the signature is %s', async (_name, signature) => {
    const { app, streamer } = setup();
    current = app;
    await app.ready();
    const headers = signature ? { 'x-twilio-signature': signature } : {};
    await expect(app.injectWS('/relay', { headers })).rejects.toThrow();
    expect(streamer).not.toHaveBeenCalled();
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
