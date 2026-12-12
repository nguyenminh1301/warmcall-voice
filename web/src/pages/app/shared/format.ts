import type { PillTone } from '../../../components';

const RESIDENT_PHOTOS = new Set(['margaret', 'harold', 'ruth', 'luis', 'walter', 'denise']);

/** Portrait of one of the six demo residents. Guests and unknown names get initials instead. */
export function photoFor(person: { preferredName: string; type: string }): string | null {
  if (person.type !== 'resident') return null;
  const key = person.preferredName.toLowerCase();
  return RESIDENT_PHOTOS.has(key) ? `/brand/photos/${key}.jpg` : null;
}

function parse(iso: string): Date {
  return new Date(iso);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function formatTime(iso: string): string {
  return parse(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function formatDate(iso: string): string {
  return parse(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "Today, 6:58 PM", "Yesterday, 8:00 AM" or "Dec 10, 8:00 AM". */
export function formatWhen(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = formatTime(iso);
  if (sameDay(date, now)) return `Today, ${time}`;
  if (sameDay(date, yesterday)) return `Yesterday, ${time}`;
  return `${formatDate(iso)}, ${time}`;
}

export function formatLongDate(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/** Seconds as m:ss. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '–';
  const total = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
}

/** Milliseconds as "820 ms" or "1.3 s". */
export function formatMs(ms: number | null): string {
  if (ms === null) return '–';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${String(Math.round(ms))} ms`;
}

export function formatUsd(value: number | null, digits = 2): string {
  return value === null ? '–' : `$${value.toFixed(digits)}`;
}

/** The server may send a rate as a fraction or as a percentage. */
export function percent(rate: number): number {
  return Math.round(rate <= 1 ? rate * 100 : rate);
}

export function sentenceCase(text: string): string {
  const spaced = text.replace(/[-_]/g, ' ').trim();
  return spaced === '' ? spaced : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface Labelled {
  label: string;
  tone: PillTone;
}

/** Wellbeing from a call or check-in. The server stores "attention"; the API type calls it "concern". */
export function wellbeingLabel(status: string | null | undefined): Labelled {
  switch (status) {
    case 'ok':
      return { label: 'Doing well', tone: 'success' };
    case 'concern':
    case 'attention':
      return { label: 'Needs follow-up', tone: 'warning' };
    case 'urgent':
      return { label: 'Needs a person', tone: 'danger' };
    default:
      return { label: 'No check-in yet', tone: 'neutral' };
  }
}

export function needsAPerson(status: string | null | undefined): boolean {
  return status === 'urgent' || status === 'concern' || status === 'attention';
}

export function callStatusLabel(call: { status: string; live: boolean; wellbeingStatus: string | null }): Labelled {
  if (call.live) return { label: 'Live', tone: 'live' };
  switch (call.status) {
    case 'completed':
      return call.wellbeingStatus === 'urgent'
        ? { label: 'Alert raised', tone: 'danger' }
        : { label: 'Completed', tone: 'success' };
    case 'no-answer':
      return { label: 'No answer', tone: 'neutral' };
    case 'busy':
      return { label: 'Busy', tone: 'neutral' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
    case 'canceled':
      return { label: 'Canceled', tone: 'neutral' };
    default:
      return { label: sentenceCase(call.status), tone: 'neutral' };
  }
}

export function alertLabel(level: string): Labelled {
  if (level === 'urgent') return { label: 'Urgent', tone: 'danger' };
  if (level === 'warning' || level === 'attention') return { label: 'Soon', tone: 'warning' };
  return { label: 'For information', tone: 'info' };
}

export function directionLabel(call: { direction: string; channel: string; personType: string }): string {
  if (call.personType === 'guest') return call.channel === 'browser' ? 'Try-it browser call' : 'Try-it call';
  return call.direction === 'inbound' ? 'Inbound' : 'Scheduled';
}

export function scheduleReason(item: { reason: string; source: string }): string {
  return sentenceCase(item.reason === '' ? item.source : item.reason);
}

/** Plain-language reason why outbound calls are paused. */
export function pauseReasonLabel(reason: string | null): string {
  switch (reason) {
    case null:
      return 'Outbound calls are allowed';
    case 'outbound_disabled':
      return 'Outbound calls are switched off in the server configuration';
    case 'start_balance_missing':
      return 'The starting Twilio balance is not set, so spending cannot be measured';
    case 'balance_unknown':
      return 'The Twilio balance could not be read';
    case 'budget_reached':
      return 'The Twilio budget is nearly used up';
    default:
      return reason;
  }
}
