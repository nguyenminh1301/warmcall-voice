import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const adminToken = 'admin-secret-value';
const fullEnv = {
  ADMIN_TOKEN: adminToken,
  TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
  TWILIO_API_KEY_SECRET: 'fake-api-key-secret',
  TWILIO_TWIML_APP_SID: `AP${'c'.repeat(32)}`,
};

describe('POST /api/voice-token', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  function start(env: Record<string, string>): void {
    app = buildApp({ config: loadConfig(env) });
  }

  function post(authorization?: string) {
    return app.inject({
      method: 'POST',
      url: '/api/voice-token',
      headers: authorization ? { authorization } : {},
    });
  }

  it('rejects a missing authorization header', async () => {
    start(fullEnv);
    const response = await post();
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthorized' });
  });

  it('rejects a wrong token', async () => {
    start(fullEnv);
    expect((await post('Bearer wrong-token-value-')).statusCode).toBe(401);
    expect((await post('Bearer short')).statusCode).toBe(401);
  });

  it('rejects every request when ADMIN_TOKEN is not set', async () => {
    start({ ...fullEnv, ADMIN_TOKEN: '' });
    expect((await post(`Bearer ${adminToken}`)).statusCode).toBe(401);
    expect((await post('Bearer ')).statusCode).toBe(401);
  });

  it('returns 503 without naming secrets when the TwiML app is missing', async () => {
    start({ ...fullEnv, TWILIO_TWIML_APP_SID: '' });
    const response = await post(`Bearer ${adminToken}`);
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'voice calling is not configured' });
    for (const value of Object.values(fullEnv)) {
      expect(response.body).not.toContain(value);
    }
  });

  it('issues a voice access token with the outgoing application grant', async () => {
    start(fullEnv);
    const response = await post(`Bearer ${adminToken}`);
    expect(response.statusCode).toBe(200);

    const { token, identity } = response.json<{ token: string; identity: string }>();
    expect(identity).toMatch(/^spike-[0-9a-f]{8}$/);

    const payloadPart = token.split('.')[1] ?? '';
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as {
      iat: number;
      exp: number;
      grants: {
        identity: string;
        voice: { outgoing: { application_sid: string }; incoming?: { allow: boolean } };
      };
    };
    expect(payload.grants.voice.outgoing.application_sid).toBe(fullEnv.TWILIO_TWIML_APP_SID);
    expect(payload.grants.identity.startsWith('spike-')).toBe(true);
    expect(payload.grants.identity).toBe(identity);
    expect(payload.exp - payload.iat).toBe(600);
  });

  describe('coordinator role', () => {
    function claims(token: string) {
      const payloadPart = token.split('.')[1] ?? '';
      return JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as {
        grants: { identity: string; voice: { incoming?: { allow: boolean } } };
      };
    }

    it('issues the coordinator identity with incoming calls allowed to an admin', async () => {
      start(fullEnv);
      const response = await app.inject({
        method: 'POST',
        url: '/api/voice-token',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { role: 'coordinator' },
      });
      expect(response.statusCode).toBe(200);
      const body = response.json<{ token: string; identity: string; incomingAllow: boolean }>();
      expect(body.identity).toBe('coordinator');
      expect(body.incomingAllow).toBe(true);
      expect(claims(body.token).grants.identity).toBe('coordinator');
      expect(claims(body.token).grants.voice.incoming?.allow).toBe(true);
    });

    it('does not issue the coordinator identity without the admin token', async () => {
      start(fullEnv);
      const response = await app.inject({
        method: 'POST',
        url: '/api/voice-token',
        payload: { role: 'coordinator' },
      });
      expect(response.statusCode).toBe(401);
    });
  });
});

describe('POST /api/guest-voice-token', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  function start(env: Record<string, string>): void {
    app = buildApp({ config: loadConfig(env) });
  }

  const post = (payload?: unknown) =>
    app.inject({ method: 'POST', url: '/api/guest-voice-token', payload: payload as object });

  it('issues a guest identity that cannot receive calls, without any credentials', async () => {
    start(fullEnv);
    const response = await post();
    expect(response.statusCode).toBe(200);

    const { token, identity } = response.json<{ token: string; identity: string }>();
    expect(identity).toMatch(/^guest-[0-9a-f]{16}$/);
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      iat: number;
      exp: number;
      grants: {
        identity: string;
        voice: { outgoing: { application_sid: string }; incoming?: { allow: boolean } };
      };
    };
    expect(payload.grants.identity).toBe(identity);
    expect(payload.grants.voice.incoming?.allow ?? false).toBe(false);
    expect(payload.grants.voice.outgoing.application_sid).toBe(fullEnv.TWILIO_TWIML_APP_SID);
    expect(payload.exp - payload.iat).toBe(600);
  });

  it('limits per caller address behind one proxy hop, not per proxy', async () => {
    start({ ...fullEnv, GUEST_BROWSER_TOKENS_PER_IP_HOUR: '1' });
    const from = (client: string) =>
      app.inject({
        method: 'POST',
        url: '/api/guest-voice-token',
        remoteAddress: '10.0.0.1',
        headers: { 'x-forwarded-for': `203.0.113.9, ${client}` },
      });
    expect((await from('198.51.100.1')).statusCode).toBe(200);
    expect((await from('198.51.100.1')).statusCode).toBe(429);
    // A different caller behind the same proxy has its own quota, and a forged
    // left-most address does not change which caller is counted.
    expect((await from('198.51.100.2')).statusCode).toBe(200);
  });

  it('never issues the coordinator identity, whatever the request asks for', async () => {
    start(fullEnv);
    const response = await post({ role: 'coordinator', identity: 'coordinator' });
    const { identity } = response.json<{ identity: string }>();
    expect(identity).not.toBe('coordinator');
    expect(identity.startsWith('guest-')).toBe(true);
  });

  it('limits tokens per client address and sets Retry-After', async () => {
    start({ ...fullEnv, GUEST_BROWSER_TOKENS_PER_IP_HOUR: '2' });
    expect((await post()).statusCode).toBe(200);
    expect((await post()).statusCode).toBe(200);
    const limited = await post();
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.json()).toEqual({ error: 'too many requests' });
  });

  it('returns 503 when voice calling is not configured', async () => {
    start({ ...fullEnv, TWILIO_TWIML_APP_SID: '' });
    expect((await post()).statusCode).toBe(503);
  });
});
