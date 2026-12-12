import type { Database } from './database.js';
import { findPersonByPhone, getPerson, type Person } from './people.js';

/** Guest records (judges and visitors) expire this long after they are created. */
export const GUEST_TTL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Creates a guest person. Guests are kept apart from the fictional residents
 * (type `guest`) and expire after `GUEST_TTL_DAYS`. Their name stays "Guest"
 * until the caller tells the agent their first name.
 */
export function createGuest(
  db: Database,
  input: { phoneE164?: string | null; timezone?: string; now: Date },
): Person {
  const created = input.now.toISOString();
  const expires = new Date(input.now.getTime() + GUEST_TTL_DAYS * DAY_MS).toISOString();
  const id = Number(
    db
      .prepare(
        `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone,
           default_call_time, created_at, expires_at)
         VALUES ('guest', 'Guest', 'Guest', ?, ?, '10:00', ?, ?)`,
      )
      .run(input.phoneE164 ?? null, input.timezone ?? 'America/New_York', created, expires)
      .lastInsertRowid,
  );
  const person = getPerson(db, id);
  if (!person) throw new Error('guest row was not created');
  return person;
}

/**
 * Returns the person for a phone number, creating a guest when the number is
 * unknown. An expired guest is renewed for another `GUEST_TTL_DAYS`.
 */
export function findOrCreateGuestByPhone(db: Database, phoneE164: string, now: Date): Person {
  const existing = findPersonByPhone(db, phoneE164);
  if (!existing) return createGuest(db, { phoneE164, now });
  if (existing.type === 'guest') {
    db.prepare('UPDATE people SET expires_at = ? WHERE id = ?').run(
      new Date(now.getTime() + GUEST_TTL_DAYS * DAY_MS).toISOString(),
      existing.id,
    );
  }
  return existing;
}

/** Stores the first name a guest gave, so later calls and the dashboard can use it. */
export function setGuestName(db: Database, personId: number, firstName: string): void {
  db.prepare(
    "UPDATE people SET preferred_name = ?, full_name = ? WHERE id = ? AND type = 'guest'",
  ).run(firstName, firstName, personId);
}
