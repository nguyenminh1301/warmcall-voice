import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertAlert } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { buildWeeklyReport } from '../src/reports/weekly.js';

// 05:00 on 2027-01-11 in Tokyo (UTC+9), still 2027-01-10 in UTC.
const NOW = new Date('2027-01-10T20:00:00Z');

describe('buildWeeklyReport', () => {
  let db: Database;
  let personId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    personId = Number(
      db
        .prepare(
          `INSERT INTO people (type, full_name, preferred_name, timezone, default_call_time, created_at)
           VALUES ('resident', 'Test Person', 'Test', 'Asia/Tokyo', '09:00', ?)`,
        )
        .run(NOW.toISOString()).lastInsertRowid,
    );
  });

  afterEach(() => {
    db.close();
  });

  function addCall(
    startedAt: string,
    options: {
      status?: string;
      mood?: number | null;
      pain?: number | null;
      summary?: string | null;
      wellbeing?: string | null;
    } = {},
  ): void {
    const status = options.status ?? 'completed';
    const completed = status === 'completed';
    const checkin = completed
      ? JSON.stringify({
          mood: options.mood ?? null,
          sleep: 'about 7 hours',
          meals: 'three meals',
          pain: options.pain === undefined || options.pain === null ? null : { location: 'knee', severity: options.pain },
          medicationTaken: 'yes',
          socialContact: 'none',
          loneliness: 'low',
        })
      : null;
    db.prepare(
      `INSERT INTO calls (person_id, direction, status, started_at, summary, checkin_json, wellbeing_status)
       VALUES (?, 'outbound', ?, ?, ?, ?, ?)`,
    ).run(
      personId,
      status,
      startedAt,
      options.summary === undefined ? (completed ? `Summary ${startedAt}` : null) : options.summary,
      checkin,
      options.wellbeing ?? null,
    );
  }

  it('returns undefined for an unknown person', () => {
    expect(buildWeeklyReport(db, 999, NOW)).toBeUndefined();
  });

  it('covers seven local dates ending on the person-local day of now', () => {
    const report = buildWeeklyReport(db, personId, NOW);
    expect(report?.to).toBe('2027-01-11');
    expect(report?.from).toBe('2027-01-05');
    expect(report?.days.map((day) => day.date)).toEqual([
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
      '2027-01-11',
    ]);
    expect(report?.days.every((day) => day.calls === 0 && day.mood === null && day.status === null)).toBe(true);
  });

  it('places a call on its local date, not its UTC date', () => {
    // 16:00Z on Jan 10 is 01:00 on Jan 11 in Tokyo.
    addCall('2027-01-10T16:00:00Z', { mood: 3 });
    const report = buildWeeklyReport(db, personId, NOW);
    expect(report?.days[6]).toMatchObject({ date: '2027-01-11', calls: 1, mood: 3 });
    expect(report?.days[5]?.calls).toBe(0);
  });

  it('uses the latest completed call of each day', () => {
    addCall('2027-01-08T01:00:00Z', { mood: 2, pain: 6, wellbeing: 'attention' });
    addCall('2027-01-08T05:00:00Z', { mood: 4, pain: 2, wellbeing: 'ok' });
    addCall('2027-01-08T08:00:00Z', { status: 'no-answer' });
    const day = buildWeeklyReport(db, personId, NOW)?.days.find((d) => d.date === '2027-01-08');
    expect(day).toEqual({
      date: '2027-01-08',
      calls: 2,
      mood: 4,
      sleep: 'about 7 hours',
      meals: 'three meals',
      painSeverity: 2,
      medicationTaken: 'yes',
      status: 'ok',
    });
  });

  it('counts no-answer, busy and failed calls in range as missed, and nothing older', () => {
    addCall('2027-01-09T01:00:00Z', { status: 'no-answer' });
    addCall('2027-01-08T01:00:00Z', { status: 'busy' });
    addCall('2027-01-07T01:00:00Z', { status: 'failed' });
    addCall('2027-01-07T03:00:00Z', { status: 'completed' });
    addCall('2027-01-01T01:00:00Z', { status: 'no-answer' });
    const report = buildWeeklyReport(db, personId, NOW);
    expect(report?.missedCalls).toBe(3);
    expect(report?.days.find((d) => d.date === '2027-01-07')?.calls).toBe(1);
  });

  it('computes the mood trend as last three days minus first four days', () => {
    // Days 1-4 of the window (Jan 5-8): 4, 4, 2, 2 -> 3. Days 5-7 (Jan 9-11): 1, 2, 3 -> 2.
    addCall('2027-01-05T01:00:00Z', { mood: 4 });
    addCall('2027-01-06T01:00:00Z', { mood: 4 });
    addCall('2027-01-07T01:00:00Z', { mood: 2 });
    addCall('2027-01-08T01:00:00Z', { mood: 2 });
    addCall('2027-01-09T01:00:00Z', { mood: 1 });
    addCall('2027-01-10T01:00:00Z', { mood: 2 });
    addCall('2027-01-10T16:00:00Z', { mood: 3 });
    const trend = buildWeeklyReport(db, personId, NOW)?.trend;
    expect(trend).toEqual({ moodAverage: 2.57, moodChange: -1 });
  });

  it('leaves the trend empty when a half of the week has no mood', () => {
    addCall('2027-01-06T01:00:00Z', { mood: 4 });
    expect(buildWeeklyReport(db, personId, NOW)?.trend).toEqual({ moodAverage: 4, moodChange: null });
  });

  it('lists alerts created in range only', () => {
    insertAlert(db, {
      personId,
      level: 'attention',
      reason: 'In range',
      quote: 'I feel low',
      createdAt: new Date('2027-01-09T00:00:00Z'),
    });
    insertAlert(db, {
      personId,
      level: 'urgent',
      reason: 'Too old',
      quote: 'Old words',
      createdAt: new Date('2026-12-30T00:00:00Z'),
    });
    insertAlert(db, {
      personId,
      level: 'urgent',
      reason: 'In the future',
      quote: 'Later words',
      createdAt: new Date('2027-01-12T00:00:00Z'),
    });
    const alerts = buildWeeklyReport(db, personId, NOW)?.alerts;
    expect(alerts).toEqual([
      {
        level: 'attention',
        reason: 'In range',
        quote: 'I feel low',
        createdAt: '2027-01-09T00:00:00.000Z',
        status: 'open',
      },
    ]);
  });

  it('lists summaries of completed calls, newest first', () => {
    addCall('2027-01-06T01:00:00Z', { summary: 'Earlier' });
    addCall('2027-01-08T01:00:00Z', { summary: 'Later' });
    addCall('2027-01-09T01:00:00Z', { summary: null });
    addCall('2027-01-09T05:00:00Z', { status: 'no-answer' });
    expect(buildWeeklyReport(db, personId, NOW)?.summaries).toEqual([
      { startedAt: '2027-01-08T01:00:00Z', summary: 'Later' },
      { startedAt: '2027-01-06T01:00:00Z', summary: 'Earlier' },
    ]);
  });

  it('builds a full week for every seeded resident', () => {
    const seeded = openDatabase(':memory:');
    try {
      seedIfEmpty(seeded, { now: NOW });
      const people = seeded.prepare<[], { id: number }>('SELECT id FROM people').all();
      let missed = 0;
      for (const { id } of people) {
        const report = buildWeeklyReport(seeded, id, NOW);
        expect(report?.days).toHaveLength(7);
        expect(report?.days.filter((day) => day.calls > 0).length).toBeGreaterThanOrEqual(4);
        expect(report?.summaries.length).toBeGreaterThanOrEqual(4);
        missed += report?.missedCalls ?? 0;
      }
      expect(missed).toBeGreaterThanOrEqual(1);
      const walter = seeded.prepare<[], { id: number }>("SELECT id FROM people WHERE full_name = 'Walter Kim'").get();
      const trend = buildWeeklyReport(seeded, walter?.id as number, NOW)?.trend;
      expect(trend?.moodChange).toBeLessThan(0);
    } finally {
      seeded.close();
    }
  });
});
