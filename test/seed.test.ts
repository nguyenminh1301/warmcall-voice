import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { checkVerification, findPersonByPhone, getMemory, getPerson } from '../src/db/people.js';
import { listOpenAlerts } from '../src/db/calls.js';

const NOW = new Date('2027-01-10T12:00:00Z');
const DEMO_PHONE = '+15555550123';

describe('seedIfEmpty', () => {
  let db: Database;

  afterEach(() => {
    db.close();
  });

  it('inserts six residents once', () => {
    db = openDatabase(':memory:');
    expect(seedIfEmpty(db, { demoResidentPhone: DEMO_PHONE, now: NOW })).toBe(6);
    expect(seedIfEmpty(db, { demoResidentPhone: DEMO_PHONE, now: NOW })).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM people').get()).toEqual({ n: 6 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM memory').get()).toEqual({ n: 6 });
  });

  it('maps Margaret to the demo phone and leaves the others without one', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { demoResidentPhone: DEMO_PHONE, now: NOW });

    const margaret = findPersonByPhone(db, DEMO_PHONE);
    expect(margaret?.fullName).toBe('Margaret Ellis');
    expect(db.prepare('SELECT COUNT(*) AS n FROM people WHERE phone_e164 IS NOT NULL').get()).toEqual({ n: 1 });
  });

  it('leaves Margaret without a phone when none is configured', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: NOW });
    expect(db.prepare('SELECT COUNT(*) AS n FROM people WHERE phone_e164 IS NOT NULL').get()).toEqual({ n: 0 });
  });

  it('verifies the birth-year answer and never stores it in plain text', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { demoResidentPhone: DEMO_PHONE, now: NOW });
    const margaret = findPersonByPhone(db, DEMO_PHONE);
    expect(margaret).toBeDefined();
    const id = margaret?.id as number;

    expect(checkVerification(db, id, '1945')).toBe(true);
    expect(checkVerification(db, id, ' 19 45 ')).toBe(true);
    expect(checkVerification(db, id, '1946')).toBe(false);

    const stored = db.prepare<[number], { verification_hash: string }>(
      'SELECT verification_hash FROM people WHERE id = ?',
    ).get(id);
    expect(stored?.verification_hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(JSON.stringify(getPerson(db, id))).not.toContain('verification');
  });

  it('gives every resident memory, a week of dated past calls and structured check-ins', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { demoResidentPhone: DEMO_PHONE, now: NOW });

    const people = db.prepare<[], { id: number }>('SELECT id FROM people').all();
    for (const { id } of people) {
      const memory = getMemory(db, id);
      expect(memory?.openItems.length).toBeGreaterThanOrEqual(1);
      expect(memory?.openItems.length).toBeLessThanOrEqual(3);
      expect(memory?.profile.medications.length).toBeGreaterThan(0);

      const calls = db
        .prepare<
          [number],
          {
            started_at: string;
            summary: string | null;
            checkin_json: string | null;
            status: string;
            wellbeing_status: string | null;
          }
        >('SELECT started_at, summary, checkin_json, status, wellbeing_status FROM calls WHERE person_id = ?')
        .all(id);
      const completed = calls.filter((call) => call.status === 'completed');
      expect(completed.length).toBeGreaterThanOrEqual(4);
      expect(completed.length).toBeLessThanOrEqual(6);
      for (const call of calls) {
        const ageDays = (NOW.getTime() - new Date(call.started_at).getTime()) / 86_400_000;
        expect(ageDays).toBeGreaterThanOrEqual(1);
        expect(ageDays).toBeLessThanOrEqual(6);
      }
      for (const call of completed) {
        expect(call.summary).toBeTruthy();
        expect(['ok', 'attention', 'urgent']).toContain(call.wellbeing_status);
        const checkin = JSON.parse(call.checkin_json as string) as {
          mood: number;
          pain: { location: string; severity: number | null } | null;
          medicationTaken: string;
          loneliness: string;
        };
        expect(checkin.mood).toBeGreaterThanOrEqual(1);
        expect(checkin.mood).toBeLessThanOrEqual(5);
        expect(['yes', 'no', 'unknown']).toContain(checkin.medicationTaken);
        expect(['low', 'medium', 'high', 'unknown']).toContain(checkin.loneliness);
        if (checkin.pain !== null) {
          expect(checkin.pain.location.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('seeds a missed call without a summary for at least one resident', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: NOW });
    const missed = db
      .prepare<[], { summary: string | null; checkin_json: string | null; wellbeing_status: string | null }>(
        "SELECT summary, checkin_json, wellbeing_status FROM calls WHERE status = 'no-answer'",
      )
      .all();
    expect(missed.length).toBeGreaterThanOrEqual(1);
    for (const call of missed) {
      expect(call).toEqual({ summary: null, checkin_json: null, wellbeing_status: null });
    }
  });

  it('keeps the seeded week consistent with the rolling summaries', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: NOW });
    const callsOf = (name: string) =>
      db
        .prepare<[string], { checkin_json: string }>(
          `SELECT c.checkin_json FROM calls c JOIN people p ON p.id = c.person_id
           WHERE p.full_name = ? AND c.status = 'completed' ORDER BY c.started_at DESC`,
        )
        .all(name)
        .map((row) => JSON.parse(row.checkin_json) as { mood: number; medicationTaken: string; pain: { location: string } | null });

    const walter = callsOf('Walter Kim');
    expect(walter[0]?.mood).toBeLessThan(walter[walter.length - 1]?.mood as number);
    expect(callsOf('Denise Park').some((call) => call.medicationTaken === 'no')).toBe(true);
    expect(callsOf('Margaret Ellis')[0]?.pain?.location).toBe('Right knee');
  });

  it('seeds a note and an open attention alert with a quote for Walter', () => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: NOW });

    const notes = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM notes').get();
    expect(notes?.n).toBeGreaterThanOrEqual(1);
    const alerts = listOpenAlerts(db);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.level).toBe('attention');
    expect(alerts[0]?.quote.length).toBeGreaterThan(0);
    const walter = getPerson(db, alerts[0]?.personId as number);
    expect(walter?.fullName).toBe('Walter Kim');
  });
});
