import type { Database } from '../db/database.js';
import type {
  AlertItem,
  AlertKind,
  AlertStatus,
  CallChannel,
  CallDetailResponse,
  CallDirection,
  CallLlmUsage,
  CallSummary,
  HandoffReasonCode,
  HandoffStatus,
  HourlyTtft,
  PersonType,
  RecentLlmRequest,
  ToolItem,
  TurnItem,
  WellbeingStatus,
} from '../shared/api-types.js';

/** What the requester may read: admins see everything, others no guest text. */
export interface Viewer {
  admin: boolean;
  /** View key presented by a browser guest, grants that one call. */
  viewKey?: string | null | undefined;
}

/** Masks a phone number down to its last two digits, for example `•• 23`. */
export function maskPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const digits = e164.replace(/\D/g, '');
  return digits.length >= 2 ? `•• ${digits.slice(-2)}` : '••';
}

const parseJson = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

export function startOfUtcDay(now: Date): string {
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

function wellbeing(value: string | null): WellbeingStatus | null {
  if (value === null) return null;
  return value === 'attention' ? 'concern' : (value as WellbeingStatus);
}

// ---- calls ----

interface CallRow {
  id: number;
  person_id: number | null;
  direction: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  summary: string | null;
  wellbeing_status: string | null;
  view_key: string | null;
  checkin_json: string | null;
  handoff_status: HandoffStatus | null;
  handoff_reason_code: HandoffReasonCode | null;
  person_type: PersonType | null;
  preferred_name: string | null;
  phone_e164: string | null;
  turn_count: number;
}

const CALL_SELECT = `
  SELECT c.id, c.person_id, c.direction, c.status, c.started_at, c.ended_at, c.duration_s,
         c.summary, c.wellbeing_status, c.view_key, c.checkin_json, c.handoff_status, c.handoff_reason_code,
         p.type AS person_type, p.preferred_name, p.phone_e164,
         (SELECT COUNT(*) FROM turns t WHERE t.call_id = c.id) AS turn_count
  FROM calls c LEFT JOIN people p ON p.id = c.person_id`;

function callDirection(direction: string): { direction: CallDirection; channel: CallChannel } {
  if (direction === 'outbound') return { direction: 'outbound', channel: 'phone' };
  if (direction === 'browser') return { direction: 'inbound', channel: 'browser' };
  return { direction: 'inbound', channel: 'phone' };
}

/** A call row without a person is treated like a guest. */
const isGuestRow = (row: CallRow): boolean => row.person_type !== 'resident';

function canReadGuestCall(row: CallRow, viewer: Viewer): boolean {
  return viewer.admin || (row.view_key !== null && viewer.viewKey === row.view_key);
}

function toCallSummary(row: CallRow, viewer: Viewer): CallSummary {
  const guest = isGuestRow(row);
  return {
    id: row.id,
    personId: row.person_id,
    personName: guest
      ? row.preferred_name && row.preferred_name !== '' ? row.preferred_name : 'Guest'
      : (row.preferred_name as string),
    personType: guest ? 'guest' : 'resident',
    maskedPhone: maskPhone(row.phone_e164),
    ...callDirection(row.direction),
    status: row.status,
    wellbeingStatus: wellbeing(row.wellbeing_status),
    startedAt: row.started_at,
    durationS: row.duration_s,
    summary: guest && !canReadGuestCall(row, viewer) ? null : row.summary,
    turns: row.turn_count,
    live: row.status === 'in_progress' && row.ended_at === null,
    handoffStatus: row.handoff_status,
    handoffReasonCode: row.handoff_reason_code,
  };
}

export function getCallSummary(db: Database, id: number, viewer: Viewer): CallSummary | undefined {
  const row = db.prepare<[number], CallRow>(`${CALL_SELECT} WHERE c.id = ?`).get(id);
  return row ? toCallSummary(row, viewer) : undefined;
}

export interface CallFilter {
  status?: string | undefined;
  personId?: number | undefined;
  limit?: number | undefined;
  viewKey?: string | undefined;
}

const MISSED = ['no-answer', 'busy', 'canceled'];

export function listCalls(db: Database, filter: CallFilter, viewer: Viewer): CallSummary[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filter.status === 'live') {
    where.push("c.status = 'in_progress' AND c.ended_at IS NULL");
  } else if (filter.status === 'missed') {
    where.push(`c.status IN (${MISSED.map(() => '?').join(',')})`);
    args.push(...MISSED);
  } else if (filter.status) {
    where.push('c.status = ?');
    args.push(filter.status);
  }
  if (filter.personId !== undefined) {
    where.push('c.person_id = ?');
    args.push(filter.personId);
  }
  if (filter.viewKey !== undefined) {
    where.push('c.view_key = ?');
    args.push(filter.viewKey);
  }
  if (!viewer.admin) {
    // A non-admin only ever sees their own call; without a view key they see none.
    if (viewer.viewKey === null || viewer.viewKey === undefined) return [];
    where.push('c.view_key = ?');
    args.push(viewer.viewKey);
  }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  args.push(limit);
  const sql = `${CALL_SELECT} ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY c.started_at DESC, c.id DESC LIMIT ?`;
  return db
    .prepare<(string | number)[], CallRow>(sql)
    .all(...args)
    .map((row) => toCallSummary(row, viewer));
}

