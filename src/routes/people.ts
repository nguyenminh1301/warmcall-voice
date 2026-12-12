import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { getPerson } from '../db/people.js';
import { buildWeeklyReport } from '../reports/weekly.js';

export interface PeopleRouteDeps {
  config: Config;
  db: Database;
  now?: () => Date;
}

/** Checks the bearer header against the admin token in constant time. */
function isAdmin(header: string | undefined, adminToken: string | undefined): boolean {
  if (!adminToken || !header?.startsWith('Bearer ')) {
    return false;
  }
  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(adminToken);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

interface PersonListRow {
  id: number;
  type: 'resident' | 'guest';
  full_name: string;
  preferred_name: string;
  photo: string | null;
  latest_status: 'ok' | 'attention' | 'urgent' | null;
  next_call_at: string | null;
}

/**
 * Registers the people list and the weekly report. Fictional residents are
 * public; guests are visible only with the admin bearer and otherwise look
 * like an unknown id.
 */
export function registerPeopleRoutes(app: FastifyInstance, deps: PeopleRouteDeps): void {
  const { config, db } = deps;
  const now = deps.now ?? (() => new Date());

  app.get('/api/people', (request) => {
    const admin = isAdmin(request.headers.authorization, config.ADMIN_TOKEN);
    const rows = db
      .prepare<[], PersonListRow>(
        `SELECT p.id, p.type, p.full_name, p.preferred_name, p.photo,
           (SELECT c.wellbeing_status FROM calls c
              WHERE c.person_id = p.id AND c.wellbeing_status IS NOT NULL
              ORDER BY c.started_at DESC, c.id DESC LIMIT 1) AS latest_status,
           (SELECT MIN(s.due_at) FROM scheduled_calls s
              WHERE s.person_id = p.id AND s.status = 'pending') AS next_call_at
         FROM people p ORDER BY p.id`,
      )
      .all();
    return rows
      .filter((row) => row.type === 'resident' || admin)
      .map((row) => ({
        id: row.id,
        preferredName: row.preferred_name,
        fullName: row.full_name,
        type: row.type,
        photo: row.photo,
        latestStatus: row.latest_status,
        nextCallAt: row.next_call_at,
      }));
  });

  app.get<{ Params: { id: string } }>('/api/people/:id/weekly-report', (request, reply) => {
    const notFound = () => reply.code(404).send({ error: 'not found' });
    if (!/^\d+$/.test(request.params.id)) {
      return notFound();
    }
    const id = Number(request.params.id);
    const person = getPerson(db, id);
    if (!person) {
      return notFound();
    }
    if (person.type === 'guest' && !isAdmin(request.headers.authorization, config.ADMIN_TOKEN)) {
      return notFound();
    }
    return buildWeeklyReport(db, id, now());
  });
}
