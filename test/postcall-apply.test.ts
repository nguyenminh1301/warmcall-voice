import { describe, expect, it } from 'vitest';
import { createCall, endCall, insertAlert, insertScheduledCall, insertTurn } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { getMemory } from '../src/db/people.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { applyPostCall, sameOpenItem } from '../src/postcall/apply.js';
import type { PostCall } from '../src/postcall/extraction.js';
import { VALID } from './postcall-fixtures.js';

const NOW = new Date('2030-06-10T15:00:00Z');
const result = (over: Partial<PostCall> = {}): PostCall => ({ ...(VALID as PostCall), ...over });

function setup() {
  const db = openDatabase(':memory:');
  seedIfEmpty(db, { now: NOW });
  const person = db
    .prepare<[], { id: number; timezone: string; default_call_time: string }>(
      "SELECT id, timezone, default_call_time FROM people WHERE preferred_name = 'Margaret'",
    )
    .get()!;
  return { db, person };
}

function newCall(db: Database, personId: number | undefined): number {
  const callId = createCall(db, { personId, direction: 'text', startedAt: NOW });
  insertTurn(db, { callId, idx: 0, role: 'user', text: 'hello' });
  endCall(db, callId, { endedAt: NOW, status: 'completed' });
  return callId;
}

const alerts = (db: Database, callId: number) =>
  db
    .prepare<[number], { level: string; quote: string }>(
      'SELECT level, quote FROM alerts WHERE call_id = ? ORDER BY id',
    )
    .all(callId);

