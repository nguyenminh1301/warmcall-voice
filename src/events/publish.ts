import { callAudience, getAlertItem, getCallSummary, toToolItem } from '../api/queries.js';
import type { Database } from '../db/database.js';
import type { EventName, EventPayloads, TurnItem } from '../shared/api-types.js';
import { attachBus, busOf, type EventBus } from './bus.js';

/** Publishes a call event; guest calls are redacted for subscribers without access. */
export function publishCallEvent<K extends Exclude<EventName, 'alert.created' | 'handoff.ringing'>>(
  db: Database,
  event: K,
  callId: number,
  full: EventPayloads[K],
  redacted: EventPayloads[K] | null = full,
): void {
  const bus = busOf(db);
  if (!bus) return;
  const audience = callAudience(db, callId);
  bus.publish({ event, callId, guest: audience.guest, viewKey: audience.viewKey, full, redacted });
}

export function publishCallStarted(db: Database, callId: number): void {
  const call = getCallSummary(db, callId, { admin: false });
  if (!call) return;
  publishCallEvent(db, 'call.started', callId, { callId, call });
}

export function publishCallEnded(db: Database, callId: number, status: string): void {
  publishCallEvent(db, 'call.ended', callId, { callId, status });
}

/** A finished turn. Guests' text only goes to admins and the call's own view key. */
export function publishTurn(db: Database, callId: number, turn: TurnItem): void {
  publishCallEvent(db, 'call.turn', callId, { callId, turn }, { callId });
  if (turn.interrupted) {
    publishCallEvent(db, 'call.interrupt', callId, { callId, idx: turn.idx });
  }
}

/** Handoff alerts for the coordinator softphone: admin only. */
export function publishHandoffRinging(
  db: Database,
  callId: number,
  reason: string,
  summary: string,
): void {
  busOf(db)?.publish({
    event: 'handoff.ringing',
    callId,
    guest: true,
    viewKey: null,
    full: { callId, reason, summary },
    redacted: null,
  });
}

/** Connects a bus to a database: alert and tool-event inserts publish themselves. */
export function installEventBus(db: Database, bus: EventBus): void {
  attachBus(db, bus, {
    alertInserted: (id) => {
      const alert = getAlertItem(db, id);
      if (!alert) return;
      const guest = alert.person.type === 'guest';
      bus.publish({
        event: 'alert.created',
        callId: alert.callId ?? 0,
        guest,
        viewKey: null,
        full: { callId: alert.callId ?? 0, alert },
        redacted: null,
      });
    },
    toolEventInserted: (id) => {
      const row = db
        .prepare<
          [number],
          { call_id: number; name: string; input_json: string; output_json: string; created_at: string }
        >('SELECT call_id, name, input_json, output_json, created_at FROM tool_events WHERE id = ?')
        .get(id);
      if (!row) return;
      publishCallEvent(db, 'call.tool', row.call_id, { callId: row.call_id, tool: toToolItem(row) }, {
        callId: row.call_id,
      });
    },
  });
}