interface TurnRow {
  idx: number;
  role: 'user' | 'assistant';
  text: string;
  spoken_text: string | null;
  interrupted: number;
  provider: string | null;
  model: string | null;
  ttft_ms: number | null;
  total_ms: number | null;
  hedged: number;
  fallback: number;
  created_at: string;
}

export function toTurnItem(row: TurnRow): TurnItem {
  return {
    idx: row.idx,
    role: row.role === 'user' ? 'caller' : 'agent',
    text: row.text,
    spokenText: row.spoken_text,
    interrupted: row.interrupted === 1,
    provider: row.provider,
    model: row.model,
    ttftMs: row.ttft_ms,
    totalMs: row.total_ms,
    hedged: row.hedged === 1,
    fallback: row.fallback === 1,
    at: row.created_at,
  };
}

/** Why a call detail cannot be returned. */
export type CallDetailResult =
  | { ok: true; detail: CallDetailResponse }
  | { ok: false; reason: 'not_found' };

/** Calls need an admin or the call's own view key (resident calls too); otherwise they look absent. */
export function getCallDetail(db: Database, id: number, viewer: Viewer): CallDetailResult {
  const row = db.prepare<[number], CallRow>(`${CALL_SELECT} WHERE c.id = ?`).get(id);
  if (!row || !canReadGuestCall(row, viewer)) {
    return { ok: false, reason: 'not_found' };
  }
  const turns = db
    .prepare<[number], TurnRow>('SELECT * FROM turns WHERE call_id = ? ORDER BY idx, id')
    .all(id)
    .map(toTurnItem);
  const tools = db
    .prepare<[number], { name: string; input_json: string; output_json: string; created_at: string }>(
      'SELECT name, input_json, output_json, created_at FROM tool_events WHERE call_id = ? ORDER BY id',
    )
    .all(id)
    .map((tool) => toToolItem(tool));
  const llm = db
    .prepare<
      [number],
      {
        provider: string;
        model: string;
        ttft_ms: number | null;
        total_ms: number | null;
        cost_usd: number | null;
        hedged: number;
        fallback: number;
        error: string | null;
      }
    >('SELECT * FROM llm_usage WHERE call_id = ? ORDER BY id')
    .all(id)
    .map(
      (usage): CallLlmUsage => ({
        provider: usage.provider,
        model: usage.model,
        ttftMs: usage.ttft_ms,
        totalMs: usage.total_ms,
        costUsd: usage.cost_usd,
        hedged: usage.hedged === 1,
        fallback: usage.fallback === 1,
        error: usage.error,
      }),
    );
  return {
    ok: true,
    detail: {
      call: toCallSummary(row, viewer),
      turns,
      tools,
      checkin: parseJson(row.checkin_json),
      llm,
    },
  };
}

export function toToolItem(row: {
  name: string;
  input_json: string;
  output_json: string;
  created_at: string;
}): ToolItem {
  return {
    name: row.name,
    // The tool logger already stores a redacted answer; this keeps the guarantee at the API edge.
    input: row.name === 'verify_identity' ? { answer: '[redacted]' } : parseJson(row.input_json),
    output: parseJson(row.output_json),
    at: row.created_at,
  };
}

export interface CallAudience {
  guest: boolean;
  viewKey: string | null;
}

/** Whether a call's content is private, and its view key. */
export function callAudience(db: Database, callId: number): CallAudience {
  const row = db
    .prepare<[number], { view_key: string | null; person_type: string | null }>(
      `SELECT c.view_key, p.type AS person_type FROM calls c
       LEFT JOIN people p ON p.id = c.person_id WHERE c.id = ?`,
    )
    .get(callId);
  return { guest: row?.person_type !== 'resident', viewKey: row?.view_key ?? null };
}

// ---- alerts ----

interface AlertRow {
  id: number;
  level: 'attention' | 'urgent';
  reason: string;
  quote: string;
  status: AlertStatus;
  created_at: string;
  call_id: number | null;
  owner: string | null;
  kind: AlertKind;
  person_id: number;
  preferred_name: string;
  person_type: PersonType;
}

const ALERT_SELECT = `
  SELECT a.id, a.level, a.reason, a.quote, a.status, a.created_at, a.call_id, a.owner, a.kind,
         p.id AS person_id, p.preferred_name, p.type AS person_type
  FROM alerts a JOIN people p ON p.id = a.person_id`;

