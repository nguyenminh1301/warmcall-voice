import type { Database } from '../db/database.js';
import { getPerson } from '../db/people.js';

export type WellbeingStatus = 'ok' | 'attention' | 'urgent';

export interface WeeklyReportDay {
  date: string; // YYYY-MM-DD in the person's timezone
  calls: number; // completed calls that day
  mood: number | null;
  sleep: string | null;
  meals: string | null;
  painSeverity: number | null;
  medicationTaken: 'yes' | 'no' | 'unknown' | null;
  status: WellbeingStatus | null;
}

export interface WeeklyReport {
  person: { id: number; preferredName: string; fullName: string; type: 'resident' | 'guest' };
  from: string;
  to: string;
  days: WeeklyReportDay[];
  missedCalls: number;
  alerts: {
    level: 'attention' | 'urgent';
    reason: string;
    quote: string;
    createdAt: string;
    status: 'open' | 'resolved';
  }[];
  summaries: { startedAt: string; summary: string }[];
  trend: { moodAverage: number | null; moodChange: number | null };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_DAYS = 7;
const MISSED_STATUSES = new Set(['no-answer', 'busy', 'failed']);

/** Calendar date (YYYY-MM-DD) of an instant in an IANA timezone. */
function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** Calendar arithmetic on a date string, independent of daylight-saving changes. */
function addDays(date: string, delta: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + delta)).toISOString().slice(0, 10);
}

function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

interface CallRow {
  status: string;
  started_at: string;
  summary: string | null;
  checkin_json: string | null;
  wellbeing_status: WellbeingStatus | null;
}

interface StoredCheckIn {
  mood: number | null;
  sleep: string | null;
  meals: string | null;
  painSeverity: number | null;
  medicationTaken: 'yes' | 'no' | 'unknown' | null;
}

function parseCheckIn(json: string | null): StoredCheckIn {
  const empty: StoredCheckIn = {
    mood: null,
    sleep: null,
    meals: null,
    painSeverity: null,
    medicationTaken: null,
  };
  if (!json) {
    return empty;
  }
  try {
    const data = JSON.parse(json) as Record<string, unknown>;
    const pain = data.pain;
    const severity =
      pain !== null && typeof pain === 'object'
        ? (pain as { severity?: unknown }).severity
        : undefined;
    const medication = data.medicationTaken;
    return {
      mood: typeof data.mood === 'number' ? data.mood : null,
      sleep: typeof data.sleep === 'string' ? data.sleep : null,
      meals: typeof data.meals === 'string' ? data.meals : null,
      painSeverity: typeof severity === 'number' ? severity : null,
      medicationTaken:
        medication === 'yes' || medication === 'no' || medication === 'unknown' ? medication : null,
    };
  } catch {
    return empty;
  }
}

/**
 * Builds the 7-day report for one person: the seven local calendar days ending
 * with the day of `now`, using each day's latest completed call. Returns
 * undefined for an unknown person.
 */
export function buildWeeklyReport(
  db: Database,
  personId: number,
  now: Date,
): WeeklyReport | undefined {
  const person = getPerson(db, personId);
  if (!person) {
    return undefined;
  }

  const to = localDate(now, person.timezone);
  const from = addDays(to, -(REPORT_DAYS - 1));
  const dates = Array.from({ length: REPORT_DAYS }, (_, i) => addDays(from, i));
  const inRange = (instant: string): boolean => {
    const date = localDate(new Date(instant), person.timezone);
    return date >= from && date <= to;
  };

  // Local days can start up to a day before the UTC window, so read one extra day.
  const since = new Date(now.getTime() - (REPORT_DAYS + 1) * DAY_MS).toISOString();
  const calls = db
    .prepare<[number, string, string], CallRow>(
      `SELECT status, started_at, summary, checkin_json, wellbeing_status
       FROM calls WHERE person_id = ? AND started_at >= ? AND started_at <= ?
       ORDER BY started_at ASC, id ASC`,
    )
    .all(personId, since, now.toISOString())
    .filter((call) => inRange(call.started_at));

  const completed = calls.filter((call) => call.status === 'completed');
  const days: WeeklyReportDay[] = dates.map((date) => {
    const ofDay = completed.filter((call) => localDate(new Date(call.started_at), person.timezone) === date);
    const latest = ofDay[ofDay.length - 1];
    return {
      date,
      calls: ofDay.length,
      ...parseCheckIn(latest?.checkin_json ?? null),
      status: latest?.wellbeing_status ?? null,
    };
  });

  const alerts = db
    .prepare<
      [number, string, string],
      {
        level: 'attention' | 'urgent';
        reason: string;
        quote: string;
        created_at: string;
        status: 'open' | 'resolved';
      }
    >(
      `SELECT level, reason, quote, created_at, status FROM alerts
       WHERE person_id = ? AND created_at >= ? AND created_at <= ?
       ORDER BY created_at DESC, id DESC`,
    )
    .all(personId, since, now.toISOString())
    .filter((alert) => inRange(alert.created_at))
    .map((alert) => ({
      level: alert.level,
      reason: alert.reason,
      quote: alert.quote,
      createdAt: alert.created_at,
      status: alert.status,
    }));

  const summaries = completed
    .filter((call) => call.summary)
    .map((call) => ({ startedAt: call.started_at, summary: call.summary as string }))
    .reverse();

  const moods = days.map((day) => day.mood);
  const present = (values: (number | null)[]): number[] =>
    values.filter((value): value is number => value !== null);
  const moodAverage = average(present(moods));
  const early = average(present(moods.slice(0, 4)));
  const late = average(present(moods.slice(4)));

  return {
    person: {
      id: person.id,
      preferredName: person.preferredName,
      fullName: person.fullName,
      type: person.type,
    },
    from,
    to,
    days,
    missedCalls: calls.filter((call) => MISSED_STATUSES.has(call.status)).length,
    alerts,
    summaries,
    trend: {
      moodAverage: round(moodAverage),
      moodChange: early !== null && late !== null ? round(late - early) : null,
    },
  };
}
