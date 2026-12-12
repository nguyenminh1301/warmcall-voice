import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { findPersonByPhone } from '../src/db/people.js';
import { seedIfEmpty } from '../src/db/seed.js';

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
    expect(response.body).toContain('ttsProvider="Google"');
    expect(response.body).toContain('voice="en-US-Chirp3-HD-Leda"');
    expect(response.body).toContain('<Parameter name="direction" value="inbound"/>');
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

  describe('voice override', () => {
    function postWithVoice(voice: string) {
      const form = new URLSearchParams({ ...params, voice });
      const signature = twilio.getExpectedTwilioSignature(token, baseUrl + path, {
        ...params,
        voice,
      });
      return app.inject({
        method: 'POST',
        url: path,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': signature,
        },
        payload: form.toString(),
      });
    }

    it('uses the requested provider and voice from the allowlist', async () => {
      start();
      const response = await postWithVoice('Amazon:Joanna-Neural');
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('ttsProvider="Amazon"');
      expect(response.body).toContain('voice="Joanna-Neural"');
    });

    it('omits the voice attribute for the ElevenLabs default, even with RELAY_VOICE set', async () => {
      start({ RELAY_VOICE: 'configured-voice' });
      const response = await postWithVoice('ElevenLabs:default');
      expect(response.body).toContain('ttsProvider="ElevenLabs"');
      expect(response.body).not.toContain('voice=');
    });

    it('ignores a voice that is not in the allowlist', async () => {
      start({ RELAY_VOICE: 'configured-voice' });
      const response = await postWithVoice('Evil" injected="1');
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('voice="configured-voice"');
      expect(response.body).not.toContain('injected');
    });
  });

  describe('callers', () => {
    let db: Database;

    function startWithDb(env: Record<string, string> = {}, demoPhone?: string): void {
      db = openDatabase(':memory:');
      seedIfEmpty(db, { now: new Date(), ...(demoPhone ? { demoResidentPhone: demoPhone } : {}) });
      app = buildApp({
        config: loadConfig({ TWILIO_AUTH_TOKEN: token, PUBLIC_BASE_URL: baseUrl, ...env }),
        db,
      });
    }

    function signedPost(url: string, form: Record<string, string>) {
      return app.inject({
        method: 'POST',
        url,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': twilio.getExpectedTwilioSignature(token, baseUrl + url, form),
        },
        payload: new URLSearchParams(form).toString(),
      });
    }

    const countPeople = (): number =>
      (db.prepare('SELECT COUNT(*) AS n FROM people').get() as { n: number }).n;

    it('greets a resident by name with the inbound purpose and person id', async () => {
      startWithDb({}, '+14155550100');
      const margaret = findPersonByPhone(db, '+14155550100');
      const response = await signedPost(path, { From: '+14155550100', CallSid: 'CA1' });

      expect(response.body).toContain(
        "welcomeGreeting=\"Hi Margaret, it&apos;s Wren from Sunrise Care. How are you doing today?\"",
      );
      expect(response.body).toContain('<Parameter name="direction" value="inbound"/>');
      expect(response.body).toContain('<Parameter name="purpose" value="inbound"/>');
      expect(response.body).toContain(`<Parameter name="personId" value="${String(margaret?.id)}"/>`);
      expect(response.body).toContain(
        '<Parameter name="greeting" value="Hi Margaret, it&apos;s Wren from Sunrise Care. How are you doing today?"/>',
      );
      expect(response.body).toContain('hints="');
    });

    it('creates exactly one guest for an unknown number and recognises it next time', async () => {
      startWithDb();
      const before = countPeople();

      const first = await signedPost(path, { From: '+14155550123', CallSid: 'CA1' });
      expect(countPeople()).toBe(before + 1);
      expect(first.body).toContain('What&apos;s your first name?');
      expect(first.body).toContain('<Parameter name="purpose" value="guest"/>');
      const guest = findPersonByPhone(db, '+14155550123');
      expect(guest?.type).toBe('guest');
      expect(first.body).toContain(`<Parameter name="personId" value="${String(guest?.id)}"/>`);

      db.prepare("UPDATE people SET preferred_name = 'Sam' WHERE id = ?").run(guest?.id);
      const second = await signedPost(path, { From: '+14155550123', CallSid: 'CA2' });
      expect(countPeople()).toBe(before + 1);
      expect(second.body).toContain('Hi Sam, it&apos;s Wren from Sunrise Care again.');
      expect(second.body).toContain('<Parameter name="purpose" value="guest"/>');
    });

    it('treats a browser guest as a browser call with a fresh guest record', async () => {
      startWithDb();
      const before = countPeople();
      const response = await signedPost(path, { From: 'client:guest-abc123', CallSid: 'CA1' });

      expect(countPeople()).toBe(before + 1);
      expect(response.body).toContain('<Parameter name="direction" value="browser"/>');
      expect(response.body).toContain('<Parameter name="purpose" value="guest"/>');
      const guest = db
        .prepare("SELECT phone_e164 FROM people WHERE type = 'guest'")
        .get() as { phone_e164: string | null };
      expect(guest.phone_e164).toBeNull();
    });

    it('stops browser guests at the daily cap but not callers on the phone', async () => {
      startWithDb({ GUEST_BROWSER_CALLS_DAILY_CAP: '2' });
      createCall(db, { direction: 'browser', startedAt: new Date() });
      createCall(db, { direction: 'browser', startedAt: new Date() });
      // A call from a previous day does not count.
      createCall(db, { direction: 'browser', startedAt: new Date('2020-01-01T00:00:00Z') });

      const capped = await signedPost(path, { From: 'client:guest-abc123', CallSid: 'CA1' });
      expect(capped.body).toContain('<Say>');
      expect(capped.body).toContain('<Hangup/>');
      expect(capped.body).not.toContain('ConversationRelay');

      const phone = await signedPost(path, { From: '+14155550123', CallSid: 'CA2' });
      expect(phone.body).toContain('ConversationRelay');
    });

    it('counts only browser calls towards the cap', async () => {
      startWithDb({ GUEST_BROWSER_CALLS_DAILY_CAP: '1' });
      createCall(db, { direction: 'inbound', startedAt: new Date() });
      const response = await signedPost(path, { From: 'client:guest-abc123', CallSid: 'CA1' });
      expect(response.body).toContain('ConversationRelay');
    });

    it('never connects the coordinator identity to the agent', async () => {
      startWithDb();
      const response = await signedPost(path, { From: 'client:coordinator', CallSid: 'CA1' });
      expect(response.body).toContain('<Say>');
      expect(response.body).toContain('<Hangup/>');
      expect(response.body).not.toContain('ConversationRelay');
    });

    it('keeps the admin call page working with the voice override', async () => {
      startWithDb();
      const before = countPeople();
      const response = await signedPost(path, {
        From: 'client:spike-1a2b3c4d',
        CallSid: 'CA1',
        voice: 'Amazon:Joanna-Neural',
      });
      expect(response.body).toContain('ttsProvider="Amazon"');
      expect(response.body).toContain('<Parameter name="direction" value="browser"/>');
      expect(countPeople()).toBe(before);
    });
  });

  describe('POST /twiml/outbound', () => {
    let db: Database;

    function startWithDb(): void {
      db = openDatabase(':memory:');
      seedIfEmpty(db, { now: new Date() });
      app = buildApp({
        config: loadConfig({ TWILIO_AUTH_TOKEN: token, PUBLIC_BASE_URL: baseUrl }),
        db,
      });
    }

    function outbound(url: string, signedUrl = url, extra: Record<string, string> = {}) {
      const form = { CallSid: 'CA9', To: '+14155550100', ...extra };
      return app.inject({
        method: 'POST',
        url,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': twilio.getExpectedTwilioSignature(token, baseUrl + signedUrl, form),
        },
        payload: new URLSearchParams(form).toString(),
      });
    }

    function schedule(personId: number): number {
      return Number(
        db
          .prepare(
            `INSERT INTO scheduled_calls (person_id, due_at, reason, source, created_at)
             VALUES (?, ?, 'test', 'default', ?)`,
          )
          .run(personId, new Date().toISOString(), new Date().toISOString()).lastInsertRowid,
      );
    }

    it('starts a check-in for a resident, validating a signature that covers the query', async () => {
      startWithDb();
      const margaret = db
        .prepare("SELECT id FROM people WHERE full_name = 'Margaret Ellis'")
        .get() as { id: number };
      const id = schedule(margaret.id);
      const response = await outbound(`/twiml/outbound?scheduledCallId=${String(id)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('calling for your check-in. Is now a good time?');
      expect(response.body).toContain('<Parameter name="direction" value="outbound"/>');
      expect(response.body).toContain('<Parameter name="purpose" value="checkin"/>');
      expect(response.body).toContain(`<Parameter name="scheduledCallId" value="${String(id)}"/>`);
      expect(response.body).toContain(`<Parameter name="personId" value="${String(margaret.id)}"/>`);
    });

    it('rejects a signature computed without the query string', async () => {
      startWithDb();
      const response = await outbound('/twiml/outbound?scheduledCallId=1', '/twiml/outbound');
      expect(response.statusCode).toBe(403);
    });

    it('calls a guest back by name, or without one when unknown', async () => {
      startWithDb();
      const insertGuest = db.prepare(
        `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone, default_call_time, created_at)
         VALUES ('guest', ?, ?, ?, 'America/New_York', '10:00', ?)`,
      );
      const now = new Date().toISOString();
      const named = Number(insertGuest.run('Sam', 'Sam', '+14155550123', now).lastInsertRowid);
      const anonymous = Number(insertGuest.run('Guest', 'Guest', '+14155550124', now).lastInsertRowid);

      const withName = await outbound(`/twiml/outbound?scheduledCallId=${String(schedule(named))}`);
      expect(withName.body).toContain('Hi Sam, it&apos;s Wren from Sunrise Care calling you back');
      expect(withName.body).toContain('<Parameter name="purpose" value="guest"/>');

      const noName = await outbound(`/twiml/outbound?scheduledCallId=${String(schedule(anonymous))}`);
      expect(noName.body).toContain('welcomeGreeting="Hi, it&apos;s Wren');
    });

    it('leaves a short fixed message on an answering machine and marks the call voicemail', async () => {
      startWithDb();
      const margaret = db
        .prepare("SELECT id FROM people WHERE full_name = 'Margaret Ellis'")
        .get() as { id: number };
      for (const answeredBy of ['machine_end_beep', 'machine_end_silence', 'machine_end_other', 'fax']) {
        const id = schedule(margaret.id);
        const response = await outbound(`/twiml/outbound?scheduledCallId=${String(id)}`, undefined, {
          AnsweredBy: answeredBy,
        });
        expect(response.statusCode).toBe(200);
        expect(response.body).toContain(
          '<Say>Hi Margaret, it&apos;s Wren from Sunrise Care with your check-in. I&apos;ll try again later. Take care.</Say><Hangup/>',
        );
        expect(response.body).not.toContain('ConversationRelay');
        expect(
          db.prepare('SELECT last_status FROM scheduled_calls WHERE id = ?').get(id),
        ).toEqual({ last_status: 'voicemail' });
      }
    });

    it('keeps health words out of a guest voicemail message', async () => {
      startWithDb();
      const guest = Number(
        db
          .prepare(
            `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone, default_call_time, created_at)
             VALUES ('guest', 'Sam', 'Sam', '+14155550123', 'America/New_York', '10:00', ?)`,
          )
          .run(new Date().toISOString()).lastInsertRowid,
      );
      const response = await outbound(`/twiml/outbound?scheduledCallId=${String(schedule(guest))}`, undefined, {
        AnsweredBy: 'machine_end_beep',
      });
      expect(response.body).toContain('<Say>Hi Sam, it&apos;s Wren from Sunrise Care, returning your call.');
      expect(response.body).not.toMatch(/check-in|health|medic/i);
      expect(response.body).toContain('<Hangup/>');
    });

    it.each(['human', 'unknown', 'machine_start'])('talks to the caller when AnsweredBy is %s', async (answeredBy) => {
      startWithDb();
      const margaret = db
        .prepare("SELECT id FROM people WHERE full_name = 'Margaret Ellis'")
        .get() as { id: number };
      const id = schedule(margaret.id);
      const response = await outbound(`/twiml/outbound?scheduledCallId=${String(id)}`, undefined, {
        AnsweredBy: answeredBy,
      });
      expect(response.body).toContain('ConversationRelay');
      expect(db.prepare('SELECT last_status FROM scheduled_calls WHERE id = ?').get(id)).toEqual({
        last_status: null,
      });
    });

    it('hangs up for an unknown scheduled call', async () => {
      startWithDb();
      for (const url of ['/twiml/outbound?scheduledCallId=999', '/twiml/outbound', '/twiml/outbound?scheduledCallId=abc']) {
        const response = await outbound(url);
        expect(response.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
      }
    });

    it('rejects an unsigned request', async () => {
      startWithDb();
      const response = await app.inject({ method: 'POST', url: '/twiml/outbound?scheduledCallId=1' });
      expect(response.statusCode).toBe(403);
    });
  });
});
