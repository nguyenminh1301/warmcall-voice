import { describe, expect, it } from 'vitest';
import { callbackMessage, normalizeNanpPhone } from '../web/src/pages/live/callback.js';
import { applyCallEvent, buildTimeline, describeTool, formatClock, markInterrupted, splitHeard, upsertTurn } from '../web/src/pages/live/format.js';
import { handoffChipInfo, isCallerVerified, lastCallerQuote, reasonCodeInfo, wrenActions } from '../web/src/pages/live/handoff.js';
import { describeCallError } from '../web/src/pages/live/messages.js';
import type { CallDetailResponse, TurnItem } from '../src/shared/api-types.js';

function turn(idx: number, role: 'agent' | 'caller', at: string, extra: Partial<TurnItem> = {}): TurnItem {
  return { idx, role, text: `line ${String(idx)}`, spokenText: null, interrupted: false, provider: null, model: null, ttftMs: null, totalMs: null, hedged: false, fallback: false, at, ...extra };
}

function detail(): CallDetailResponse {
  return {
    call: {
      id: 7, personId: 1, personName: 'Margaret Ellis', personType: 'resident', maskedPhone: null, direction: 'inbound', channel: 'phone',
      status: 'in_progress', wellbeingStatus: null, startedAt: '2026-01-01T10:00:00Z', durationS: null, summary: null, turns: 0, live: true,
    },
    turns: [], tools: [], checkin: null, llm: [],
  };
}

describe('live call helpers', () => {
  it('formats clocks', () => {
    expect(formatClock(134)).toBe('2:14');
    expect(formatClock(-3)).toBe('0:00');
  });

  it('splits an interrupted line into heard and unheard parts', () => {
    expect(splitHeard({ text: 'Hello there friend', spokenText: 'Hello there', interrupted: true })).toEqual({ heard: 'Hello there', unheard: ' friend' });
    expect(splitHeard({ text: 'Hello', spokenText: null, interrupted: true })).toEqual({ heard: '', unheard: 'Hello' });
    expect(splitHeard({ text: 'Hello', spokenText: null, interrupted: false })).toEqual({ heard: 'Hello', unheard: '' });
  });

  it('replaces a turn with the same index and keeps order', () => {
    const first = [turn(1, 'agent', '2026-01-01T10:00:01Z'), turn(0, 'caller', '2026-01-01T10:00:00Z')];
    const next = upsertTurn(first, turn(1, 'agent', '2026-01-01T10:00:01Z', { text: 'changed' }));
    expect(next.map((t) => t.idx)).toEqual([0, 1]);
    expect(next[1]?.text).toBe('changed');
  });

  it('marks the latest agent turn interrupted when no index is given', () => {
    const turns = [turn(0, 'agent', '2026-01-01T10:00:00Z'), turn(1, 'caller', '2026-01-01T10:00:01Z'), turn(2, 'agent', '2026-01-01T10:00:02Z')];
    expect(markInterrupted(turns, undefined).map((t) => t.interrupted)).toEqual([false, false, true]);
  });

  it('applies events only for its own call', () => {
    const base = detail();
    const added = applyCallEvent(base, { event: 'call.turn', data: { callId: 7, turn: turn(0, 'agent', '2026-01-01T10:00:00Z') } });
    expect(added.turns).toHaveLength(1);
    expect(added.call.turns).toBe(1);
    expect(applyCallEvent(base, { event: 'call.turn', data: { callId: 8, turn: turn(0, 'agent', '2026-01-01T10:00:00Z') } })).toBe(base);
    expect(applyCallEvent(base, { event: 'call.turn', data: { callId: 7 } })).toBe(base);
    const ended = applyCallEvent(base, { event: 'call.ended', data: { callId: 7, status: 'completed' } });
    expect(ended.call.live).toBe(false);
    expect(ended.call.status).toBe('completed');
  });

  it('puts turns before tools at the same time', () => {
    const timeline = buildTimeline([turn(0, 'agent', '2026-01-01T10:00:00Z')], [{ name: 'x', input: null, output: null, at: '2026-01-01T10:00:00Z' }]);
    expect(timeline.map((e) => e.kind)).toEqual(['turn', 'tool']);
  });
});

