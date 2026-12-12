import { describe, expect, it, vi } from 'vitest';
import { fixedGuard } from './spend-fakes.js';
import { quietHoursDeferral, runSchedulerTick, startScheduler } from '../src/calls/scheduler.js';
import type { Dialer, PlaceCallInput } from '../src/calls/dialer.js';
import { loadConfig } from '../src/config.js';
import { insertScheduledCall } from '../src/db/calls.js';
import { openDatabase } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { getScheduledCall } from '../src/db/schedule.js';

const log = { info: vi.fn(), warn: vi.fn() };
const enabled = { OUTBOUND_CALLS_ENABLED: 'true' };

function fakeDialer(): Dialer & { calls: PlaceCallInput[] } {
  const calls: PlaceCallInput[] = [];
  return {
    calls,
    placeCall(input) {
      calls.push(input);
      return Promise.resolve({ sid: `CA${calls.length}` });
    },
  };
}

function addResident(
  db: ReturnType<typeof openDatabase>,
  phone: string | null,
  timezone = 'America/New_York',
): number {
  return Number(
    db
      .prepare(
        `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone,
           default_call_time, created_at) VALUES ('resident', 'Margaret Hale', 'Margaret', ?, ?, '09:00', ?)`,
      )
      .run(phone, timezone, '2026-01-01T00:00:00.000Z').lastInsertRowid,
  );
}

const noon = new Date('2026-06-10T16:00:00.000Z'); // 12:00 in New York

function setup(env: Record<string, string> = enabled) {
  const db = openDatabase(':memory:');
  return { db, dialer: fakeDialer(), guard: fixedGuard(), config: loadConfig(env) };
}

