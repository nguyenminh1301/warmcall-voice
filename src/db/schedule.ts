import type { Database } from './database.js';
import type { ScheduledCallSource } from './calls.js';

export type ScheduledCallStatus = 'pending' | 'placed' | 'done' | 'cancelled' | 'failed';

/** A scheduled call joined with the person it will dial. */
export interface ScheduledCall {
  id: number;
  personId: number;
  personType: 'resident' | 'guest';
  phoneE164: string | null;
  timezone: string;
  dueAt: string;
  reason: string;
  source: ScheduledCallSource;
  status: ScheduledCallStatus;
  attempts: number;
  twilioSid: string | null;
  lastStatus: string | null;
}

interface ScheduledCallRow {
  id: number;
  person_id: number;
  person_type: 'resident' | 'guest';
  phone_e164: string | null;
  timezone: string;
  due_at: string;
  reason: string;
  source: ScheduledCallSource;
  status: ScheduledCallStatus;
  attempts: number;
  twilio_sid: string | null;
  last_status: string | null;
}

const SELECT = `
  SELECT s.id, s.person_id, p.type AS person_type, p.phone_e164, p.timezone, s.due_at,
         s.reason, s.source, s.status, s.attempts, s.twilio_sid, s.last_status
  FROM scheduled_calls s JOIN people p ON p.id = s.person_id`;

function toScheduledCall(row: ScheduledCallRow): ScheduledCall {
  return {
    id: row.id,
    personId: row.person_id,
    personType: row.person_type,
    phoneE164: row.phone_e164,
    timezone: row.timezone,
    dueAt: row.due_at,
    reason: row.reason,
    source: row.source,
    status: row.status,
    attempts: row.attempts,
    twilioSid: row.twilio_sid,
    lastStatus: row.last_status,
  };
}

/** Pending scheduled calls that are due at `now`, oldest first. */
export function listDueScheduledCalls(db: Database, now: Date, limit: number): ScheduledCall[] {
  return db
    .prepare<[string, number], ScheduledCallRow>(
      `${SELECT} WHERE s.status = 'pending' AND s.due_at <= ? ORDER BY s.due_at, s.id LIMIT ?`,
    )
    .all(now.toISOString(), limit)
    .map(toScheduledCall);
}

export function getScheduledCall(db: Database, id: number): ScheduledCall | undefined {
  const row = db.prepare<[number], ScheduledCallRow>(`${SELECT} WHERE s.id = ?`).get(id);
  return row ? toScheduledCall(row) : undefined;
}

export function findScheduledCallBySid(db: Database, sid: string): ScheduledCall | undefined {
  const row = db.prepare<[string], ScheduledCallRow>(`${SELECT} WHERE s.twilio_sid = ?`).get(sid);
  return row ? toScheduledCall(row) : undefined;
}

/** Records that Twilio accepted the call: one more attempt, status `placed`. */
export function markPlaced(db: Database, id: number, sid: string): void {
  db.prepare(
    `UPDATE scheduled_calls
     SET status = 'placed', twilio_sid = ?, attempts = attempts + 1, last_status = 'placed'
     WHERE id = ?`,
  ).run(sid, id);
}

export function markResult(
  db: Database,
  id: number,
  status: ScheduledCallStatus,
  lastStatus: string,
): void {
  db.prepare('UPDATE scheduled_calls SET status = ?, last_status = ? WHERE id = ?').run(
    status,
    lastStatus,
    id,
  );
}

export function recordLastStatus(db: Database, id: number, lastStatus: string): void {
  db.prepare('UPDATE scheduled_calls SET last_status = ? WHERE id = ?').run(lastStatus, id);
}

/** Puts the call back in the queue for `dueAt`, keeping the attempt count. */
export function rescheduleRetry(db: Database, id: number, dueAt: Date, lastStatus: string): void {
  db.prepare(
    "UPDATE scheduled_calls SET status = 'pending', due_at = ?, twilio_sid = NULL, last_status = ? WHERE id = ?",
  ).run(dueAt.toISOString(), lastStatus, id);
}

/** Moves a pending call to a later due time without counting an attempt. */
export function deferScheduledCall(db: Database, id: number, dueAt: Date, reason: string): void {
  db.prepare("UPDATE scheduled_calls SET due_at = ?, last_status = ? WHERE id = ? AND status = 'pending'").run(
    dueAt.toISOString(),
    reason,
    id,
  );
}
