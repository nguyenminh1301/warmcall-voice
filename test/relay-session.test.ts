/* Fake streamers are async generators that do not need to await anything. */
/* eslint-disable @typescript-eslint/require-await */
import { describe, expect, it, vi } from 'vitest';
import type { OutgoingMessage } from '../src/relay/protocol.js';
import {
  BRIDGE_LINE,
  RelaySession,
  type ChatMessage,
  type ReplyStreamer,
} from '../src/relay/session.js';

const prompt = (text: string, last = true): string =>
  JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'en-US', last });

const interrupt = (heard: string): string =>
  JSON.stringify({
    type: 'interrupt',
    utteranceUntilInterrupt: heard,
    durationUntilInterruptMs: '1200',
  });

/** Resolves once the signal is aborted. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(streamer: ReplyStreamer, now?: () => number) {
  const sent: OutgoingMessage[] = [];
  const log = vi.fn();
  const session = new RelaySession({
    send: (message) => sent.push(message),
    streamer,
    systemPrompt: 'You are a test agent.',
    now,
    log,
  });
  return { session, sent, log };
}

describe('RelaySession', () => {
  it('streams tokens then a final last:true', async () => {
    const received: ChatMessage[][] = [];
    const { session, sent } = setup(async function* (history) {
      received.push([...history]);
      yield 'Hello';
      yield ' there';
    });

    await session.handle(prompt('Hi'));

    expect(sent).toEqual([
      { type: 'text', token: 'Hello', last: false },
      { type: 'text', token: ' there', last: false },
      { type: 'text', token: '', last: true },
    ]);
    expect(session.history).toEqual([
      { role: 'system', content: 'You are a test agent.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello there' },
    ]);
    // The streamer saw a snapshot taken before the assistant message was added.
    expect(received[0]).toHaveLength(2);
  });

  it('ignores prompts with last:false', async () => {
    const streamer = vi.fn<ReplyStreamer>(async function* () {
      yield 'x';
    });
    const { session, sent } = setup(streamer);

    await session.handle(prompt('partial', false));

    expect(streamer).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(session.history).toHaveLength(1);
  });

  it('interrupt aborts the stream and keeps only what was heard', async () => {
    let signal!: AbortSignal;
    const { session, sent } = setup(async function* (_history, s) {
      signal = s;
      yield 'One. ';
      await untilAborted(s);
    });

    const pending = session.handle(prompt('Count'));
    await tick();
    await session.handle(interrupt('One.'));
    await pending;

    expect(signal.aborted).toBe(true);
    expect(sent).toEqual([{ type: 'text', token: 'One. ', last: false }]);
    expect(session.history.at(-1)).toEqual({ role: 'assistant', content: 'One.' });
    expect(session.turns[0]?.interrupted).toBe(true);
  });

  it('interrupt after the reply finished trims the last assistant message', async () => {
    const { session } = setup(async function* () {
      yield 'One. Two. Three.';
    });

    await session.handle(prompt('Count'));
    await session.handle(interrupt('One.'));

    expect(session.history.at(-1)).toEqual({ role: 'assistant', content: 'One.' });
    expect(session.turns[0]?.interrupted).toBe(true);
  });

  it('streamer failure sends the bridge line', async () => {
    const { session, sent } = setup(async function* () {
      yield 'Well, ';
      throw new Error('provider down');
    });

    await session.handle(prompt('Hi'));

    expect(sent).toEqual([
      { type: 'text', token: 'Well, ', last: false },
      { type: 'text', token: BRIDGE_LINE, last: false },
      { type: 'text', token: '', last: true },
    ]);
    expect(session.history.at(-1)).toEqual({
      role: 'assistant',
      content: `Well, ${BRIDGE_LINE}`,
    });
    expect(session.turns[0]?.failed).toBe(true);
  });

  it('a new prompt aborts the previous reply', async () => {
    const signals: AbortSignal[] = [];
    let call = 0;
    const { session, sent } = setup(async function* (_history, s) {
      signals.push(s);
      if (call++ === 0) {
        yield 'first ';
        await untilAborted(s);
        yield 'late-first';
        return;
      }
      yield 'second';
    });

    const firstDone = session.handle(prompt('one'));
    await tick();
    await session.handle(prompt('two'));
    await firstDone;

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    const tokens = sent.map((m) => (m.type === 'text' ? m.token : ''));
    expect(tokens).toEqual(['first ', 'second', '']);
    expect(sent.filter((m) => m.type === 'text' && m.last)).toHaveLength(1);
    expect(session.history.map((m) => m.content)).toEqual([
      'You are a test agent.',
      'one',
      'first ',
      'two',
      'second',
    ]);
  });

  it('invalid messages are logged and ignored', async () => {
    const { session, sent, log } = setup(async function* () {
      yield 'x';
    });

    await expect(session.handle('not json')).resolves.toBeUndefined();
    await expect(session.handle('{"type":"mystery"}')).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([]);
  });

  it('records time to first token', async () => {
    let clock = 1000;
    const { session } = setup(async function* () {
      clock += 350;
      yield 'Hi';
      clock += 100;
      yield ' again';
    }, () => clock);

    await session.handle(prompt('Hello'));

    const turn = session.turns[0];
    expect(turn?.promptAt).toBe(1000);
    expect((turn?.firstTokenAt ?? 0) - (turn?.promptAt ?? 0)).toBe(350);
    expect(turn?.lastTokenAt).toBe(1450);
  });

  it('setup stores callSid and sends nothing', async () => {
    const { session, sent } = setup(async function* () {
      yield 'x';
    });

    await session.handle(
      JSON.stringify({
        type: 'setup',
        sessionId: 'VX1',
        callSid: 'CA123',
        from: '+84900000000',
        to: '+15550000000',
        direction: 'inbound',
        extra: 'kept',
      }),
    );

    expect(session.callSid).toBe('CA123');
    expect(sent).toEqual([]);
    expect(session.history).toHaveLength(1);
  });

  it('close aborts the in-flight reply', async () => {
    let signal!: AbortSignal;
    const { session } = setup(async function* (_history, s) {
      signal = s;
      yield 'Hi ';
      await untilAborted(s);
    });

    const pending = session.handle(prompt('Hello'));
    await tick();
    session.close();
    await pending;

    expect(signal.aborted).toBe(true);
  });
});