function toAlertItem(row: AlertRow): AlertItem {
  return {
    id: row.id,
    level: row.level === 'attention' ? 'warning' : 'urgent',
    reason: row.reason,
    quote: row.quote === '' ? null : row.quote,
    status: row.status,
    createdAt: row.created_at,
    person: { id: row.person_id, preferredName: row.preferred_name, type: row.person_type },
    callId: row.call_id,
    owner: row.owner,
    kind: row.kind,
  };
}

export function getAlertItem(db: Database, id: number): AlertItem | undefined {
  const row = db.prepare<[number], AlertRow>(`${ALERT_SELECT} WHERE a.id = ?`).get(id);
  return row ? toAlertItem(row) : undefined;
}

export function listAlerts(
  db: Database,
  options: { status?: AlertStatus | undefined; personId?: number | undefined; limit?: number },
  viewer: Viewer,
): AlertItem[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (!viewer.admin) where.push("p.type = 'resident'");
  if (options.status) {
    where.push('a.status = ?');
    args.push(options.status);
  }
  if (options.personId !== undefined) {
    where.push('a.person_id = ?');
    args.push(options.personId);
  }
  args.push(options.limit ?? 200);
  return db
    .prepare<(string | number)[], AlertRow>(
      `${ALERT_SELECT} ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    )
    .all(...args)
    .map(toAlertItem);
}

// ---- models and spend ----

export function recentLlmRequests(db: Database, limit: number): RecentLlmRequest[] {
  return db
    .prepare<
      [number],
      {
        created_at: string;
        provider: string;
        model: string;
        task_class: string;
        ttft_ms: number | null;
        total_ms: number | null;
        hedged: number;
        fallback: number;
        error: string | null;
      }
    >('SELECT * FROM llm_usage ORDER BY id DESC LIMIT ?')
    .all(limit)
    .map((row) => ({
      at: row.created_at,
      provider: row.provider,
      model: row.model,
      taskClass: row.task_class,
      ttftMs: row.ttft_ms,
      totalMs: row.total_ms,
      hedged: row.hedged === 1,
      fallback: row.fallback === 1,
      error: row.error,
    }));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** Median time to first token per provider and hour for the last 24 hours. */
export function hourlyTtft(db: Database, now: Date): HourlyTtft[] {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const rows = db
    .prepare<[string], { hour: string; provider: string; ttft_ms: number | null }>(
      `SELECT substr(created_at, 1, 13) || ':00:00.000Z' AS hour, provider, ttft_ms
       FROM llm_usage WHERE created_at >= ? ORDER BY created_at`,
    )
    .all(since);
  const groups = new Map<string, { hour: string; provider: string; ttfts: number[]; count: number }>();
  for (const row of rows) {
    const key = `${row.hour}|${row.provider}`;
    let group = groups.get(key);
    if (!group) {
      group = { hour: row.hour, provider: row.provider, ttfts: [], count: 0 };
      groups.set(key, group);
    }
    group.count += 1;
    if (row.ttft_ms !== null) group.ttfts.push(row.ttft_ms);
  }
  return [...groups.values()].map((group) => ({
    hour: group.hour,
    provider: group.provider,
    medianTtftMs: median(group.ttfts),
    count: group.count,
  }));
}

export function requestsToday(db: Database, now: Date): Map<string, number> {
  const rows = db
    .prepare<[string], { provider: string; model: string; n: number }>(
      'SELECT provider, model, COUNT(*) AS n FROM llm_usage WHERE created_at >= ? GROUP BY provider, model',
    )
    .all(startOfUtcDay(now));
  return new Map(rows.map((row) => [`${row.provider}/${row.model}`, row.n]));
}

export function deepseekSpentToday(db: Database, now: Date): number {
  const row = db
    .prepare<[string], { total: number | null }>(
      "SELECT SUM(cost_usd) AS total FROM llm_usage WHERE provider = 'deepseek' AND created_at >= ?",
    )
    .get(startOfUtcDay(now));
  return row?.total ?? 0;
}

/** Median first-token latency of today's conversation replies and the provider that served most. */
export function todayTtft(
  db: Database,
  now: Date,
): { medianTtftMs: number | null; medianTtftProvider: string | null } {
  const rows = db
    .prepare<[string], { provider: string; ttft_ms: number }>(
      `SELECT provider, ttft_ms FROM llm_usage
       WHERE task_class = 'conversation' AND ttft_ms IS NOT NULL AND created_at >= ?`,
    )
    .all(startOfUtcDay(now));
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.provider, (counts.get(row.provider) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    medianTtftMs: median(rows.map((row) => row.ttft_ms)),
    medianTtftProvider: top ? top[0] : null,
  };
}
