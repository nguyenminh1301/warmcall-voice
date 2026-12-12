import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { GuestVoiceTokenResponse } from '../src/shared/api-types.js';

const token = 'test-auth-token';
const baseUrl = 'https://example.ngrok.app';
const env = {
  TWILIO_AUTH_TOKEN: token,
  PUBLIC_BASE_URL: baseUrl,
  TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
  TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
  TWILIO_API_KEY_SECRET: 'fake-api-key-secret',
  TWILIO_TWIML_APP_SID: `AP${'c'.repeat(32)}`,
};

describe('browser guest calls', () => {
  let app: FastifyInstance;
  let db: Database;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    app = buildApp({ config: loadConfig(env), db });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const guestToken = (payload?: object) =>
    app.inject({ method: 'POST', url: '/api/guest-voice-token', ...(payload ? { payload } : {}) });

  async function inbound(identity: string): Promise<string> {
    const path = '/twiml/inbound';
    const params = { From: `client:${identity}`, CallSid: 'CA-browser' };
    const signature = twilio.getExpectedTwilioSignature(token, baseUrl + path, params);
    const response = await app.inject({
      method: 'POST',
      url: path,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
      payload: new URLSearchParams(params).toString(),
    });
    expect(response.statusCode).toBe(200);
    return response.body;
  }

  it('returns a 32-hex view key and a guest identity derived from it', async () => {
    const body = (await guestToken()).json<GuestVoiceTokenResponse>();
    expect(body.viewKey).toMatch(/^[0-9a-f]{32}$/);
    expect(body.identity).toBe(`guest-${body.viewKey.slice(0, 16)}`);
    expect(body.token.split('.')).toHaveLength(3);
    const other = (await guestToken()).json<GuestVoiceTokenResponse>();
    expect(other.viewKey).not.toBe(body.viewKey);
  });

  it('passes the view key to the relay for a normal guest', async () => {
    const issued = (await guestToken()).json<GuestVoiceTokenResponse>();
    const twiml = await inbound(issued.identity);
    expect(twiml).toContain(`<Parameter name="viewKey" value="${issued.viewKey}"/>`);
    expect(twiml).toContain('<Parameter name="purpose" value="guest"/>');
    expect(twiml).not.toContain('name="demo"');
    const guest = db
      .prepare<[], { type: string }>('SELECT type FROM people ORDER BY id DESC LIMIT 1')
      .get();
    expect(guest?.type).toBe('guest');
  });

  it('talks as the demo resident with demo=1 and inbound purpose', async () => {
    const issued = (await guestToken({ as: 'demo-resident' })).json<GuestVoiceTokenResponse>();
    const twiml = await inbound(issued.identity);
    const margaret = db.prepare<[], { id: number }>("SELECT id FROM people WHERE full_name = 'Margaret Ellis'").get();
    expect(twiml).toContain(`<Parameter name="personId" value="${margaret?.id}"/>`);
    expect(twiml).toContain('<Parameter name="purpose" value="inbound"/>');
    expect(twiml).toContain('<Parameter name="demo" value="1"/>');
    expect(twiml).toContain('<Parameter name="direction" value="browser"/>');
    expect(twiml).toContain(`<Parameter name="viewKey" value="${issued.viewKey}"/>`);
    expect(twiml).toContain('Hi Margaret');
    // No guest record is created for a demo call.
    expect(db.prepare("SELECT COUNT(*) AS n FROM people WHERE type = 'guest'").get()).toEqual({ n: 0 });
  });

  it('still answers an unknown guest identity as a plain guest without a view key', async () => {
    const twiml = await inbound(`guest-${'0'.repeat(16)}`);
    expect(twiml).not.toContain('name="viewKey"');
    expect(twiml).toContain('<Parameter name="purpose" value="guest"/>');
  });

  it('rate limits tokens per client IP like before', async () => {
    const limited = buildApp({ config: loadConfig({ ...env, GUEST_BROWSER_TOKENS_PER_IP_HOUR: '1' }), db });
    expect(
      (await limited.inject({ method: 'POST', url: '/api/guest-voice-token' })).statusCode,
    ).toBe(200);
    expect(
      (await limited.inject({ method: 'POST', url: '/api/guest-voice-token' })).statusCode,
    ).toBe(429);
    await limited.close();
  });
});
