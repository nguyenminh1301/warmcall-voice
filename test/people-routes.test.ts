import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { insertScheduledCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { createGuest } from '../src/db/guests.js';
import { seedIfEmpty } from '../src/db/seed.js';

const ADMIN_TOKEN = 'admin-secret-value';

describe('people routes', () => {
  let app: FastifyInstance;
  let db: Database;
  let guestId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    guestId = createGuest(db, { now: new Date() }).id;
    app = buildApp({ config: loadConfig({ ADMIN_TOKEN }), db });
  });

  afterEach(async () => {
    await app.close();
    db.close();
  });

  const admin = { authorization: `Bearer ${ADMIN_TOKEN}` };

  it('lists the residents with latest status and next call', async () => {
    const walter = db.prepare<[], { id: number }>("SELECT id FROM people WHERE full_name = 'Walter Kim'").get();
    const due = new Date('2030-01-01T15:00:00Z');
    insertScheduledCall(db, { personId: walter?.id as number, dueAt: due, reason: 'Check-in', source: 'default' });

    const response = await app.inject({ method: 'GET', url: '/api/people', headers: admin });
    expect(response.statusCode).toBe(200);
    const people = response.json<
      { id: number; fullName: string; type: string; latestStatus: string | null; nextCallAt: string | null }[]
    >();
    expect(people.filter((person) => person.type === 'resident')).toHaveLength(6);
    expect(JSON.stringify(people)).not.toContain('phone');
    const entry = people.find((person) => person.fullName === 'Walter Kim');
    expect(entry).toMatchObject({ latestStatus: 'attention', nextCallAt: due.toISOString() });
    expect(people.find((person) => person.fullName === 'Margaret Ellis')?.nextCallAt).toBeNull();
  });

  it('refuses the list without a valid admin key and includes guests for admins', async () => {
    const wrong = await app.inject({
      method: 'GET',
      url: '/api/people',
      headers: { authorization: 'Bearer wrong-token-value!' },
    });
    expect(wrong.statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/people' })).statusCode).toBe(401);

    const withAdmin = await app.inject({ method: 'GET', url: '/api/people', headers: admin });
    const people = withAdmin.json<{ id: number }[]>();
    expect(people).toHaveLength(7);
    expect(people.some((person) => person.id === guestId)).toBe(true);
  });

  it('returns the weekly report of a resident to admins', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/people/1/weekly-report', headers: admin });
    expect(response.statusCode).toBe(200);
    const report = response.json<{ person: { id: number; type: string }; days: unknown[] }>();
    expect(report.person).toMatchObject({ id: 1, type: 'resident' });
    expect(report.days).toHaveLength(7);
  });

  it('refuses a report without the admin key and shows a guest report with it', async () => {
    const url = `/api/people/${guestId}/weekly-report`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer wrong' } })).statusCode,
    ).toBe(401);
    const allowed = await app.inject({ method: 'GET', url, headers: admin });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json<{ person: { type: string } }>().person.type).toBe('guest');
  });

  it('returns 404 for unknown or malformed ids', async () => {
    for (const id of ['9999', 'abc', '1.5', '-1']) {
      const response = await app.inject({ method: 'GET', url: `/api/people/${id}/weekly-report`, headers: admin });
      expect(response.statusCode).toBe(404);
    }
  });
});
