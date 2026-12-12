import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { insertToolEvent } from '../src/db/calls.js';
import { busOf } from '../src/events/bus.js';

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
      expect(response.body).toContain('<Dial timeout="25" ringTone="us"');
      expect(response.body).toContain(
        '<Client url="https://example.ngrok.app/twiml/whisper?callSid=CA1">coordinator</Client>',
      );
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
      expect(response.body).toContain('<Parameter name="greeting" value="I&apos;m sorry, nobody from the team could pick up');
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
        reason: 'Call back Guest: chest pain',
      });
      expect(
        db.prepare('SELECT kind, owner FROM alerts ORDER BY id DESC').get(),
      ).toEqual({ kind: 'callback', owner: null });
      expect(db.prepare('SELECT handoff_status FROM calls WHERE id = ?').get(callId)).toEqual({
        handoff_status: 'unanswered',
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

  describe('handoff states and the whisper', () => {
    const residentCall = (): number =>
      createCall(db, {
        personId: 1,
        direction: 'inbound',
        twilioSid: 'CA-warm',
        startedAt: new Date(),
      });
    const events = (): string[] => {
      const seen: string[] = [];
      busOf(db)?.subscribe((message) => seen.push(message.event));
      return seen;
    };
    const handoffRow = (callId: number) =>
      db
        .prepare(
          'SELECT handoff_status, handoff_reason_code, handoff_reason, handoff_summary FROM calls WHERE id = ?',
        )
        .get(callId);

    it('stores the ringing state, reason code and summary and publishes handoff.ringing', async () => {
      const callId = residentCall();
      const seen = events();
      await post('/twiml/after-relay', {
        CallSid: 'CA-warm',
        SessionStatus: 'ended',
        HandoffData: JSON.stringify({
          reason: 'chest pain',
          reasonCode: 'safety',
          summary: 'She felt dizzy this morning. She asked for a person.',
        }),
      });
      expect(handoffRow(callId)).toEqual({
        handoff_status: 'ringing',
        handoff_reason_code: 'safety',
        handoff_reason: 'chest pain',
        handoff_summary: 'She felt dizzy this morning. She asked for a person.',
      });
      expect(seen).toContain('handoff.ringing');
    });

    it('ignores a reason code it does not know', async () => {
      const callId = residentCall();
      await post('/twiml/after-relay', {
        CallSid: 'CA-warm',
        SessionStatus: 'ended',
        HandoffData: JSON.stringify({ reason: 'x', reasonCode: 'weather', summary: '' }),
      });
      expect(handoffRow(callId)).toMatchObject({ handoff_reason_code: null });
    });

    it('whispers name, unconfirmed identity, reason and one sentence, then marks the call connected', async () => {
      const callId = residentCall();
      await post('/twiml/after-relay', {
        CallSid: 'CA-warm',
        SessionStatus: 'ended',
        HandoffData: JSON.stringify({
          reason: 'wants a person',
          reasonCode: 'explicit_request',
          summary: 'She asked about a bill. Nothing else was said.',
        }),
      });
      const seen = events();
      const response = await post('/twiml/whisper?callSid=CA-warm', { CallSid: 'CA-child' });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('Margaret is on the line, identity not confirmed.');
      expect(response.body).toContain('Reason: wants a person.');
      expect(response.body).toContain('She asked about a bill.');
      expect(response.body).not.toContain('Nothing else was said');
      expect(response.body).toContain('voice="Google.en-US-Chirp3-HD-Leda"');
      expect(handoffRow(callId)).toMatchObject({ handoff_status: 'connected' });
      expect(seen).toEqual(['handoff.connected']);
    });

    it('says identity confirmed after a passed verification and urgent for safety', async () => {
      const callId = residentCall();
      insertToolEvent(db, { callId, name: 'verify_identity', input: {}, output: { verified: true } });
      await post('/twiml/after-relay', {
        CallSid: 'CA-warm',
        SessionStatus: 'ended',
        HandoffData: JSON.stringify({ reason: 'fell', reasonCode: 'safety', summary: '' }),
      });
      const response = await post('/twiml/whisper?callSid=CA-warm', { CallSid: 'CA-child' });
      expect(response.body).toContain('Urgent.');
      expect(response.body).toContain('identity confirmed.');
    });

    it('names a guest as a guest', async () => {
      const personId = createGuest(db, { now: new Date() }).id;
      createCall(db, { personId, direction: 'browser', twilioSid: 'CA-g', startedAt: new Date() });
      await post('/twiml/after-relay', {
        CallSid: 'CA-g',
        SessionStatus: 'ended',
        HandoffData: JSON.stringify({ reason: 'asks for a person', summary: '' }),
      });
      const response = await post('/twiml/whisper?callSid=CA-g', { CallSid: 'CA-child' });
      expect(response.body).toContain('A guest is on the line.');
    });

    it('still bridges when the call is unknown, and rejects an unsigned request', async () => {
      const response = await post('/twiml/whisper?callSid=CA-nope', { CallSid: 'CA-child' });
      expect(response.body).toContain('Connecting you now.');
      expect((await post('/twiml/whisper?callSid=CA-nope', {}, false)).statusCode).toBe(403);
    });

    it('marks the call connected once when the dial completed, and unanswered with an event otherwise', async () => {
      const callId = residentCall();
      const seen = events();
      await post('/twiml/after-dial?reason=x', { CallSid: 'CA-warm', DialCallStatus: 'completed' });
      expect(handoffRow(callId)).toMatchObject({ handoff_status: 'connected' });
      await post('/twiml/after-dial?reason=x', { CallSid: 'CA-warm', DialCallStatus: 'completed' });
      expect(seen).toEqual(['handoff.connected']);

      await post('/twiml/after-dial?reason=needs%20a%20visit', {
        CallSid: 'CA-warm',
        DialCallStatus: 'no-answer',
      });
      expect(handoffRow(callId)).toMatchObject({ handoff_status: 'unanswered' });
      expect(seen).toContain('handoff.unanswered');
      expect(seen).toContain('alert.created');
      expect(
        db.prepare('SELECT reason, kind, owner FROM alerts ORDER BY id DESC').get(),
      ).toEqual({ reason: 'Call back Margaret: needs a visit', kind: 'callback', owner: null });
    });
  });
});
