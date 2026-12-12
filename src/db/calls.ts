import { runDbHook } from '../events/bus.js';
import type { Database } from './database.js';

export type CallDirection = 'inbound' | 'outbound' | 'browser' | 'text';

export function createCall(
  db: Database,
  input: {
    personId?: number | null;
    direction: CallDirection;
    twilioSid?: string | null;
    /** The scheduled call this outbound call fulfils, when there is one. */
    scheduledCallId?: number | null;
    /** `text` for the fake relay and scenarios; defaults to `voice`. */
    channel?: 'voice' | 'text';
    /** Unguessable key that lets a browser guest read this call. */
    viewKey?: string | null;
    startedAt: Date;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO calls (twilio_sid, person_id, direction, status, started_at, scheduled_call_id, channel, view_key)
       VALUES (?, ?, ?, 'in_progress', ?, ?, ?, ?)`,
    )
    .run(
      input.twilioSid ?? null,
      input.personId ?? null,
      input.direction,
      input.startedAt.toISOString(),
      input.scheduledCallId ?? null,
      input.channel ?? 'voice',
      input.viewKey ?? null,
    );
  return Number(result.lastInsertRowid);
}

export function endCall(
  db: Database,
  id: number,
  input: { endedAt: Date; status: string; durationS?: number },
): void {
  db.prepare('UPDATE calls SET ended_at = ?, status = ?, duration_s = ? WHERE id = ?').run(
    input.endedAt.toISOString(),
    input.status,
    input.durationS ?? null,
    id,
  );
}

export interface TurnInput {
  callId: number;
  idx: number;
  role: 'user' | 'assistant';
  text: string;
  spokenText?: string | null;
  interrupted?: boolean;
  provider?: string | null;
  model?: string | null;
  ttftMs?: number | null;
  totalMs?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  hedged?: boolean;
  fallback?: boolean;
  createdAt?: Date;
}

const iso = (date?: Date): string => (date ?? new Date()).toISOString();

export function insertTurn(db: Database, turn: TurnInput): number {
  const result = db
    .prepare(
      `INSERT INTO turns (call_id, idx, role, text, spoken_text, interrupted, provider, model,
         ttft_ms, total_ms, input_tokens, output_tokens, hedged, fallback, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      turn.callId,
      turn.idx,
      turn.role,
      turn.text,
      turn.spokenText ?? null,
      turn.interrupted ? 1 : 0,
      turn.provider ?? null,
      turn.model ?? null,
      turn.ttftMs ?? null,
      turn.totalMs ?? null,
      turn.inputTokens ?? null,
      turn.outputTokens ?? null,
      turn.hedged ? 1 : 0,
      turn.fallback ? 1 : 0,
      iso(turn.createdAt),
    );
  return Number(result.lastInsertRowid);
}

export function insertToolEvent(
  db: Database,
  event: { callId: number; name: string; input: unknown; output: unknown; createdAt?: Date },
): number {
  const result = db
    .prepare(
      'INSERT INTO tool_events (call_id, name, input_json, output_json, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(
      event.callId,
      event.name,
      JSON.stringify(event.input ?? null),
      JSON.stringify(event.output ?? null),
      iso(event.createdAt),
    );
  const id = Number(result.lastInsertRowid);
  runDbHook(db, 'toolEventInserted', id);
  return id;
}

export function insertNote(
  db: Database,
  note: { personId: number; callId?: number | null; text: string; createdAt?: Date },
): number {
  const result = db
    .prepare('INSERT INTO notes (person_id, call_id, text, created_at) VALUES (?, ?, ?, ?)')
    .run(note.personId, note.callId ?? null, note.text, iso(note.createdAt));
  return Number(result.lastInsertRowid);
}

export type AlertLevel = 'attention' | 'urgent';

export interface Alert {
  id: number;
  personId: number;
  callId: number | null;
  level: AlertLevel;
  reason: string;
  quote: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export function insertAlert(
  db: Database,
  alert: {
    personId: number;
    callId?: number | null;
    level: AlertLevel;
    reason: string;
    quote: string;
    createdAt?: Date;
  },
): number {
  const result = db
    .prepare(
      'INSERT INTO alerts (person_id, call_id, level, reason, quote, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      alert.personId,
      alert.callId ?? null,
      alert.level,
      alert.reason,
      alert.quote,
      iso(alert.createdAt),
    );
  const id = Number(result.lastInsertRowid);
  runDbHook(db, 'alertInserted', id);
  return id;
}

export type ScheduledCallSource = 'default' | 'agent' | 'judge' | 'manual';

export function insertScheduledCall(
  db: Database,
  call: {
    personId: number;
    dueAt: Date;
    reason: string;
    source: ScheduledCallSource;
    createdAt?: Date;
  },
): number {
  const result = db
    .prepare(
      'INSERT INTO scheduled_calls (person_id, due_at, reason, source, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(call.personId, call.dueAt.toISOString(), call.reason, call.source, iso(call.createdAt));
  return Number(result.lastInsertRowid);
}

export interface LlmUsageInput {
  callId?: number | null;
  taskClass: string;
  provider: string;
  model: string;
  ttftMs?: number | null;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  hedged: boolean;
  fallback: boolean;
  error?: string | null;
  createdAt?: Date;
}

export function insertLlmUsage(db: Database, usage: LlmUsageInput): number {
  const result = db
    .prepare(
      `INSERT INTO llm_usage (call_id, task_class, provider, model, ttft_ms, total_ms,
         input_tokens, output_tokens, cost_usd, hedged, fallback, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      usage.callId ?? null,
      usage.taskClass,
      usage.provider,
      usage.model,
      usage.ttftMs ?? null,
      usage.totalMs,
      usage.inputTokens,
      usage.outputTokens,
      usage.costUsd,
      usage.hedged ? 1 : 0,
      usage.fallback ? 1 : 0,
      usage.error ?? null,
      iso(usage.createdAt),
    );
  return Number(result.lastInsertRowid);
}

interface AlertRow {
  id: number;
  person_id: number;
  call_id: number | null;
  level: AlertLevel;
  reason: string;
  quote: string;
  status: 'open' | 'resolved';
  created_at: string;
}

/** Open alerts, newest first; optionally limited to one person. */
export function listOpenAlerts(db: Database, personId?: number): Alert[] {
  const rows =
    personId === undefined
      ? db
          .prepare<[], AlertRow>(
            "SELECT * FROM alerts WHERE status = 'open' ORDER BY created_at DESC, id DESC",
          )
          .all()
      : db
          .prepare<[number], AlertRow>(
            "SELECT * FROM alerts WHERE status = 'open' AND person_id = ? ORDER BY created_at DESC, id DESC",
          )
          .all(personId);
  return rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    callId: row.call_id,
    level: row.level,
    reason: row.reason,
    quote: row.quote,
    status: row.status,
    createdAt: row.created_at,
  }));
}
