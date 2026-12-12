import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Database } from './database.js';

export interface Profile {
  preferredName: string;
  age: number;
  livingSituation: string;
  conditions: string[];
  medications: { name: string; times: string[] }[];
  interests: string[];
  contacts: { name: string; relation: string }[];
}

export interface Memory {
  profile: Profile;
  rollingSummary: string;
  openItems: string[];
}

/** A person row. The verification hash is deliberately not part of this type. */
export interface Person {
  id: number;
  type: 'resident' | 'guest';
  fullName: string;
  preferredName: string;
  phoneE164: string | null;
  timezone: string;
  defaultCallTime: string;
  photo: string | null;
  createdAt: string;
  expiresAt: string | null;
}

interface PersonRow {
  id: number;
  type: 'resident' | 'guest';
  full_name: string;
  preferred_name: string;
  phone_e164: string | null;
  timezone: string;
  default_call_time: string;
  photo: string | null;
  created_at: string;
  expires_at: string | null;
}

const PERSON_COLUMNS =
  'id, type, full_name, preferred_name, phone_e164, timezone, default_call_time, photo, created_at, expires_at';

function toPerson(row: PersonRow): Person {
  return {
    id: row.id,
    type: row.type,
    fullName: row.full_name,
    preferredName: row.preferred_name,
    phoneE164: row.phone_e164,
    timezone: row.timezone,
    defaultCallTime: row.default_call_time,
    photo: row.photo,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export function getPerson(db: Database, id: number): Person | undefined {
  const row = db
    .prepare<[number], PersonRow>(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`)
    .get(id);
  return row ? toPerson(row) : undefined;
}

export function findPersonByPhone(db: Database, e164: string): Person | undefined {
  const row = db
    .prepare<[string], PersonRow>(`SELECT ${PERSON_COLUMNS} FROM people WHERE phone_e164 = ?`)
    .get(e164);
  return row ? toPerson(row) : undefined;
}

export function getMemory(db: Database, personId: number): Memory | undefined {
  const row = db
    .prepare<
      [number],
      { profile_json: string; rolling_summary: string; open_items_json: string }
    >('SELECT profile_json, rolling_summary, open_items_json FROM memory WHERE person_id = ?')
    .get(personId);
  if (!row) {
    return undefined;
  }
  return {
    profile: JSON.parse(row.profile_json) as Profile,
    rollingSummary: row.rolling_summary,
    openItems: JSON.parse(row.open_items_json) as string[],
  };
}

// Spoken answers arrive as transcripts with stray spaces ("19 45"), so compare
// with all whitespace removed and case folded.
function normalizeAnswer(answer: string): string {
  return answer.replace(/\s+/g, '').toLowerCase();
}

/** Returns `salt:hash` (hex) using scrypt over the normalized answer. */
export function hashVerification(answer: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(normalizeAnswer(answer), salt, 32);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function checkVerification(db: Database, personId: number, answer: string): boolean {
  const row = db
    .prepare<[number], { verification_hash: string | null }>(
      'SELECT verification_hash FROM people WHERE id = ?',
    )
    .get(personId);
  const stored = row?.verification_hash;
  if (!stored) {
    return false;
  }
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(normalizeAnswer(answer), Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}
