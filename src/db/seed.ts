import type { Database } from './database.js';
import { hashVerification } from './people.js';
import { insertAlert, insertNote } from './calls.js';
import { SEED_RESIDENTS } from './seed-data.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Inserts the fictional residents with their memory, past calls, notes and
 * alerts, but only when the `people` table is empty. Returns the number of
 * people inserted. Past calls are dated relative to `options.now`.
 */
export function seedIfEmpty(
  db: Database,
  options: { demoResidentPhone?: string; now: Date },
): number {
  const existing = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM people').get();
  if (!existing || existing.n > 0) {
    return 0;
  }

  const { now } = options;
  const createdAt = now.toISOString();
  const insertPerson = db.prepare(
    `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone,
       default_call_time, verification_hash, created_at)
     VALUES ('resident', ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertMemory = db.prepare(
    `INSERT INTO memory (person_id, profile_json, rolling_summary, open_items_json, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const insertPastCall = db.prepare(
    `INSERT INTO calls (person_id, direction, status, started_at, ended_at, duration_s,
       outcome, summary, checkin_json, wellbeing_status)
     VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  db.transaction(() => {
    for (const resident of SEED_RESIDENTS) {
      const phone = resident.usesDemoPhone ? (options.demoResidentPhone ?? null) : null;
      const personId = Number(
        insertPerson.run(
          resident.fullName,
          resident.profile.preferredName,
          phone,
          resident.timezone,
          resident.defaultCallTime,
          hashVerification(resident.verificationAnswer),
          createdAt,
        ).lastInsertRowid,
      );
      insertMemory.run(
        personId,
        JSON.stringify(resident.profile),
        resident.rollingSummary,
        JSON.stringify(resident.openItems),
        createdAt,
      );

      let latestCallId: number | null = null;
      for (const call of resident.calls) {
        const started = new Date(now.getTime() - call.daysAgo * DAY_MS);
        const ended = new Date(started.getTime() + call.durationS * 1000);
        const callId = Number(
          insertPastCall.run(
            personId,
            call.status,
            started.toISOString(),
            ended.toISOString(),
            call.durationS,
            call.status,
            call.summary ?? null,
            call.checkin ? JSON.stringify(call.checkin) : null,
            call.wellbeingStatus ?? null,
          ).lastInsertRowid,
        );
        if (call.status === 'completed') {
          latestCallId ??= callId;
        }
      }

      for (const note of resident.notes) {
        insertNote(db, {
          personId,
          text: note.text,
          createdAt: new Date(now.getTime() - note.daysAgo * DAY_MS),
        });
      }
      for (const alert of resident.alerts) {
        insertAlert(db, {
          personId,
          callId: latestCallId,
          level: alert.level,
          reason: alert.reason,
          quote: alert.quote,
          createdAt: new Date(now.getTime() - alert.daysAgo * DAY_MS),
        });
      }
    }
  })();

  return SEED_RESIDENTS.length;
}
