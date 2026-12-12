import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { getPerson, type Person } from '../db/people.js';

/** Name of the seeded resident that the demo phone number and "Talk as" button use. */
const DEMO_RESIDENT_NAME = 'Margaret Ellis';

/** The resident behind the demo phone, or the seeded demo resident when no phone is set. */
export function findDemoResident(db: Database, config: Pick<Config, 'DEMO_RESIDENT_PHONE'>): Person | undefined {
  const row =
    (config.DEMO_RESIDENT_PHONE
      ? db
          .prepare<[string], { id: number }>(
            "SELECT id FROM people WHERE type = 'resident' AND phone_e164 = ?",
          )
          .get(config.DEMO_RESIDENT_PHONE)
      : undefined) ??
    db
      .prepare<[string], { id: number }>("SELECT id FROM people WHERE type = 'resident' AND full_name = ?")
      .get(DEMO_RESIDENT_NAME);
  return row ? getPerson(db, row.id) : undefined;
}