describe('callback form helpers', () => {
  it('normalises North American numbers', () => {
    expect(normalizeNanpPhone('(415) 555-0132')).toBe('+14155550132');
    expect(normalizeNanpPhone('+1 415 555 0132')).toBe('+14155550132');
    expect(normalizeNanpPhone('0155550132')).toBeNull();
    expect(normalizeNanpPhone('+44 20 7946 0958')).toBeNull();
  });

  it('maps reasons to friendly messages', () => {
    expect(callbackMessage('callbacks_paused')).toMatch(/paused/);
    expect(callbackMessage('turnstile_failed')).toMatch(/person/);
    expect(callbackMessage('rate_limited')).toMatch(/limit/);
    expect(callbackMessage('invalid_phone')).toMatch(/US or Canada/);
    expect(callbackMessage(undefined)).toMatch(/could not schedule/);
  });
});

describe('call error messages', () => {
  it('explains microphone and limit problems in plain words', () => {
    expect(describeCallError({ name: 'NotAllowedError' })).toMatch(/microphone is blocked/);
    expect(describeCallError({ status: 429, body: { error: 'daily_cap' } })).toMatch(/limit/);
    expect(describeCallError(new Error('boom'))).toMatch(/could not start/);
  });
});

describe('handoff helpers', () => {
  it('labels reason codes and treats safety as urgent', () => {
    expect(reasonCodeInfo('safety')).toEqual({ label: 'Safety', urgent: true });
    expect(reasonCodeInfo('explicit_request')?.urgent).toBe(false);
    expect(reasonCodeInfo('nonsense')).toBeNull();
    expect(reasonCodeInfo(null)).toBeNull();
  });

  it('maps each handoff state to a chip, and none to nothing', () => {
    expect(handoffChipInfo('ringing')?.label).toBe('Ringing a coordinator');
    expect(handoffChipInfo('connected')?.tone).toBe('success');
    expect(handoffChipInfo('unanswered')?.tone).toBe('danger');
    expect(handoffChipInfo(null)).toBeNull();
  });

  it('reads verification from the identity tool result', () => {
    const base = detail();
    expect(isCallerVerified(base)).toBe(false);
    const verified = { ...base, tools: [{ name: 'verify_identity', input: {}, output: { verified: true }, at: 'x' }] };
    expect(isCallerVerified(verified)).toBe(true);
    expect(isCallerVerified({ ...base, call: { ...base.call, personType: 'guest' }, tools: verified.tools })).toBe(false);
  });

  it('finds the last caller quote and lists what Wren did', () => {
    const turns = [turn(0, 'caller', 'a'), turn(1, 'agent', 'b'), turn(2, 'caller', 'c', { text: 'My chest hurts' }), turn(3, 'agent', 'd')];
    expect(lastCallerQuote(turns)).toBe('My chest hurts');
    expect(lastCallerQuote([turn(0, 'agent', 'a')])).toBeNull();
    expect(
      wrenActions([
        { name: 'verify_identity', input: {}, output: { verified: false }, at: 'x' },
        { name: 'add_note', input: {}, output: {}, at: 'y' },
      ]),
    ).toEqual(['Checked identity: not confirmed', 'Added a note']);
  });

  it('applies handoff events to the loaded call', () => {
    const ringing = applyCallEvent(detail(), { event: 'handoff.ringing', data: { callId: 7, reason: 'x', reasonCode: 'safety', summary: '' } });
    expect(ringing.call).toMatchObject({ handoffStatus: 'ringing', handoffReasonCode: 'safety' });
    const unanswered = applyCallEvent(ringing, { event: 'handoff.unanswered', data: { callId: 7, reason: 'x' } });
    expect(unanswered.call.handoffStatus).toBe('unanswered');
    expect(applyCallEvent(ringing, { event: 'handoff.connected', data: { callId: 8 } })).toBe(ringing);
  });
});

describe('describeTool', () => {
  it('describes each tool in plain language without raw data or tool names', () => {
    const lines = [
      describeTool({ name: 'add_note', output: { ok: true } }),
      describeTool({ name: 'schedule_call', output: { ok: true, spoken: 'Sunday at 6:00 AM' } }),
      describeTool({ name: 'flag_concern', output: { ok: true } }),
      describeTool({ name: 'transfer_to_human', output: { ok: true } }),
      describeTool({ name: 'verify_identity', output: { verified: true } }),
      describeTool({ name: 'verify_identity', output: { verified: false } }),
      describeTool({ name: 'end_call', output: { ok: true } }),
      describeTool({ name: 'something_new', output: { secret: 1 } }),
    ];
    expect(lines).toEqual([
      'Noted for the care team',
      'Booked a call for Sunday at 6:00 AM',
      'Raised a concern',
      'Asked for a person — connecting',
      'Checked identity: confirmed',
      'Checked identity: not confirmed',
      'Ended the call',
      'Did something behind the scenes',
    ]);
    for (const line of lines) expect(line).not.toMatch(/[{}_]/);
  });
});
