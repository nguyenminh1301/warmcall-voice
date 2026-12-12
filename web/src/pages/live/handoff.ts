import type {
  CallDetailResponse,
  HandoffReasonCode,
  HandoffStatus,
  ToolItem,
  TurnItem,
} from '../../../../src/shared/api-types.js';

/** The pill tones a handoff chip uses; a subset of the status pill tones. */
type PillTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export interface ReasonCodeInfo {
  label: string;
  /** Urgent reasons are shown in red and read first by the coordinator. */
  urgent: boolean;
}

const REASON_CODES: Record<HandoffReasonCode, ReasonCodeInfo> = {
  safety: { label: 'Safety', urgent: true },
  medical_question: { label: 'Medical question', urgent: false },
  explicit_request: { label: 'Asked for a person', urgent: false },
  out_of_scope: { label: 'Out of scope', urgent: false },
  repeated_misunderstanding: { label: 'Not understood', urgent: false },
};

/** Label and urgency of a handoff reason code; null when the code is absent or unknown. */
export function reasonCodeInfo(code: string | null | undefined): ReasonCodeInfo | null {
  if (code === null || code === undefined) return null;
  return code in REASON_CODES ? REASON_CODES[code as HandoffReasonCode] : null;
}

export interface HandoffChipInfo {
  label: string;
  tone: PillTone;
}

const CHIPS: Record<HandoffStatus, HandoffChipInfo> = {
  requested: { label: 'Transfer requested', tone: 'info' },
  ringing: { label: 'Ringing a coordinator', tone: 'warning' },
  connected: { label: 'Coordinator connected', tone: 'success' },
  unanswered: { label: 'Nobody answered', tone: 'danger' },
};

/** The chip for a handoff state; null when the call was never transferred. */
export function handoffChipInfo(status: HandoffStatus | null | undefined): HandoffChipInfo | null {
  return status === null || status === undefined ? null : CHIPS[status];
}

/** Whether the caller passed the identity check, or is a person Wren dialed. */
export function isCallerVerified(detail: Pick<CallDetailResponse, 'call' | 'tools'>): boolean {
  if (detail.call.personType === 'guest') return false;
  if (detail.call.direction === 'outbound') return true;
  return detail.tools.some(
    (tool) =>
      tool.name === 'verify_identity' &&
      typeof tool.output === 'object' &&
      tool.output !== null &&
      (tool.output as { verified?: unknown }).verified === true,
  );
}

/** The most recent thing the caller said, shortened; null when they have not spoken. */
export function lastCallerQuote(turns: TurnItem[], max = 200): string | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn?.role === 'caller' && turn.text.trim() !== '') {
      const text = turn.text.trim();
      return text.length > max ? `${text.slice(0, max - 1)}…` : text;
    }
  }
  return null;
}

const TOOL_LABELS: Record<string, string> = {
  verify_identity: 'Checked identity',
  schedule_call: 'Scheduled a call',
  add_note: 'Added a note',
  flag_concern: 'Flagged a concern',
  transfer_to_human: 'Asked for a person',
  end_call: 'Ended the call',
  save_guest_details: 'Saved guest details',
  schedule_guest_callback: 'Booked a callback',
};

/** What Wren did on the call, one line per tool use, oldest first. */
export function wrenActions(tools: ToolItem[]): string[] {
  return tools.map((tool) => {
    const label = TOOL_LABELS[tool.name] ?? tool.name.replace(/_/g, ' ');
    if (tool.name === 'verify_identity') {
      const passed = typeof tool.output === 'object' && tool.output !== null && (tool.output as { verified?: unknown }).verified === true;
      return `${label}: ${passed ? 'confirmed' : 'not confirmed'}`;
    }
    return label;
  });
}
