import { localTimeToUtc } from '../agent/tools.js';
import { insertAlert, insertScheduledCall, type AlertLevel } from '../db/calls.js';
import type { Database } from '../db/database.js';
import { getMemory, getPerson, type Memory } from '../db/people.js';
import type { PostCall } from './extraction.js';

export type WellbeingStatus = 'ok' | 'attention' | 'urgent';

export const MAX_OPEN_ITEMS = 8;
const NEXT_CALL_GUARD_MS = 36 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RANK: Record<WellbeingStatus, number> = { ok: 0, attention: 1, urgent: 2 };

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** `YYYY-MM-DD` of the calendar day after `now` in `timezone`. */
function tomorrowIn(now: Date, timezone: string): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day) + DAY_MS).toISOString().slice(0, 10);
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'and', 'or', 'for', 'on', 'in', 'at', 'is', 'are', 'be', 'been',
  'her', 'his', 'their', 'she', 'he', 'they', 'it', 'that', 'this', 'with', 'about', 'once', 'need', 'needs',
]);

/** Content words with simple suffixes dropped, so "moving" and "move" compare equal. */
function keywords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(
    words
      .filter((word) => !STOP_WORDS.has(word))
      .map((word) => word.replace(/(ing|ed|es|s|e)$/, '') || word),
  );
}

/**
 * True when two open items say the same thing in different words. The model often
 * rewrites an existing item instead of leaving it alone, which would list it twice.
 */
export function sameOpenItem(a: string, b: string): boolean {
  const left = keywords(a);
  const right = keywords(b);
  if (left.size === 0 || right.size === 0) return squash(a) === squash(b);
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size) >= 0.75;
}

function mergeOpenItems(existing: string[], add: string[], close: string[]): string[] {
  const closed = new Set(close);
  const merged: string[] = [];
  for (const item of [...existing.filter((entry) => !closed.has(entry)), ...add]) {
    const text = item.trim();
    if (text !== '' && !merged.some((kept) => sameOpenItem(kept, text))) merged.push(text);
  }
  return merged.slice(-MAX_OPEN_ITEMS);
}

function guestMemory(preferredName: string): Memory {
  return {
    profile: {
      preferredName,
      age: 0,
      livingSituation: '',
      conditions: [],
      medications: [],
      interests: [],
      contacts: [],
    },
    rollingSummary: '',
    openItems: [],
  };
}

const PERSON_REQUEST =
  /\b(real|live|actual)\s+(person|people|human)\b|\b(a|the)\s+(person|human)\b|\b(speak|talk)(ing)?\s+(to|with)\s+(someone|somebody|anyone|staff|the team|a nurse)\b|\b(transfer(red)?|connect(ed)?)\b|\bsomeone from the team\b/i;
const OTHER_SUBSTANCE =
  /\b(pain|fell|fall|chest|breath|dizzy|bleeding|hurt|scared|afraid|confus\w*|lonel\w*|alone|sad|depress\w*|medic\w*|pills?|unsafe)\b/i;

/** True when a concern only says the caller wanted a person or ended the call; the handoff covers it. */
function onlyWantsPerson(concern: { reason: string; quote: string }): boolean {
  if (OTHER_SUBSTANCE.test(concern.reason)) return false;
  return PERSON_REQUEST.test(concern.reason) || (PERSON_REQUEST.test(concern.quote) && !OTHER_SUBSTANCE.test(concern.quote));
}

/** Writes the result of one call's extraction into the database in a single transaction. */
export function applyPostCall(db: Database, callId: number, result: PostCall, now: Date): void {
  db.transaction(() => {
    const call = db
      .prepare<[number], { person_id: number | null; handoff_status: string | null }>(
        'SELECT person_id, handoff_status FROM calls WHERE id = ?',
      )
      .get(callId);
    if (!call) return;
    const person = call.person_id === null ? undefined : getPerson(db, call.person_id);

    if (person) {
      const known = new Set(
        db
          .prepare<[number], { quote: string }>('SELECT quote FROM alerts WHERE call_id = ?')
          .all(callId)
          .map((row) => squash(row.quote))
          .filter((quote) => quote !== ''),
      );
      for (const concern of result.concerns) {
        if (call.handoff_status !== null && onlyWantsPerson(concern)) continue;
        const quote = squash(concern.quote);
        if (quote !== '' && known.has(quote)) continue;
        known.add(quote);
        insertAlert(db, {
          personId: person.id,
          callId,
          level: concern.level,
          reason: concern.reason,
          quote: concern.quote,
          createdAt: now,
        });
      }
    }

    // Counts alerts raised during the call (for example by flag_concern) as well as new ones.
    let status: WellbeingStatus = 'ok';
    const levels = db
      .prepare<[number], { level: AlertLevel }>(
        "SELECT level FROM alerts WHERE call_id = ? AND status = 'open'",
      )
      .all(callId);
    for (const { level } of [...levels, ...result.concerns]) {
      if (RANK[level] > RANK[status]) status = level;
    }

    const pain = result.pain;
    const checkin = {
      mood: result.mood,
      loneliness: result.loneliness,
      sleep: result.sleep,
      meals: result.meals,
      // Same shape as the seeded check-ins, which the weekly report reads.
      pain: pain === null ? null : { location: pain.location, severity: pain.severity },
      medicationTaken: result.medicationTaken,
      socialContact: result.socialContact,
      notableEvents: result.notableEvents,
    };
    db.prepare('UPDATE calls SET summary = ?, checkin_json = ?, wellbeing_status = ? WHERE id = ?').run(
      result.coordinatorSummary,
      JSON.stringify(checkin),
      status,
      callId,
    );

    if (!person) return;

    const stamp = now.toISOString();
    const memory = getMemory(db, person.id);
    if (!memory && person.type === 'guest') {
      const created = guestMemory(person.preferredName);
      db.prepare(
        `INSERT INTO memory (person_id, profile_json, rolling_summary, open_items_json, updated_at)
         VALUES (?, ?, '', '[]', ?)`,
      ).run(person.id, JSON.stringify(created.profile), stamp);
    }
    if (memory || person.type === 'guest') {
      const openItems = mergeOpenItems(
        memory?.openItems ?? [],
        result.openItemsAdd,
        result.openItemsClose,
      );
      db.prepare(
        'UPDATE memory SET rolling_summary = ?, open_items_json = ?, updated_at = ? WHERE person_id = ?',
      ).run(result.rollingSummary, JSON.stringify(openItems), stamp, person.id);
    }

    if (person.type === 'resident') {
      const guardEnd = new Date(now.getTime() + NEXT_CALL_GUARD_MS).toISOString();
      const pending = db
        .prepare<[number, string], { id: number }>(
          "SELECT id FROM scheduled_calls WHERE person_id = ? AND status = 'pending' AND due_at <= ? LIMIT 1",
        )
        .get(person.id, guardEnd);
      if (!pending) {
        const dueAt = localTimeToUtc(
          `${tomorrowIn(now, person.timezone)}T${person.defaultCallTime}`,
          person.timezone,
        );
        if (dueAt) {
          insertScheduledCall(db, {
            personId: person.id,
            dueAt,
            reason: 'Daily check-in',
            source: 'default',
            createdAt: now,
          });
        }
      }
    }
  })();
}
