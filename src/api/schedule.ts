import type { Database } from '../db/database.js';
import type { ScheduleItem } from '../shared/api-types.js';
import { startOfUtcDay, type Viewer } from './queries.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function zonedParts(at: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const out: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return out;
}

/** Offset in ms of `timeZone` from UTC at the given instant. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const asUtc = Date.UTC(p.year as number, (p.month as number) - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The UTC instant of local `HH:MM` on a local calendar date in `timeZone`. */
export function localTimeToUtc(
  date: { year: number; month: number; day: number },
  time: string,
  timeZone: string,
): Date {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const guess = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  let result = guess - zoneOffsetMs(new Date(guess), timeZone);
  result = guess - zoneOffsetMs(new Date(result), timeZone);
  return new Date(result);
}

interface ScheduleRow {
  id: number;
  person_id: number;
  preferred_name: string;
  person_type: string;
  due_at: string;
  reason: string;
  source: string;
  status: string;
}

interface ResidentRow {
  id: number;
  preferred_name: string;
  timezone: string;
  default_call_time: string;
}

/**
 * Real scheduled calls from today on, plus one simulated daily default per
 * resident without a phone number (they are never dialed, so the demo still
 * shows a full calendar). Guests' calls are listed for admins only.
 */
export function buildSchedule(
  db: Database,
  now: Date,
  days: number,
  viewer: Viewer,
  personId?: number,
): ScheduleItem[] {
  const horizon = new Date(now.getTime() + days * DAY_MS);
  const filterPerson = personId === undefined ? '' : ' AND s.person_id = ?';
  const args: (string | number)[] = [startOfUtcDay(now), horizon.toISOString()];
  if (personId !== undefined) args.push(personId);
  const real: ScheduleItem[] = db
    .prepare<(string | number)[], ScheduleRow>(
      `SELECT s.id, s.person_id, p.preferred_name, p.type AS person_type, s.due_at, s.reason, s.source, s.status
       FROM scheduled_calls s JOIN people p ON p.id = s.person_id
       WHERE s.due_at >= ? AND s.due_at <= ? AND s.status != 'cancelled'${filterPerson}
       ORDER BY s.due_at, s.id`,
    )
    .all(...args)
    .filter((row) => viewer.admin || row.person_type === 'resident')
    .map((row) => ({
      id: row.id,
      personId: row.person_id,
      personName: row.preferred_name,
      dueAt: row.due_at,
      reason: row.reason,
      source: row.source,
      status: row.status,
      simulated: false,
    }));

  const residents = db
    .prepare<[], ResidentRow>(
      "SELECT id, preferred_name, timezone, default_call_time FROM people WHERE type = 'resident' AND phone_e164 IS NULL ORDER BY id",
    )
    .all()
    .filter((row) => personId === undefined || row.id === personId);
  const simulated: ScheduleItem[] = [];
  for (const resident of residents) {
    const seen = new Set<string>();
    for (let offset = -1; offset <= days + 1; offset += 1) {
      const p = zonedParts(new Date(now.getTime() + offset * DAY_MS), resident.timezone);
      const key = `${p.year}-${p.month}-${p.day}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const dueAt = localTimeToUtc(
        { year: p.year as number, month: p.month as number, day: p.day as number },
        resident.default_call_time,
        resident.timezone,
      );
      if (dueAt < now || dueAt > horizon) continue;
      const covered = real.some(
        (item) => item.personId === resident.id && Math.abs(Date.parse(item.dueAt) - dueAt.getTime()) < DAY_MS / 2,
      );
      if (covered) continue;
      simulated.push({
        id: null,
        personId: resident.id,
        personName: resident.preferred_name,
        dueAt: dueAt.toISOString(),
        reason: 'Daily check-in',
        source: 'default',
        status: 'pending',
        simulated: true,
      });
    }
  }
  return [...real, ...simulated].sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}
