import formbody from '@fastify/formbody';
import Fastify, { type FastifyInstance } from 'fastify';
import twilio from 'twilio';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { insertScheduledCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { getScheduledCall, markPlaced } from '../src/db/schedule.js';
import { registerCallStatusRoute } from '../src/routes/call-status.js';

const token = 'test-auth-token';
const baseUrl = 'https://example.ngrok.app';
const now = new Date('2026-06-10T16:00:00.000Z');

describe('POST /twilio/status', () => {
  let app: FastifyInstance;
  let db: Database;
  let scheduledId: number;
  let personId: number;

  async function start(): Promise<void> {
    db = openDatabase(':memory:');
    personId = Number(
      db
        .prepare(
          `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone,
             default_call_time, created_at) VALUES ('resident', 'M H', 'M', '+14155550100', 'America/New_York', '09:00', ?)`,
        )
        .run(now.toISOString()).lastInsertRowid,
    );
    scheduledId = insertScheduledCall(db, { personId, dueAt: now, reason: 'x', source: 'default' });
    markPlaced(db, scheduledId, 'CA1');
    app = Fastify();
    await app.register(formbody);
    registerCallStatusRoute(app, {
      config: loadConfig({ TWILIO_AUTH_TOKEN: token, PUBLIC_BASE_URL: baseUrl }),
      db,
      clock: () => now,
    });
    await app.ready();
  }

  afterEach(async () => {
    await app.close();
  });

  function post(params: Record<string, string>, id: number | string = scheduledId, sign = true) {
    const path = `/twilio/status?scheduledCallId=${id}`;
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
    };
    if (sign) {
      headers['x-twilio-signature'] = twilio.getExpectedTwilioSignature(token, baseUrl + path, params);
    }
    return app.inject({
      method: 'POST',
      url: path,
      headers,
      payload: new URLSearchParams(params).toString(),
    });
  }

  it('rejects an unsigned request', async () => {
    await start();
    const response = await post({ CallSid: 'CA1', CallStatus: 'completed' }, scheduledId, false);
    expect(response.statusCode).toBe(403);
    expect(getScheduledCall(db, scheduledId)?.status).toBe('placed');
  });

  it('marks the call done on completion and records the call duration', async () => {
    await start();
    db.prepare(
      "INSERT INTO calls (twilio_sid, person_id, direction, status, started_at) VALUES ('CA1', ?, 'outbound', 'in_progress', ?)",
    ).run(personId, now.toISOString());
    const response = await post({ CallSid: 'CA1', CallStatus: 'completed', CallDuration: '95' });
    expect(response.statusCode).toBe(204);
    expect(getScheduledCall(db, scheduledId)?.status).toBe('done');
    expect(db.prepare('SELECT status, duration_s FROM calls').get()).toEqual({
      status: 'completed',
      duration_s: 95,
    });
  });

  it('records progress statuses without changing the state', async () => {
    await start();
    await post({ CallSid: 'CA1', CallStatus: 'ringing' });
    expect(getScheduledCall(db, scheduledId)).toMatchObject({ status: 'placed', lastStatus: 'ringing' });
  });

  it('retries no-answer calls, then raises one unreachable alert', async () => {
    await start();
    // Attempt 1 and 2 are retried (OUTBOUND_MAX_RETRIES defaults to 2).
    await post({ CallSid: 'CA1', CallStatus: 'no-answer' });
    let call = getScheduledCall(db, scheduledId);
    expect(call).toMatchObject({ status: 'pending', dueAt: '2026-06-10T16:10:00.000Z' });

    markPlaced(db, scheduledId, 'CA2');
    await post({ CallSid: 'CA2', CallStatus: 'busy' });
    expect(getScheduledCall(db, scheduledId)?.status).toBe('pending');

    markPlaced(db, scheduledId, 'CA3');
    await post({ CallSid: 'CA3', CallStatus: 'no-answer' });
    // A repeated callback must not raise a second alert.
    await post({ CallSid: 'CA3', CallStatus: 'no-answer' });
    call = getScheduledCall(db, scheduledId);
    expect(call?.status).toBe('failed');
    const alerts = db.prepare('SELECT level, reason, person_id FROM alerts').all();
    expect(alerts).toEqual([
      { level: 'attention', reason: 'Unreachable after 3 attempts', person_id: personId },
    ]);
  });

  it('retries a call that only reached an answering machine, like no-answer', async () => {
    await start();
    db.prepare("UPDATE scheduled_calls SET last_status = 'voicemail' WHERE id = ?").run(scheduledId);

    // A progress callback must not hide the voicemail outcome.
    await post({ CallSid: 'CA1', CallStatus: 'in-progress' });
    expect(getScheduledCall(db, scheduledId)?.lastStatus).toBe('voicemail');

    await post({ CallSid: 'CA1', CallStatus: 'completed', CallDuration: '20' });
    expect(getScheduledCall(db, scheduledId)).toMatchObject({
      status: 'pending',
      lastStatus: 'voicemail',
      dueAt: '2026-06-10T16:10:00.000Z',
    });
  });

  it('raises one unreachable alert when every attempt reached voicemail', async () => {
    await start();
    for (const sid of ['CA1', 'CA2', 'CA3']) {
      if (sid !== 'CA1') markPlaced(db, scheduledId, sid);
      db.prepare("UPDATE scheduled_calls SET last_status = 'voicemail' WHERE id = ?").run(scheduledId);
      await post({ CallSid: sid, CallStatus: 'completed' });
    }
    expect(getScheduledCall(db, scheduledId)).toMatchObject({ status: 'failed', lastStatus: 'voicemail' });
    expect(db.prepare('SELECT reason FROM alerts').all()).toEqual([{ reason: 'Unreachable after 3 attempts' }]);
  });

  it('ignores a callback from an earlier attempt', async () => {
    await start();
    const response = await post({ CallSid: 'CAold', CallStatus: 'failed' });
    expect(response.statusCode).toBe(204);
    expect(getScheduledCall(db, scheduledId)?.status).toBe('placed');
  });

  it('answers 204 for an unknown scheduled call', async () => {
    await start();
    const response = await post({ CallSid: 'CA9', CallStatus: 'completed' }, 999);
    expect(response.statusCode).toBe(204);
    expect(getScheduledCall(db, scheduledId)?.status).toBe('placed');
  });
});
