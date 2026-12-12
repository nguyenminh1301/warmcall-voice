import type { CallDetailResponse, ServerEvent, ToolItem, TurnItem } from '../../../../src/shared/api-types.js';

/** Formats whole seconds as m:ss. */
export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
}

/** Clock time such as "6:58 PM"; empty when the timestamp does not parse. */
export function formatTimeOfDay(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Splits an agent line into the part the caller heard and the part that was cut off by an interruption. */
export function splitHeard(turn: Pick<TurnItem, 'text' | 'spokenText' | 'interrupted'>): { heard: string; unheard: string } {
  if (!turn.interrupted) return { heard: turn.text, unheard: '' };
  const spoken = turn.spokenText;
  if (spoken === null || spoken === '') return { heard: '', unheard: turn.text };
  if (turn.text.startsWith(spoken)) return { heard: spoken, unheard: turn.text.slice(spoken.length) };
  return { heard: spoken, unheard: '' };
}

/** One-line preview of a tool input or output, shortened to `max` characters. */
export function summarizeValue(value: unknown, max = 140): string {
  if (value === null || value === undefined) return '';
  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = '';
    }
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/** One short plain-language line for a tool event; never raw data or the tool's name. */
export function describeTool(tool: Pick<ToolItem, 'name' | 'output'>): string {
  const ok = field(tool.output, 'ok') !== false;
  switch (tool.name) {
    case 'add_note':
    case 'save_guest_details':
      return ok ? 'Noted for the care team' : 'Tried to note something, but it did not save';
    case 'schedule_call': {
      const spoken = field(tool.output, 'spoken');
      if (!ok) return 'Tried to book a call, but it did not go through';
      return typeof spoken === 'string' && spoken !== '' ? `Booked a call for ${spoken}` : 'Booked a call';
    }
    case 'schedule_guest_callback':
      return ok ? 'Booked a callback' : 'Could not book a callback';
    case 'flag_concern':
      return 'Raised a concern';
    case 'transfer_to_human':
      return 'Asked for a person — connecting';
    case 'verify_identity':
      return `Checked identity: ${field(tool.output, 'verified') === true ? 'confirmed' : 'not confirmed'}`;
    case 'end_call':
      return 'Ended the call';
    default:
      return 'Did something behind the scenes';
  }
}

/** Inserts a turn, or replaces the turn with the same index, keeping the list ordered by index. */
export function upsertTurn(turns: TurnItem[], turn: TurnItem): TurnItem[] {
  const next = turns.filter((t) => !(t.idx === turn.idx && t.role === turn.role));
  next.push(turn);
  next.sort((a, b) => a.idx - b.idx);
  return next;
}

/** Marks the turn at `idx` (or, without an index, the latest agent turn) as interrupted. */
export function markInterrupted(turns: TurnItem[], idx: number | undefined): TurnItem[] {
  let target = idx;
  if (target === undefined) {
    for (const t of turns) if (t.role === 'agent') target = t.idx;
  }
  if (target === undefined) return turns;
  return turns.map((t) => (t.idx === target && t.role === 'agent' ? { ...t, interrupted: true } : t));
}

/** Applies one server event to a loaded call. Events for other calls and events without text are ignored. */
export function applyCallEvent(detail: CallDetailResponse, event: ServerEvent): CallDetailResponse {
  if (event.event === 'handoff.ringing' || event.event === 'handoff.connected' || event.event === 'handoff.unanswered') {
    if (event.data.callId !== detail.call.id) return detail;
    if (event.event === 'handoff.ringing') {
      return { ...detail, call: { ...detail.call, handoffStatus: 'ringing', handoffReasonCode: event.data.reasonCode ?? null } };
    }
    return { ...detail, call: { ...detail.call, handoffStatus: event.event === 'handoff.connected' ? 'connected' : 'unanswered' } };
  }
  if (event.event === 'call.turn' || event.event === 'call.tool' || event.event === 'call.interrupt' || event.event === 'call.ended') {
    if (event.data.callId !== detail.call.id) return detail;
  } else {
    return detail;
  }
  switch (event.event) {
    case 'call.turn': {
      const turn = event.data.turn;
      if (turn === undefined) return detail;
      return { ...detail, call: { ...detail.call, turns: Math.max(detail.call.turns, turn.idx + 1) }, turns: upsertTurn(detail.turns, turn) };
    }
    case 'call.tool': {
      const tool = event.data.tool;
      if (tool === undefined) return detail;
      return { ...detail, tools: [...detail.tools, tool] };
    }
    case 'call.interrupt':
      return { ...detail, turns: markInterrupted(detail.turns, event.data.idx) };
    case 'call.ended':
      return { ...detail, call: { ...detail.call, live: false, status: event.data.status } };
    default:
      return detail;
  }
}

export type TimelineEntry = { kind: 'turn'; at: string; turn: TurnItem } | { kind: 'tool'; at: string; tool: ToolItem; index: number };

/** Merges turns and tool events into one list ordered by time (turns first when the times are equal). */
export function buildTimeline(turns: TurnItem[], tools: ToolItem[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...turns.map((turn): TimelineEntry => ({ kind: 'turn', at: turn.at, turn })),
    ...tools.map((tool, index): TimelineEntry => ({ kind: 'tool', at: tool.at, tool, index })),
  ];
  const time = (entry: TimelineEntry): number => {
    const ms = Date.parse(entry.at);
    return Number.isNaN(ms) ? 0 : ms;
  };
  return entries
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => {
      const delta = time(a.entry) - time(b.entry);
      if (delta !== 0) return delta;
      if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'turn' ? -1 : 1;
      return a.order - b.order;
    })
    .map((item) => item.entry);
}

const RESIDENT_PHOTOS = new Set(['margaret', 'harold', 'ruth', 'walter', 'luis', 'denise']);

/** Portrait URL for a seeded resident, or null (guests and unknown names use initials). */
export function residentPhoto(personName: string, personType: 'resident' | 'guest'): string | null {
  if (personType !== 'resident') return null;
  const first = personName.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return RESIDENT_PHOTOS.has(first) ? `/brand/photos/${first}.jpg` : null;
}
