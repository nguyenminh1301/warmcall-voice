import type { FastifyInstance } from 'fastify';
import type { AdminAuth } from '../api/admin-auth.js';
import { listAlerts, listCalls, maskPhone } from '../api/queries.js';
import { buildSchedule } from '../api/schedule.js';
import type { OutboundGate } from '../calls/spend-guard.js';
import type { Config } from '../config.js';
import { insertScheduledCall } from '../db/calls.js';
import type { Database } from '../db/database.js';
import { getMemory, getPerson } from '../db/people.js';
import type {
  CallNowResponse,
  PersonDetailResponse,
  PersonMemory,
  PersonNote,
} from '../shared/api-types.js';

export interface PeopleDetailDeps {
  config: Config;
  /** Budget guard; outbound calls are refused while it is paused. */
  guard: OutboundGate;
  db: Database;
  auth: AdminAuth;
  now?: () => Date;
}

const ID = /^[1-9]\d*$/;
const MAX_SUMMARY = 4000;
const MAX_ITEMS = 20;
const MAX_ITEM_LENGTH = 300;

/** Person detail, memory edits and "Call now". Guests are visible to admins only. */
export function registerPeopleDetailRoutes(app: FastifyInstance, deps: PeopleDetailDeps): void {
  const { db, auth, guard } = deps;
  const now = deps.now ?? (() => new Date());

  app.get<{ Params: { id: string } }>('/api/people/:id', (request, reply) => {
    const person = ID.test(request.params.id) ? getPerson(db, Number(request.params.id)) : undefined;
    const admin = auth.isAdmin(request);
    if (!person || (person.type === 'guest' && !admin)) {
      return reply.code(404).send({ error: 'not found' });
    }
    const stored = getMemory(db, person.id);
    const memory: PersonMemory = {
      profile: (stored?.profile ?? {}) as unknown as Record<string, unknown>,
      rollingSummary: stored?.rollingSummary ?? '',
      openItems: stored?.openItems ?? [],
    };
    const notes = db
      .prepare<[number], { id: number; text: string; created_at: string; call_id: number | null }>(
        'SELECT id, text, created_at, call_id FROM notes WHERE person_id = ? ORDER BY created_at DESC, id DESC LIMIT 20',
      )
      .all(person.id)
      .map((note): PersonNote => ({
        id: note.id,
        text: note.text,
        createdAt: note.created_at,
        callId: note.call_id,
      }));
    const viewer = { admin };
    const response: PersonDetailResponse = {
      person: {
        id: person.id,
        type: person.type,
        preferredName: person.preferredName,
        fullName: person.fullName,
        photo: person.photo,
        maskedPhone: maskPhone(person.phoneE164),
      },
      memory,
      notes,
      nextCalls: buildSchedule(db, now(), 7, viewer, person.id).slice(0, 5),
      recentCalls: listCalls(db, { personId: person.id, limit: 10 }, viewer),
      alerts: listAlerts(db, { personId: person.id, limit: 20 }, viewer),
    };
    return response;
  });

  app.put<{ Params: { id: string } }>('/api/people/:id/memory', (request, reply) => {
    if (!auth.require(request, reply)) return reply;
    const body = (request.body ?? {}) as { rollingSummary?: unknown; openItems?: unknown };
    const { rollingSummary, openItems } = body;
    if (rollingSummary !== undefined && (typeof rollingSummary !== 'string' || rollingSummary.length > MAX_SUMMARY)) {
      return reply.code(400).send({ error: 'invalid rollingSummary' });
    }
    if (
      openItems !== undefined &&
      (!Array.isArray(openItems) ||
        openItems.length > MAX_ITEMS ||
        openItems.some((item) => typeof item !== 'string' || item.length > MAX_ITEM_LENGTH))
    ) {
      return reply.code(400).send({ error: 'invalid openItems' });
    }
    const id = ID.test(request.params.id) ? Number(request.params.id) : undefined;
    const current = id === undefined ? undefined : getMemory(db, id);
    if (id === undefined || !current) return reply.code(404).send({ error: 'not found' });

    db.prepare(
      'UPDATE memory SET rolling_summary = ?, open_items_json = ?, updated_at = ? WHERE person_id = ?',
    ).run(
      typeof rollingSummary === 'string' ? rollingSummary : current.rollingSummary,
      JSON.stringify(Array.isArray(openItems) ? (openItems as string[]) : current.openItems),
      now().toISOString(),
      id,
    );
    const updated = getMemory(db, id);
    const memory: PersonMemory = {
      profile: (updated?.profile ?? {}) as unknown as Record<string, unknown>,
      rollingSummary: updated?.rollingSummary ?? '',
      openItems: updated?.openItems ?? [],
    };
    return memory;
  });

  app.post<{ Params: { id: string } }>('/api/people/:id/call-now', async (request, reply) => {
    if (!auth.require(request, reply)) return reply;
    const person = ID.test(request.params.id) ? getPerson(db, Number(request.params.id)) : undefined;
    if (!person || person.type !== 'resident') return reply.code(404).send({ error: 'not found' });
    if (!person.phoneE164) return reply.code(422).send({ error: 'no_phone' });
    if (!(await guard.outboundAllowed())) return reply.code(409).send({ error: 'callbacks_paused' });
    const at = now();
    const scheduledCallId = insertScheduledCall(db, {
      personId: person.id,
      dueAt: at,
      reason: 'Check-in started from the dashboard',
      source: 'manual',
      createdAt: at,
    });
    const response: CallNowResponse = { scheduledCallId };
    return reply.code(201).send(response);
  });
}
