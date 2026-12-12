import { describe, expect, it } from 'vitest';
import { decideGuestCallback, isCallbackNumber, normalizeUsCaNumber } from '../src/calls/guest-policy.js';
import { insertScheduledCall } from '../src/db/calls.js';
import { openDatabase } from '../src/db/database.js';
import { createGuest, findOrCreateGuestByPhone, setGuestName } from '../src/db/guests.js';
import { getPerson } from '../src/db/people.js';

const NOW = new Date('2026-12-12T18:00:00.000Z');

describe('isCallbackNumber', () => {
  it.each([
    ['+14155550123', true],
    ['+16045550123', true], // Canada
    ['+18765550123', false], // Jamaica
    ['+19005550123', false], // premium
    ['+18005550123', false], // toll-free
    ['+14115550123', false], // N11 area code
    ['+14154110123', false], // N11 exchange
    ['+841234567890', false],
    ['+1415555012', false],
  ])('%s -> %s', (number, expected) => {
    expect(isCallbackNumber(number)).toBe(expected);
  });
});

describe('normalizeUsCaNumber', () => {
  it('accepts common typed formats', () => {
    expect(normalizeUsCaNumber('(415) 555-0123')).toBe('+14155550123');
    expect(normalizeUsCaNumber('1 415.555.0123')).toBe('+14155550123');
    expect(normalizeUsCaNumber('+1 876 555 0123')).toBeUndefined();
    expect(normalizeUsCaNumber('555-0123')).toBeUndefined();
  });
});

describe('guests', () => {
  it('creates a guest that expires in seven days and finds it again', () => {
    const db = openDatabase(':memory:');
    const guest = createGuest(db, { phoneE164: '+14155550123', now: NOW });
    expect(guest.type).toBe('guest');
    expect(guest.expiresAt).toBe('2026-12-19T18:00:00.000Z');
    const again = findOrCreateGuestByPhone(db, '+14155550123', new Date('2026-12-13T18:00:00.000Z'));
    expect(again.id).toBe(guest.id);
    expect(getPerson(db, guest.id)?.expiresAt).toBe('2026-12-20T18:00:00.000Z');
    setGuestName(db, guest.id, 'Sam');
    expect(getPerson(db, guest.id)?.preferredName).toBe('Sam');
  });
});

describe('decideGuestCallback', () => {
  it('allows one callback per number per day and caps the daily total', () => {
    const db = openDatabase(':memory:');
    const a = createGuest(db, { phoneE164: '+14155550123', now: NOW });
    const b = createGuest(db, { phoneE164: '+14155550124', now: NOW });
    const input = { phoneE164: '+14155550123', now: NOW, dailyCap: 2 };
    expect(decideGuestCallback(db, input)).toEqual({ ok: true });

    insertScheduledCall(db, { personId: a.id, dueAt: NOW, reason: 'callback', source: 'judge', createdAt: NOW });
    expect(decideGuestCallback(db, input)).toEqual({ ok: false, reason: 'number_daily_limit' });
    // The next UTC day is allowed again.
    expect(decideGuestCallback(db, { ...input, now: new Date('2026-12-13T01:00:00.000Z') })).toEqual({ ok: true });

    insertScheduledCall(db, { personId: b.id, dueAt: NOW, reason: 'callback', source: 'judge', createdAt: NOW });
    expect(
      decideGuestCallback(db, { phoneE164: '+14155550125', now: NOW, dailyCap: 2 }),
    ).toEqual({ ok: false, reason: 'global_daily_limit' });
    expect(decideGuestCallback(db, { ...input, phoneE164: '+18765550123' })).toEqual({
      ok: false,
      reason: 'not_us_ca',
    });
  });
});