describe('applyPostCall', () => {
  it('stores summary, check-in fields and an ok status', () => {
    const { db, person } = setup();
    const callId = newCall(db, person.id);
    applyPostCall(db, callId, result(), NOW);
    const row = db
      .prepare<[number], { summary: string; checkin_json: string; wellbeing_status: string }>(
        'SELECT summary, checkin_json, wellbeing_status FROM calls WHERE id = ?',
      )
      .get(callId)!;
    expect(row.summary).toBe(VALID.coordinatorSummary);
    expect(row.wellbeing_status).toBe('ok');
    expect(JSON.parse(row.checkin_json)).toMatchObject({
      mood: 4,
      sleep: 'slept well',
      pain: { location: 'knee', severity: 3 },
      medicationTaken: 'yes',
    });
  });

  it('uses the highest level of new concerns for the status', () => {
    const { db, person } = setup();
    const callId = newCall(db, person.id);
    applyPostCall(
      db,
      callId,
      result({
        concerns: [
          { level: 'attention', reason: 'sad', quote: 'I feel low' },
          { level: 'urgent', reason: 'fall', quote: 'I fell down' },
        ],
      }),
      NOW,
    );
    expect(alerts(db, callId)).toHaveLength(2);
    const status = db
      .prepare<[number], { wellbeing_status: string }>('SELECT wellbeing_status FROM calls WHERE id = ?')
      .get(callId);
    expect(status?.wellbeing_status).toBe('urgent');
  });

  it('does not duplicate a concern already flagged during the call, but counts it in the status', () => {
    const { db, person } = setup();
    const callId = newCall(db, person.id);
    insertAlert(db, {
      personId: person.id,
      callId,
      level: 'urgent',
      reason: 'fall',
      quote: 'I  fell down',
    });
    applyPostCall(
      db,
      callId,
      result({ concerns: [{ level: 'attention', reason: 'fell', quote: 'i fell DOWN' }] }),
      NOW,
    );
    expect(alerts(db, callId)).toHaveLength(1);
    const status = db
      .prepare<[number], { wellbeing_status: string }>('SELECT wellbeing_status FROM calls WHERE id = ?')
      .get(callId);
    expect(status?.wellbeing_status).toBe('urgent');
  });

  describe('requests for a person', () => {
    const wantsPerson = {
      level: 'attention' as const,
      reason: 'Caller repeatedly asked for a real person',
      quote: 'I want a real person',
    };
    const real = { level: 'urgent' as const, reason: 'Chest pain', quote: 'my chest hurts' };

    it('skips a concern that only asks for a person when a handoff was requested', () => {
      const { db, person } = setup();
      const callId = newCall(db, person.id);
      db.prepare("UPDATE calls SET handoff_status = 'requested' WHERE id = ?").run(callId);
      applyPostCall(db, callId, result({ concerns: [wantsPerson, real] }), NOW);
      expect(alerts(db, callId).map((alert) => alert.quote)).toEqual(['my chest hurts']);
    });

    it('keeps the concern when the call has no handoff', () => {
      const { db, person } = setup();
      const callId = newCall(db, person.id);
      applyPostCall(db, callId, result({ concerns: [wantsPerson] }), NOW);
      expect(alerts(db, callId)).toHaveLength(1);
    });

    it('keeps a concern that mixes a person request with a real symptom', () => {
      const { db, person } = setup();
      const callId = newCall(db, person.id);
      db.prepare("UPDATE calls SET handoff_status = 'requested' WHERE id = ?").run(callId);
      const mixed = { level: 'urgent' as const, reason: 'Asked for a real person because of chest pain', quote: 'get me a real person, my chest hurts' };
      applyPostCall(db, callId, result({ concerns: [mixed] }), NOW);
      expect(alerts(db, callId)).toHaveLength(1);
    });
  });

  it('closes only exactly matching open items, adds new ones and caps at 8 newest', () => {
    const { db, person } = setup();
    db.prepare('UPDATE memory SET open_items_json = ? WHERE person_id = ?').run(
      JSON.stringify(['a', 'b', 'c']),
      person.id,
    );
    const callId = newCall(db, person.id);
    applyPostCall(
      db,
      callId,
      result({ openItemsClose: ['b', 'C', 'not there'], openItemsAdd: ['d', 'a', 'e'] }),
      NOW,
    );
    expect(getMemory(db, person.id)?.openItems).toEqual(['a', 'c', 'd', 'e']);
    expect(getMemory(db, person.id)?.rollingSummary).toBe(VALID.rollingSummary);

    const next = newCall(db, person.id);
    const many = Array.from({ length: 10 }, (_, i) => `item ${i}`);
    applyPostCall(db, next, result({ openItemsAdd: many }), NOW);
    expect(getMemory(db, person.id)?.openItems).toEqual(many.slice(2));
  });

  it('creates memory for a guest and never schedules a default call', () => {
    const { db } = setup();
    const guest = createGuest(db, { phoneE164: '+12025550123', now: NOW });
    db.prepare("UPDATE people SET preferred_name = 'Sam' WHERE id = ?").run(guest.id);
    const callId = newCall(db, guest.id);
    applyPostCall(db, callId, result(), NOW);
    const memory = getMemory(db, guest.id);
    expect(memory?.rollingSummary).toBe(VALID.rollingSummary);
    expect(memory?.openItems).toEqual(['Lily visiting Friday']);
    expect(memory?.profile.preferredName).toBe('Sam');
    const scheduled = db
      .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM scheduled_calls WHERE person_id = ?')
      .get(guest.id);
    expect(scheduled?.n).toBe(0);
  });

  it('schedules the next default call at the local call time once', () => {
    const { db, person } = setup();
    db.prepare("DELETE FROM scheduled_calls WHERE person_id = ?").run(person.id);
    db.prepare("UPDATE people SET timezone = 'America/New_York', default_call_time = '10:00' WHERE id = ?").run(
      person.id,
    );
    const first = newCall(db, person.id);
    applyPostCall(db, first, result(), NOW);
    const second = newCall(db, person.id);
    applyPostCall(db, second, result(), NOW);
    const rows = db
      .prepare<[number], { due_at: string; source: string; status: string }>(
        'SELECT due_at, source, status FROM scheduled_calls WHERE person_id = ?',
      )
      .all(person.id);
    // 10:00 on June 11 in New York (UTC-4).
    expect(rows).toEqual([{ due_at: '2030-06-11T14:00:00.000Z', source: 'default', status: 'pending' }]);
  });

  it('does not add a default call when one is pending within 36 hours', () => {
    const { db, person } = setup();
    db.prepare('DELETE FROM scheduled_calls WHERE person_id = ?').run(person.id);
    insertScheduledCall(db, {
      personId: person.id,
      dueAt: new Date(NOW.getTime() + 20 * 3600 * 1000),
      reason: 'x',
      source: 'agent',
    });
    applyPostCall(db, newCall(db, person.id), result(), NOW);
    const count = db
      .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM scheduled_calls WHERE person_id = ?')
      .get(person.id);
    expect(count?.n).toBe(1);
  });
});

describe('sameOpenItem', () => {
  it.each([
    ['Tomato seedlings need moving outside once the weather warms', 'Tomato seedlings to move outside once the weather warms', true],
    ['Daughter Susan visiting on Saturday', "Susan's visit on Saturday", true],
    ['Ask about knee pain', 'Ask about the knee surgery date', false],
    ['Granddaughter Lily visiting on Friday', 'Lily (granddaughter) visiting Friday', true],
    ['Knee pain for 3 days', 'Medication refill due Monday', false],
  ])('%j vs %j -> %s', (a, b, expected) => {
    expect(sameOpenItem(a, b)).toBe(expected);
  });
});

