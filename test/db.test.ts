import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type Database } from '../src/db/database.js';
import { MIGRATIONS, migrate } from '../src/db/schema.js';
import { createCall, endCall, insertAlert, insertTurn, listOpenAlerts } from '../src/db/calls.js';
import { checkVerification, hashVerification } from '../src/db/people.js';

describe('database', () => {
  let db: Database;

  afterEach(() => {
    db.close();
  });

  it('migrates idempotently and records the schema version', () => {
    db = openDatabase(':memory:');
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);

    migrate(db);
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('round-trips a call from creation to end with turns', () => {
    db = openDatabase(':memory:');
    const startedAt = new Date('2027-01-05T15:00:00Z');
    const id = createCall(db, { direction: 'browser', twilioSid: 'CA123', startedAt });
    insertTurn(db, { callId: id, idx: 0, role: 'user', text: 'Hello' });
    endCall(db, id, { endedAt: new Date('2027-01-05T15:01:30Z'), status: 'completed', durationS: 90 });

    const row = db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
    expect(row).toMatchObject({
      twilio_sid: 'CA123',
      direction: 'browser',
      status: 'completed',
      started_at: '2027-01-05T15:00:00.000Z',
      ended_at: '2027-01-05T15:01:30.000Z',
      duration_s: 90,
      person_id: null,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM turns WHERE call_id = ?').get(id)).toEqual({ n: 1 });
  });

  it('enforces foreign keys and unique phone numbers', () => {
    db = openDatabase(':memory:');
    expect(() => insertAlert(db, { personId: 999, level: 'urgent', reason: 'r', quote: 'q' })).toThrow(
      /FOREIGN KEY/,
    );
    expect(() => insertTurn(db, { callId: 999, idx: 0, role: 'user', text: 'x' })).toThrow(
      /FOREIGN KEY/,
    );

    const insert = db.prepare(
      `INSERT INTO people (type, full_name, preferred_name, phone_e164, timezone, default_call_time, created_at)
       VALUES ('guest', 'A', 'A', '+15550100', 'UTC', '09:00', 'now')`,
    );
    insert.run();
    expect(() => insert.run()).toThrow(/UNIQUE/);
  });

  it('lists only open alerts', () => {
    db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO people (type, full_name, preferred_name, timezone, default_call_time, created_at)
       VALUES ('resident', 'A', 'A', 'UTC', '09:00', 'now')`,
    ).run();
    const open = insertAlert(db, { personId: 1, level: 'attention', reason: 'low', quote: 'q' });
    const closed = insertAlert(db, { personId: 1, level: 'urgent', reason: 'fall', quote: 'q' });
    db.prepare("UPDATE alerts SET status = 'resolved' WHERE id = ?").run(closed);

    expect(listOpenAlerts(db).map((a) => a.id)).toEqual([open]);
    expect(listOpenAlerts(db, 2)).toEqual([]);
  });

  it('hashes verification answers with a salt and checks them', () => {
    db = openDatabase(':memory:');
    const hash = hashVerification('1945');
    // Only salt and digest are stored, never the answer (a hex digest can contain '1945' by chance).
    expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);
    expect(hashVerification('1945')).not.toBe(hash);

    db.prepare(
      `INSERT INTO people (type, full_name, preferred_name, timezone, default_call_time, verification_hash, created_at)
       VALUES ('resident', 'A', 'A', 'UTC', '09:00', ?, 'now')`,
    ).run(hash);
    expect(checkVerification(db, 1, '19 45')).toBe(true);
    expect(checkVerification(db, 1, '1946')).toBe(false);
    expect(checkVerification(db, 42, '1945')).toBe(false);
  });
});
