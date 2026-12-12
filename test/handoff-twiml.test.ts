import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { seedIfEmpty } from '../src/db/seed.js';

const token = 'test-auth-token';
const baseUrl = 'https://example.ngrok.app';

describe('handoff TwiML', () => {
  let app: FastifyInstance;
  let db: Database;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    app = buildApp({
      config: loadConfig({
        TWILIO_AUTH_TOKEN: token,
        PUBLIC_BASE_URL: baseUrl,
        HANDOFF_DIAL_TIMEOUT_S: '25',
      }),
      db,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  function post(url: string, params: Record<string, string>, signed = true) {
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
    };
    if (signed) {
      headers['x-twilio-signature'] = twilio.getExpectedTwilioSignature(
        token,
        baseUrl + url,
        params,
      );
    }
    return app.inject({
      method: 'POST',
      url,
      headers,
      payload: new URLSearchParams(params).toString(),
    });
  }

  describe('POST /twiml/after-relay', () => {
    const handoff = JSON.stringify({ reason: 'chest pain & dizzy', summary: 'secret details' });

    it('dials the coordinator softphone when the session ended with handoff data', async () => {
      const response = await post('/twiml/after-relay', {
        CallSid: 'CA1',
        SessionStatus: 'ended',
        HandoffData: handoff,
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('<Dial timeout="25"');
      expect(response.body).toContain('<Client>coordinator</Client>');
      expect(response.body).toContain(
        'action="https://example.ngrok.app/twiml/after-dial?reason=chest%20pain%20%26%20dizzy"',
      );
      expect(response.body).not.toContain('secret details');
    });

    it('hangs up when the session ended without handoff data', async () => {
      const response = await post('/twiml/after-relay', {
        CallSid: 'CA1',
        SessionStatus: 'ended',
      });
      expect(response.body).toContain('<Hangup/>');
      expect(response.body).not.toContain('<Dial');
    });

    it('hangs up when the session failed', async () => {
      const response = await post('/twiml/after-relay', {
        CallSid: 'CA1',
        SessionStatus: 'failed',
        HandoffData: handoff,
      });
      expect(response.body).toContain('<Hangup/>');
    });

    it('still dials when the handoff data is malformed', async () => {
      const response = await post('/twiml/after-relay', {
        CallSid: 'CA1',
        SessionStatus: 'ended',
        HandoffData: '{not json',
      });
      expect(response.body).toContain('reason=unspecified');
    });

    it('rejects an unsigned request', async () => {
      const response = await post('/twiml/after-relay', { CallSid: 'CA1' }, false);
      expect(response.statusCode).toBe(403);
    });
  });

  describe('POST /twiml/after-dial', () => {
    const url = '/twiml/after-dial?reason=chest%20pain';

    function startCall(): { personId: number; callId: number } {
      const personId = createGuest(db, { now: new Date() }).id;
      const callId = createCall(db, {
        personId,
        direction: 'browser',
        twilioSid: 'CA-handoff',
        startedAt: new Date(),
      });
      return { personId, callId };
    }

    it('hangs up when the coordinator answered', async () => {
      startCall();
      const before = (db.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n;
      const response = await post(url, { CallSid: 'CA-handoff', DialCallStatus: 'completed' });
      expect(response.body).toContain('<Hangup/>');
      expect((db.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n).toBe(before);
    });

    it('raises an alert and returns to the agent when nobody answered', async () => {
      const { personId, callId } = startCall();
      const before = (db.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n;

      const response = await post(url, { CallSid: 'CA-handoff', DialCallStatus: 'no-answer' });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('<ConversationRelay');
      expect(response.body).toContain('<Parameter name="purpose" value="no_one_available"/>');
      expect(response.body).toContain('<Parameter name="handoffReason" value="chest pain"/>');
      expect(response.body).toContain(`<Parameter name="personId" value="${String(personId)}"/>`);
      expect(response.body).toContain('<Parameter name="direction" value="browser"/>');
      expect(response.body).toContain('nobody from the team could pick up');

      const alerts = db
        .prepare('SELECT person_id, call_id, level, reason FROM alerts ORDER BY id DESC')
        .all() as { person_id: number; call_id: number; level: string; reason: string }[];
      expect(alerts).toHaveLength(before + 1);
      expect(alerts[0]).toEqual({
        person_id: personId,
        call_id: callId,
        level: 'attention',
        reason: 'Handoff not answered: chest pain',
      });
    });

    it('still returns to the agent, without an alert, for an unknown call', async () => {
      const before = (db.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n;
      const response = await post(url, { CallSid: 'CA-unknown', DialCallStatus: 'busy' });

      expect(response.body).toContain('value="no_one_available"');
      expect(response.body).not.toContain('name="personId"');
      expect((db.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n).toBe(before);
    });

    it('validates a signature computed over the query string', async () => {
      startCall();
      const params = { CallSid: 'CA-handoff', DialCallStatus: 'busy' };
      const withoutQuery = twilio.getExpectedTwilioSignature(token, baseUrl + '/twiml/after-dial', params);
      const bad = await app.inject({
        method: 'POST',
        url,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': withoutQuery,
        },
        payload: new URLSearchParams(params).toString(),
      });
      expect(bad.statusCode).toBe(403);
      expect((await post(url, params)).statusCode).toBe(200);
    });

    it('rejects an unsigned request', async () => {
      const response = await post(url, { CallSid: 'CA-handoff' }, false);
      expect(response.statusCode).toBe(403);
    });
  });
});
