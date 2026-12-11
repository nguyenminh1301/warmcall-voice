import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const token = 'test-auth-token';
const baseUrl = 'https://example.ngrok.app';
const path = '/twiml/inbound';
const params = { From: '+15551234567', CallSid: 'CA123' };
const body = 'From=%2B15551234567&CallSid=CA123';

describe('POST /twiml/inbound', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  function start(env: Record<string, string> = {}): void {
    app = buildApp({
      config: loadConfig({
        TWILIO_AUTH_TOKEN: token,
        PUBLIC_BASE_URL: baseUrl,
        ...env,
      }),
    });
  }

  function post(signature?: string) {
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
    };
    if (signature) {
      headers['x-twilio-signature'] = signature;
    }
    return app.inject({ method: 'POST', url: path, headers, payload: body });
  }

  const validSignature = twilio.getExpectedTwilioSignature(token, baseUrl + path, params);

  it('returns ConversationRelay TwiML for a valid signature over plain HTTP', async () => {
    start();
    const response = await post(validSignature);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/xml');
    expect(response.body).toContain('<ConversationRelay url="wss://example.ngrok.app/relay"');
    expect(response.body).toContain('ttsProvider="ElevenLabs"');
    expect(response.body).toContain('<Parameter name="direction" value="inbound"/>');
    expect(response.body).not.toContain('voice=');
  });

  it('adds the voice attribute when RELAY_VOICE is set, escaped', async () => {
    start({ RELAY_VOICE: 'a&b"c' });
    const response = await post(validSignature);

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('voice="a&amp;b&quot;c"');
  });

  it('rejects a missing signature', async () => {
    start();
    const response = await post();

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'invalid signature' });
  });

  it('rejects a bad signature', async () => {
    start();
    expect((await post('bogus')).statusCode).toBe(403);
  });

  it('rejects when TWILIO_AUTH_TOKEN is not configured', async () => {
    app = buildApp({ config: loadConfig({ PUBLIC_BASE_URL: baseUrl }) });
    expect((await post(validSignature)).statusCode).toBe(403);
  });
});
