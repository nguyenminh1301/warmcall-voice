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
});