describe('runSchedulerTick', () => {
  it('leaves due calls pending while the spend guard has outbound paused', async () => {
    const { db, dialer, config } = setup();
    const personId = addResident(db, '+14155550100');
    const id = insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    await runSchedulerTick({ db, dialer, guard: fixedGuard(false), config, now: noon, log });
    expect(dialer.calls).toEqual([]);
    expect(getScheduledCall(db, id)?.status).toBe('pending');
  });

  it('does nothing when outbound calls are disabled', async () => {
    const { db, dialer, guard, config } = setup({});
    const personId = addResident(db, '+14155550100');
    const id = insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls).toEqual([]);
    expect(getScheduledCall(db, id)?.status).toBe('pending');
  });

  it('dials a resident with the call limit plus a minute', async () => {
    const { db, dialer, guard, config } = setup();
    const personId = addResident(db, '+14155550100');
    const id = insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls).toEqual([
      { to: '+14155550100', scheduledCallId: id, timeLimitS: config.CALL_MAX_S + 60 },
    ]);
    const call = getScheduledCall(db, id);
    expect(call).toMatchObject({ status: 'placed', attempts: 1, twilioSid: 'CA1' });
  });

  it('ignores calls that are not due yet', async () => {
    const { db, dialer, guard, config } = setup();
    const personId = addResident(db, '+14155550100');
    insertScheduledCall(db, {
      personId,
      dueAt: new Date(noon.getTime() + 1000),
      reason: 'x',
      source: 'default',
    });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls).toEqual([]);
  });

  it('cancels a call for a person without a phone', async () => {
    const { db, dialer, guard, config } = setup();
    const personId = addResident(db, null);
    const id = insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls).toEqual([]);
    expect(getScheduledCall(db, id)).toMatchObject({ status: 'cancelled', lastStatus: 'no_phone' });
  });

  it('cancels a guest call to a number that fails the callback policy', async () => {
    const { db, dialer, guard, config } = setup();
    const guest = createGuest(db, { phoneE164: '+447700900123', now: noon });
    const id = insertScheduledCall(db, {
      personId: guest.id,
      dueAt: noon,
      reason: 'x',
      source: 'judge',
    });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls).toEqual([]);
    expect(getScheduledCall(db, id)?.status).toBe('cancelled');
  });

  it('dials a guest with the guest call limit', async () => {
    const { db, dialer, guard, config } = setup();
    const guest = createGuest(db, { phoneE164: '+14155550123', now: noon });
    insertScheduledCall(db, { personId: guest.id, dueAt: noon, reason: 'x', source: 'judge' });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(dialer.calls[0]?.timeLimitS).toBe(config.GUEST_CALL_MAX_S);
  });

  it('defers default calls in quiet hours but dials manual, agent and judge calls', async () => {
    const { db, dialer, guard, config } = setup();
    const night = new Date('2026-06-11T02:30:00.000Z'); // 22:30 in New York
    const personId = addResident(db, '+14155550100');
    const ids = (['default', 'manual', 'agent', 'judge'] as const).map((source) =>
      insertScheduledCall(db, { personId, dueAt: night, reason: source, source }),
    );
    await runSchedulerTick({ db, dialer, guard, config, now: night, log });

    expect(dialer.calls.map((c) => c.scheduledCallId)).toEqual([ids[1], ids[2], ids[3]]);
    for (const id of [ids[0] as number]) {
      const call = getScheduledCall(db, id);
      expect(call?.status).toBe('pending');
      expect(call?.dueAt).toBe('2026-06-11T10:00:00.000Z'); // 06:00 New York
    }
  });

  it('marks a call failed when the dialer throws', async () => {
    const { db, guard, config } = setup();
    const personId = addResident(db, '+14155550100');
    const id = insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    const dialer: Dialer = { placeCall: () => Promise.reject(new Error('boom')) };
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log });
    expect(getScheduledCall(db, id)).toMatchObject({ status: 'failed', lastStatus: 'dial_error: boom' });
  });

  it('never logs a full phone number', async () => {
    const { db, dialer, guard, config } = setup();
    const lines: string[] = [];
    const capture = {
      info: (d: object, m: string) => lines.push(JSON.stringify([d, m])),
      warn: (d: object, m: string) => lines.push(JSON.stringify([d, m])),
    };
    const personId = addResident(db, '+14155550100');
    insertScheduledCall(db, { personId, dueAt: noon, reason: 'x', source: 'default' });
    await runSchedulerTick({ db, dialer, guard, config, now: noon, log: capture });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('')).not.toContain('4155550100');
  });
});

describe('quietHoursDeferral', () => {
  it('returns undefined during the day and 06:00 local otherwise', () => {
    expect(quietHoursDeferral(noon, 'America/New_York')).toBeUndefined();
    expect(quietHoursDeferral(new Date('2026-06-10T10:00:00.000Z'), 'America/New_York')).toBeUndefined();
    expect(quietHoursDeferral(new Date('2026-06-10T09:59:00.000Z'), 'America/New_York')?.toISOString()).toBe(
      '2026-06-10T10:00:00.000Z',
    );
    expect(quietHoursDeferral(new Date('2026-12-10T06:00:00.000Z'), 'America/Los_Angeles')?.toISOString()).toBe(
      '2026-12-10T14:00:00.000Z',
    );
  });
});

describe('startScheduler', () => {
  it('ticks on the interval, skips overlapping ticks and stops', async () => {
    vi.useFakeTimers();
    try {
      const { db, guard, config } = setup();
      const personId = addResident(db, '+14155550100');
      insertScheduledCall(db, { personId, dueAt: new Date(0), reason: 'x', source: 'agent' });
      let release: () => void = () => undefined;
      const placeCall = vi.fn(
        () =>
          new Promise<{ sid: string }>((resolve) => {
            release = () => resolve({ sid: 'CA9' });
          }),
      );
      const stop = startScheduler(
        { db, dialer: { placeCall }, guard, config, log, clock: () => noon },
        1,
      );
      await vi.advanceTimersByTimeAsync(3000);
      expect(placeCall).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(1000);
      stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(placeCall).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
