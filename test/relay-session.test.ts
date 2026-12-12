/* Fake routers are async generators that do not need to await anything. */
/* eslint-disable @typescript-eslint/require-await */
import type { ModelMessage, ToolSet } from 'ai';
import { describe, expect, it, vi } from 'vitest';
import { CANNED } from '../src/agent/canned.js';
import type { CallContext } from '../src/agent/call-context.js';
import { CRISIS_SCRIPTS } from '../src/agent/crisis.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import { AllProvidersFailedError } from '../src/llm/router/router.js';
import type { RouteRequest, RouterEvent } from '../src/llm/router/types.js';
import type { OutgoingMessage } from '../src/relay/protocol.js';
import { RelaySession, isFatalRelayError, isFiller, isMutualGoodbye, speechDelayMs, type SetTimer, type TurnRecord } from '../src/relay/session.js';

const prompt = (text: string, last = true): string =>
  JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'en-US', last });

const interrupt = (heard: string): string =>
  JSON.stringify({
    type: 'interrupt',
    utteranceUntilInterrupt: heard,
    durationUntilInterruptMs: '1200',
  });

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const meta = (): RouterEvent => ({
  type: 'meta',
  provider: 'google',
  model: 'gemini-test',
  hedged: false,
  continued: false,
});

const text = (value: string): RouterEvent => ({ type: 'text', text: value });

/** Resolves once the signal is aborted. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

type Script = (req: RouteRequest) => AsyncGenerator<RouterEvent>;

function setup(
  script: Script,
  options: {
    now?: () => number;
    ctx?: Partial<CallContext>;
    endDelayMs?: (spokenText: string) => number;
    setTimer?: SetTimer;
  } = {},
) {
  const sent: OutgoingMessage[] = [];
  const turns: TurnRecord[] = [];
  const requests: RouteRequest[] = [];
  const router: ReplyRouter = {
    stream: (req) => {
      requests.push({ ...req, messages: [...req.messages] });
      return script(req);
    },
    forgetCall: vi.fn(),
  };
  const ctx: CallContext = {
    callId: 7,
    direction: 'inbound',
    purpose: 'inbound',
    verified: true,
    verifyFailures: 0,
    ...options.ctx,
  };
  const onCrisis = vi.fn();
  const onAgentFailure = vi.fn();
  const buildInstructions = vi.fn(() => 'You are a test agent.');
  const tools: ToolSet = {};
  const session = new RelaySession({
    send: (message) => sent.push(message),
    router,
    ctx,
    taskClass: 'conversation',
    callKey: '7',
    buildInstructions,
    tools,
    now: options.now,
    endDelayMs: options.endDelayMs ?? (() => 0),
    ...(options.setTimer === undefined ? {} : { setTimer: options.setTimer }),
    onTurn: (turn) => turns.push(turn),
    onCrisis,
    onAgentFailure,
  });
  return { session, sent, turns, requests, ctx, onCrisis, onAgentFailure, buildInstructions };
}

const simple: Script = async function* () {
  yield meta();
  yield text('Hello');
  yield text(' there');
};

describe('RelaySession replies', () => {
  it('forwards tokens then a final last:true and records both turns', async () => {
    const { session, sent, turns, requests } = setup(simple);

    await session.handle(prompt('Hi'));

    expect(sent).toEqual([
      { type: 'text', token: 'Hello there', last: false },
      { type: 'text', token: '', last: true },
    ]);
    expect(requests[0]).toMatchObject({
      callId: '7',
      taskClass: 'conversation',
      instructions: 'You are a test agent.',
      messages: [{ role: 'user', content: 'Hi' }],
    });
    expect(session.history).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello there' },
    ]);
    expect(turns).toEqual([
      { idx: 0, role: 'user', text: 'Hi', interrupted: false, hedged: false, fallback: false },
      {
        idx: 1,
        role: 'assistant',
        text: 'Hello there',
        interrupted: false,
        provider: 'google',
        model: 'gemini-test',
        ttftMs: expect.any(Number) as number,
        totalMs: expect.any(Number) as number,
        hedged: false,
        fallback: false,
      },
    ]);
  });

  it('records time to first token and total time', async () => {
    let clock = 1000;
    const { session, turns } = setup(
      async function* () {
        yield meta();
        clock += 120;
        yield text('a');
        clock += 80;
        yield text('b');
      },
      { now: () => clock },
    );

    await session.handle(prompt('Hi'));

    expect(session.turns[0]).toMatchObject({ promptAt: 1000, firstTokenAt: 1120, lastTokenAt: 1200 });
    expect(turns[1]).toMatchObject({ ttftMs: 120, totalMs: 200 });
  });

  it('appends router response messages, including tool calls and results', async () => {
    const response: ModelMessage[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: {} },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'c1',
            toolName: 'lookup',
            output: { type: 'text', value: 'ok' },
          },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
    ];
    const { session } = setup(async function* () {
      yield meta();
      yield text('Done.');
      yield { type: 'response', messages: response };
    });

    await session.handle(prompt('Look it up'));

    expect(session.history).toEqual([{ role: 'user', content: 'Look it up' }, ...response]);
  });

  it('ignores partial prompts and builds instructions for every request', async () => {
    const { session, sent, requests, buildInstructions } = setup(simple);

    await session.handle(prompt('Hel', false));
    expect(sent).toEqual([]);
    expect(requests).toHaveLength(0);

    await session.handle(prompt('Hello'));
    await session.handle(prompt('Again'));
    expect(buildInstructions).toHaveBeenCalledTimes(2);
    expect(requests[1]?.messages).toHaveLength(3);
  });

  it('turns a keypad digit into a prompt without crisis detection', async () => {
    const { session, requests, onCrisis } = setup(simple);

    await session.handle(JSON.stringify({ type: 'dtmf', digit: '5' }));

    expect(requests[0]?.messages).toEqual([{ role: 'user', content: '(Caller pressed 5)' }]);
    expect(onCrisis).not.toHaveBeenCalled();
  });

  it('remembers the call SID from the setup frame', async () => {
    const { session, requests } = setup(simple);
    await session.handle(JSON.stringify({ type: 'setup', callSid: 'CA1' }));
    expect(session.callSid).toBe('CA1');
    expect(requests).toHaveLength(0);
  });

  it('logs relay errors', async () => {
    const log = vi.fn();
    const session = new RelaySession({
      send: () => undefined,
      router: { stream: simple, forgetCall: () => undefined },
      ctx: { callId: 1, direction: 'text', purpose: 'guest', verified: false, verifyFailures: 0 },
      taskClass: 'dev',
      callKey: '1',
      buildInstructions: () => '',
      tools: {},
      log,
    });
    await session.handle(JSON.stringify({ type: 'error', description: 'bad' }));
    expect(log).toHaveBeenCalledWith('relay.error', { description: 'bad', count: 1 });
  });
});

describe('RelaySession clause buffering', () => {
  const tokens = (messages: OutgoingMessage[]): string[] =>
    messages.flatMap((m) => (m.type === 'text' && !m.last ? [m.token] : []));

  it('sends text at clause boundaries once the whitespace after the punctuation arrives', async () => {
    const { session, sent } = setup(async function* () {
      yield meta();
      for (const piece of ['Sure', ',', ' I', ' can', ' help', '.', ' What', ' time', '?']) {
        yield text(piece);
      }
    });

    await session.handle(prompt('Hi'));

    expect(tokens(sent)).toEqual(['Sure, ', 'I can help. ', 'What time?']);
    expect(sent.at(-1)).toEqual({ type: 'text', token: '', last: true });
  });

  it('holds back a clause whose boundary is not followed by whitespace yet', async () => {
    const { session, sent } = setup(async function* (req) {
      yield meta();
      yield text('Hello.');
      await untilAborted(req.signal);
    });

    const pending = session.handle(prompt('Hi'));
    await tick();

    expect(sent).toEqual([]);
    await session.handle(interrupt(''));
    await pending;
  });

  it('flushes after 60 buffered characters without a boundary', async () => {
    const long = 'word '.repeat(13);
    const { session, sent } = setup(async function* () {
      yield meta();
      yield text(long.slice(0, 59));
      yield text(long.slice(59));
      yield text('end');
    });

    await session.handle(prompt('Hi'));

    expect(tokens(sent)).toEqual([long, 'end']);
  });

  it('flushes the remainder before last:true', async () => {
    const { session, sent, turns } = setup(async function* () {
      yield meta();
      yield text('Good to hear');
    });

    await session.handle(prompt('Hi'));

    expect(sent).toEqual([
      { type: 'text', token: 'Good to hear', last: false },
      { type: 'text', token: '', last: true },
    ]);
    expect(turns.at(-1)).toMatchObject({ text: 'Good to hear' });
  });

  it('measures time to first token on the router token, not on the first send', async () => {
    let clock = 1000;
    const { session, turns } = setup(
      async function* () {
        yield meta();
        clock = 1100;
        yield text('Hello');
        clock = 1500;
        yield text(' there. Next');
        clock = 1600;
      },
      { now: () => clock },
    );

    await session.handle(prompt('Hi'));

    expect(turns.at(-1)).toMatchObject({ ttftMs: 100, totalMs: 500 });
  });

  it('keeps unsent text out of what was spoken when interrupted', async () => {
    const { session, sent, turns } = setup(async function* (req) {
      yield meta();
      yield text('Hello there. And then');
      await untilAborted(req.signal);
    });

    const pending = session.handle(prompt('Hi'));
    await tick();
    await session.handle(interrupt('Hello'));
    await pending;

    expect(tokens(sent)).toEqual(['Hello there. ']);
    expect(turns.at(-1)).toMatchObject({ text: 'Hello there. ', spokenText: 'Hello', interrupted: true });
  });
});

describe('RelaySession interruptions', () => {
  it('aborts a streaming reply and keeps only the heard text', async () => {
    let signal: AbortSignal | undefined;
    const { session, sent, turns } = setup(async function* (req) {
      signal = req.signal;
      yield meta();
      yield text('Hello there, how');
      await untilAborted(req.signal);
    });

    const pending = session.handle(prompt('Hi'));
    await tick();
    await session.handle(interrupt('Hello'));
    await pending;

    expect(signal?.aborted).toBe(true);
    expect(session.history).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ]);
    expect(sent.at(-1)).toEqual({ type: 'text', token: 'Hello there, ', last: false });
    expect(turns.at(-1)).toMatchObject({
      role: 'assistant',
      text: 'Hello there, ',
      spokenText: 'Hello',
      interrupted: true,
    });
  });

  it('stores nothing for an interrupted reply when nothing was heard', async () => {
    const { session } = setup(async function* (req) {
      yield meta();
      yield text('Hello');
      await untilAborted(req.signal);
    });

    const pending = session.handle(prompt('Hi'));
    await tick();
    await session.handle(interrupt(''));
    await pending;

    expect(session.history).toEqual([{ role: 'user', content: 'Hi' }]);
  });

  it('trims a finished string reply to what was heard', async () => {
    const { session } = setup(simple);
    await session.handle(prompt('Hi'));

    await session.handle(interrupt('Hello'));

    expect(session.history.at(-1)).toEqual({ role: 'assistant', content: 'Hello' });
    expect(session.turns[0]?.interrupted).toBe(true);
  });

  it('drops a finished reply when nothing was heard', async () => {
    const { session } = setup(simple);
    await session.handle(prompt('Hi'));
    await session.handle(interrupt(''));
    expect(session.history).toEqual([{ role: 'user', content: 'Hi' }]);
  });

  it('trims text parts of a finished reply and keeps tool-call parts', async () => {
    const assistant: ModelMessage = {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Let me check.' },
        { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: {} },
        { type: 'text', text: ' Found it.' },
      ],
    };
    const { session } = setup(async function* () {
      yield meta();
      yield text('Let me check. Found it.');
      yield { type: 'response', messages: [assistant] };
    });
    await session.handle(prompt('Hi'));

    await session.handle(interrupt('Let me'));
    expect(session.history.at(-1)).toEqual({
      role: 'assistant',
      content: [
        { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: {} },
        { type: 'text', text: 'Let me' },
      ],
    });
  });

  it('drops a part-array reply that has only text when nothing was heard', async () => {
    const { session } = setup(async function* () {
      yield meta();
      yield text('Hi');
      yield {
        type: 'response',
        messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }],
      };
    });
    await session.handle(prompt('Hello'));
    await session.handle(interrupt(''));
    expect(session.history).toEqual([{ role: 'user', content: 'Hello' }]);
  });

  it('aborts the active reply when the socket closes', async () => {
    let signal: AbortSignal | undefined;
    const { session } = setup(async function* (req) {
      signal = req.signal;
      yield meta();
      await untilAborted(req.signal);
    });
    const pending = session.handle(prompt('Hi'));
    await tick();
    session.close();
    await pending;
    expect(signal?.aborted).toBe(true);
  });
});

describe('RelaySession crisis handling', () => {
  it('aborts the running reply, speaks the script and ends the call', async () => {
    let first: AbortSignal | undefined;
    const calls: number[] = [];
    const { session, sent, onCrisis, turns } = setup(async function* (req) {
      calls.push(1);
      first = req.signal;
      yield meta();
      yield text('Sure');
      await untilAborted(req.signal);
    });

    const pending = session.handle(prompt('Hello'));
    await tick();
    await session.handle(prompt('I want to kill myself'));
    await pending;

    expect(first?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
    expect(sent.slice(-3)).toEqual([
      { type: 'text', token: CRISIS_SCRIPTS.self_harm, last: false },
      { type: 'text', token: '', last: true },
      {
        type: 'end',
        handoffData: JSON.stringify({
          reason: 'crisis:self_harm',
          reasonCode: 'safety',
          summary: 'I want to kill myself',
        }),
      },
    ]);
    expect(CRISIS_SCRIPTS.self_harm).toContain('988');
    expect(onCrisis).toHaveBeenCalledWith('self_harm', 'I want to kill myself');
    expect(session.history.at(-1)).toEqual({ role: 'assistant', content: CRISIS_SCRIPTS.self_harm });
    expect(turns.at(-1)).toMatchObject({ role: 'assistant', text: CRISIS_SCRIPTS.self_harm });
  });

  it('ignores prompts after the call was ended', async () => {
    const { session, sent, requests } = setup(simple);
    await session.handle(prompt('I have chest pain'));
    const count = sent.length;

    await session.handle(prompt('Hello?'));

    expect(sent).toHaveLength(count);
    expect(requests).toHaveLength(0);
  });
});

describe('RelaySession pending actions', () => {
  it('sends a handoff with its reason and summary after the reply', async () => {
    const { session, sent, ctx } = setup(simple);
    ctx.pendingAction = {
      type: 'handoff',
      reason: 'caller asked for staff',
      reasonCode: 'explicit_request',
      summary: 'Wants a nurse',
    };

    await session.handle(prompt('Get me a nurse'));

    expect(sent.at(-2)).toEqual({ type: 'text', token: '', last: true });
    expect(sent.at(-1)).toEqual({
      type: 'end',
      handoffData: JSON.stringify({
        reason: 'caller asked for staff',
        reasonCode: 'explicit_request',
        summary: 'Wants a nurse',
      }),
    });
    expect(ctx.pendingAction).toBeUndefined();
  });

  it('asks the router to stop after the call-ending tools', async () => {
    const { session, requests } = setup(simple);
    await session.handle(prompt('Hi'));
    expect(requests[0]?.stopAfterTools).toEqual(['transfer_to_human', 'end_call']);
  });

  it('speaks a fixed line when a handoff reply was silent', async () => {
    const silent: Script = async function* () {
      yield meta();
    };
    const { session, sent, ctx } = setup(silent);
    ctx.pendingAction = { type: 'handoff', reason: 'r', reasonCode: 'explicit_request', summary: 's' };
    await session.handle(prompt('Get me a nurse'));
    const spoken = sent.flatMap((m) => (m.type === 'text' ? [m.token] : [])).join('');
    expect(spoken).toBe("I'm connecting you with someone from the team now.");
    expect(sent.at(-1)?.type).toBe('end');
  });

  it('speaks a fixed goodbye when an end reply was silent, and nothing extra when it was not', async () => {
    const silent: Script = async function* () {
      yield meta();
    };
    const first = setup(silent);
    first.ctx.pendingAction = { type: 'end', reason: 'goodbye' };
    await first.session.handle(prompt('Bye'));
    const spoken = first.sent.flatMap((m) => (m.type === 'text' ? [m.token] : [])).join('');
    expect(spoken).toBe('Take care. Goodbye.');

    const second = setup(simple);
    second.ctx.pendingAction = { type: 'end', reason: 'goodbye' };
    await second.session.handle(prompt('Bye'));
    const said = second.sent.flatMap((m) => (m.type === 'text' ? [m.token] : [])).join('');
    expect(said).toBe('Hello there');
  });

  it('sends a plain end for an end action', async () => {
    const { session, sent, ctx } = setup(simple);
    ctx.pendingAction = { type: 'end', reason: 'goodbye' };

    await session.handle(prompt('Bye'));

    expect(sent.at(-1)).toEqual({ type: 'end' });
  });

  it('ends the call when both sides said goodbye even without end_call', async () => {
    const farewell: Script = async function* () {
      yield meta();
      yield text('Goodbye Harold, take care!');
    };
    const { session, sent } = setup(farewell);
    await session.handle(prompt('I have to go now. Goodbye!'));
    expect(sent.at(-1)).toEqual({ type: 'end' });
  });

  it('keeps the call open when only one side said goodbye', async () => {
    const { session, sent } = setup(simple);
    await session.handle(prompt('Goodbye for now, but one more thing.'));
    expect(sent.some((m) => m.type === 'end')).toBe(false);
  });

  it.each([
    ['Bye!', 'Bye-bye, Margaret.', true],
    ['Talk to you tomorrow.', 'Goodbye, talk soon!', true],
    ['Goodbye', 'Before you go, did you eat lunch?', false],
    ['My neighbor said goodbye to her cat', 'Oh, that sounds sad.', false],
  ])('isMutualGoodbye(%j, %j) is %s', (user, reply, expected) => {
    expect(isMutualGoodbye(user, reply)).toBe(expected);
  });
});

describe('RelaySession failures', () => {
  const failing: Script = async function* () {
    yield* [];
    throw new AllProvidersFailedError([new Error('down')]);
  };

  it('speaks the retry line after the first failure, then closes after the second', async () => {
    const { session, sent, onAgentFailure, turns } = setup(failing);

    await session.handle(prompt('One'));
    expect(sent).toEqual([
      { type: 'text', token: CANNED.retry, last: false },
      { type: 'text', token: '', last: true },
    ]);
    expect(onAgentFailure).not.toHaveBeenCalled();
    expect(turns.at(-1)).toMatchObject({ text: CANNED.retry, failed: true });

    sent.length = 0;
    await session.handle(prompt('Two'));
    expect(sent).toEqual([
      { type: 'text', token: CANNED.closeAfterFailures, last: false },
      { type: 'text', token: '', last: true },
      { type: 'end' },
    ]);
    expect(onAgentFailure).toHaveBeenCalledTimes(1);
    expect(session.history.at(-1)).toEqual({
      role: 'assistant',
      content: CANNED.closeAfterFailures,
    });
  });

  it('speaks the bridge line when the failure came after part of a reply', async () => {
    const { session, sent } = setup(async function* () {
      yield meta();
      yield text('Well');
      throw new AllProvidersFailedError([new Error('down')], 'Well');
    });

    await session.handle(prompt('One'));

    expect(sent.at(-2)).toEqual({ type: 'text', token: CANNED.bridge, last: false });
    expect(sent.at(-1)).toEqual({ type: 'text', token: '', last: true });
  });

  it('resets the failure count after a successful reply', async () => {
    let failNext = true;
    const { session, sent, onAgentFailure } = setup(async function* () {
      if (failNext) {
        failNext = false;
        throw new Error('boom');
      }
      yield meta();
      yield text('ok');
    });

    await session.handle(prompt('One'));
    await session.handle(prompt('Two'));
    failNext = true;
    sent.length = 0;
    await session.handle(prompt('Three'));

    expect(sent[0]).toEqual({ type: 'text', token: CANNED.retry, last: false });
    expect(onAgentFailure).not.toHaveBeenCalled();
  });
});

describe('RelaySession delayed end and time limit', () => {
  /** A manual timer: callbacks run when the test calls `fire`. */
  function manualTimer() {
    const pending: { run: () => void; ms: number; cancelled: boolean }[] = [];
    const setTimer: SetTimer = (run, ms) => {
      const entry = { run, ms, cancelled: false };
      pending.push(entry);
      return () => {
        entry.cancelled = true;
      };
    };
    const fire = (): void => {
      for (const entry of pending) if (!entry.cancelled) entry.run();
    };
    return { pending, setTimer, fire };
  }

  it('estimates speech time from the text length with a 15 second cap', () => {
    expect(speechDelayMs('')).toBe(600);
    expect(speechDelayMs('x'.repeat(100))).toBe(600 + 6500);
    expect(speechDelayMs('x'.repeat(5000))).toBe(15000);
  });

  it('sends end for a crisis script only after the speech delay', async () => {
    const timer = manualTimer();
    const { session, sent } = setup(simple, {
      endDelayMs: speechDelayMs,
      setTimer: timer.setTimer,
    });

    await session.handle(prompt('I have chest pain'));

    expect(sent.map((m) => m.type)).toEqual(['text', 'text']);
    expect(timer.pending[0]?.ms).toBe(speechDelayMs(CRISIS_SCRIPTS.medical_emergency));
    timer.fire();
    expect(sent.at(-1)?.type).toBe('end');
  });

  it('delays end after the final reply of a pending action', async () => {
    const timer = manualTimer();
    const { session, sent, ctx } = setup(simple, {
      endDelayMs: speechDelayMs,
      setTimer: timer.setTimer,
    });
    ctx.pendingAction = { type: 'end', reason: 'goodbye' };

    await session.handle(prompt('Bye'));

    expect(sent.some((m) => m.type === 'end')).toBe(false);
    expect(timer.pending[0]?.ms).toBe(speechDelayMs('Hello there'));
    timer.fire();
    expect(sent.at(-1)).toEqual({ type: 'end' });
  });

  it('does not send a delayed end after the session is closed', async () => {
    const timer = manualTimer();
    const { session, sent } = setup(simple, { endDelayMs: speechDelayMs, setTimer: timer.setTimer });
    await session.handle(prompt('I have chest pain'));

    session.close();
    timer.fire();

    expect(sent.some((m) => m.type === 'end')).toBe(false);
  });

  it('timeUp aborts a hanging reply, speaks the closing line and ends after speech', async () => {
    const timer = manualTimer();
    let signal: AbortSignal | undefined;
    const { session, sent } = setup(
      async function* (req) {
        signal = req.signal;
        yield meta();
        await untilAborted(req.signal);
      },
      { endDelayMs: speechDelayMs, setTimer: timer.setTimer },
    );

    const pending = session.handle(prompt('Hello'));
    await tick();
    session.timeUp();
    await pending;

    expect(signal?.aborted).toBe(true);
    expect(sent).toEqual([
      { type: 'text', token: CANNED.timeUp, last: false },
      { type: 'text', token: '', last: true },
    ]);
    timer.fire();
    expect(sent.at(-1)).toEqual({ type: 'end' });
    expect(session.history.at(-1)).toEqual({ role: 'assistant', content: CANNED.timeUp });
  });

  it('timeUp does nothing once the call is already ending', async () => {
    const { session, sent } = setup(simple);
    await session.handle(prompt('I have chest pain'));
    const count = sent.length;

    session.timeUp();

    expect(sent).toHaveLength(count);
  });
});

describe('RelaySession empty and filler turns', () => {
  it('stores and publishes no turn for a reply that only called a tool', async () => {
    const silent: Script = async function* () {
      yield meta();
    };
    const { session, turns } = setup(silent);
    await session.handle(prompt('Hello'));
    expect(turns.map((turn) => turn.role)).toEqual(['user']);
  });

  it('records the greeting as the first assistant turn and in the history', () => {
    const { session, turns } = setup(simple);
    session.recordGreeting('  Hi, this is Wren.  ');
    session.recordGreeting('   ');
    expect(turns).toEqual([
      { idx: 0, role: 'assistant', text: 'Hi, this is Wren.', interrupted: false, hedged: false, fallback: false },
    ]);
    expect(session.history).toEqual([{ role: 'assistant', content: 'Hi, this is Wren.' }]);
  });

  it.each(['hmm', 'Uh.', 'um...', 'Uh-huh', 'mm', 'Erm,', 'hmm, uh'])('treats %j as filler', (value) => {
    expect(isFiller(value)).toBe(true);
  });

  it.each(['', 'hmm yes', 'I am fine', 'ummm hello'])('does not treat %j as filler', (value) => {
    expect(isFiller(value)).toBe(false);
  });

  it('keeps a filler prompt for the next prompt instead of replying', async () => {
    const { session, requests, turns } = setup(simple);
    await session.handle(prompt('Hmm.'));
    expect(requests).toHaveLength(0);
    expect(turns).toHaveLength(0);

    await session.handle(prompt('I think so'));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.messages).toEqual([{ role: 'user', content: 'Hmm. I think so' }]);
  });
});

describe('RelaySession silence checks', () => {
  function manualTimer() {
    const pending: { run: () => void; ms: number; cancelled: boolean }[] = [];
    const setTimer: SetTimer = (run, ms) => {
      const entry = {
        run: () => {
          entry.cancelled = true;
          run();
        },
        ms,
        cancelled: false,
      };
      pending.push(entry);
      return () => {
        entry.cancelled = true;
      };
    };
    /** Runs the one live timer, as if its delay had passed. */
    const fireLive = (): void => {
      const live = pending.filter((entry) => !entry.cancelled);
      expect(live).toHaveLength(1);
      live[0]?.run();
    };
    const live = () => pending.filter((entry) => !entry.cancelled);
    return { pending, setTimer, fireLive, live };
  }

  function build(seconds: number) {
    const timer = manualTimer();
    const sent: OutgoingMessage[] = [];
    const turns: TurnRecord[] = [];
    const ctx: CallContext = {
      callId: 7,
      direction: 'inbound',
      purpose: 'inbound',
      verified: true,
      verifyFailures: 0,
    };
    const router: ReplyRouter = {
      stream: () => simple({} as RouteRequest),
      forgetCall: vi.fn(),
    };
    const session = new RelaySession({
      send: (message) => sent.push(message),
      router,
      ctx,
      taskClass: 'conversation',
      callKey: '7',
      buildInstructions: () => 'test',
      tools: {},
      endDelayMs: () => 0,
      setTimer: timer.setTimer,
      silencePromptS: seconds,
      onTurn: (turn) => turns.push(turn),
    });
    return { timer, sent, turns, session, ctx };
  }

  it('waits for the speech and then the silence window after a reply', async () => {
    const { timer, session } = build(10);
    await session.handle(prompt('Hi'));
    expect(timer.live()).toHaveLength(1);
    expect(timer.live()[0]?.ms).toBe(speechDelayMs('Hello there') + 10_000);
  });

  it('asks twice, then says goodbye and ends the call', async () => {
    const { timer, session, sent, turns } = build(10);
    await session.handle(prompt('Hi'));
    sent.length = 0;

    timer.fireLive();
    expect(sent).toEqual([
      { type: 'text', token: CANNED.stillThere, last: false },
      { type: 'text', token: '', last: true },
    ]);
    timer.fireLive();
    expect(sent.at(-1)).toEqual({ type: 'text', token: '', last: true });
    expect(sent.some((m) => m.type === 'text' && m.token === CANNED.stillThereAgain)).toBe(true);
    expect(sent.some((m) => m.type === 'end')).toBe(false);

    timer.fireLive();
    expect(sent.some((m) => m.type === 'text' && m.token === CANNED.silenceGoodbye)).toBe(true);
    expect(sent.at(-1)).toEqual({ type: 'end' });
    expect(turns.map((turn) => turn.text).slice(-3)).toEqual([
      CANNED.stillThere,
      CANNED.stillThereAgain,
      CANNED.silenceGoodbye,
    ]);
    expect(timer.live()).toHaveLength(0);
  });

  it.each([
    ['a partial prompt', prompt('I was', false)],
    ['an interrupt', interrupt('Hello')],
    ['a filler prompt', prompt('hmm')],
  ])('restarts the timer for %s without speaking', async (_name, frame) => {
    const { timer, session, sent } = build(10);
    await session.handle(prompt('Hi'));
    const before = timer.pending.length;
    sent.length = 0;

    await session.handle(frame);

    expect(sent).toEqual([]);
    expect(timer.pending.length).toBeGreaterThan(before);
    expect(timer.live()).toHaveLength(1);
    expect(timer.live()[0]?.ms).toBe(10_000);
  });

  it('starts counting again once the caller answers a check', async () => {
    const { timer, session, sent } = build(10);
    await session.handle(prompt('Hi'));
    timer.fireLive();
    await session.handle(prompt('Yes, sorry'));
    sent.length = 0;
    timer.fireLive();
    expect(sent.some((m) => m.type === 'text' && m.token === CANNED.stillThere)).toBe(true);
  });

  it('does not run a check while a reply is streaming', async () => {
    const timer = manualTimer();
    const router: ReplyRouter = {
      stream: (req) =>
        (async function* () {
          yield meta();
          yield text('Let me think');
          await untilAborted(req.signal);
        })(),
      forgetCall: vi.fn(),
    };
    const sent: OutgoingMessage[] = [];
    const session = new RelaySession({
      send: (message) => sent.push(message),
      router,
      ctx: { callId: 1, direction: 'inbound', purpose: 'inbound', verified: true, verifyFailures: 0 },
      taskClass: 'conversation',
      callKey: '1',
      buildInstructions: () => 'test',
      tools: {},
      setTimer: timer.setTimer,
      silencePromptS: 10,
    });
    const handled = session.handle(prompt('Hi'));
    await tick();
    expect(timer.live()).toHaveLength(0);
    session.close();
    await handled;
  });

  it('never checks once the call is ending for a handoff', async () => {
    const { timer, session, sent, ctx } = build(10);
    ctx.pendingAction = {
      type: 'handoff',
      reason: 'wants a person',
      reasonCode: 'explicit_request',
      summary: 'Asked for a person.',
    };
    await session.handle(prompt('Can I talk to a person'));
    expect(sent.at(-1)?.type).toBe('end');
    expect(timer.live()).toHaveLength(0);
  });

  it('never checks after close and stays off when silencePromptS is 0', async () => {
    const closed = build(10);
    await closed.session.handle(prompt('Hi'));
    closed.session.close();
    expect(closed.timer.live()).toHaveLength(0);

    const off = build(0);
    await off.session.handle(prompt('Hi'));
    expect(off.timer.pending).toHaveLength(0);
  });

  it('times the first check from the greeting', () => {
    const { timer, session } = build(10);
    session.recordGreeting('Hi, this is Wren.');
    expect(timer.live()[0]?.ms).toBe(speechDelayMs('Hi, this is Wren.') + 10_000);
  });

  it('waits longer for the first caller turn, then uses the regular window', async () => {
    const timer = manualTimer();
    const router: ReplyRouter = { stream: () => simple({} as RouteRequest), forgetCall: vi.fn() };
    const session = new RelaySession({
      send: () => undefined,
      router,
      ctx: { callId: 7, direction: 'outbound', purpose: 'checkin', verified: true, verifyFailures: 0 },
      taskClass: 'conversation',
      callKey: '7',
      buildInstructions: () => 'test',
      tools: {},
      endDelayMs: () => 0,
      setTimer: timer.setTimer,
      silencePromptS: 10,
      silenceFirstPromptS: 20,
    });
    session.recordGreeting('Hi, this is Wren.');
    expect(timer.live()[0]?.ms).toBe(speechDelayMs('Hi, this is Wren.') + 20_000);

    await session.handle(prompt('Hi'));
    expect(timer.live()[0]?.ms).toBe(speechDelayMs('Hello there') + 10_000);
  });

  it('does not fire the first check before the longer wait has passed', () => {
    vi.useFakeTimers();
    try {
      const sent: OutgoingMessage[] = [];
      const router: ReplyRouter = { stream: () => simple({} as RouteRequest), forgetCall: vi.fn() };
      const session = new RelaySession({
        send: (message) => sent.push(message),
        router,
        ctx: { callId: 7, direction: 'outbound', purpose: 'checkin', verified: true, verifyFailures: 0 },
        taskClass: 'conversation',
        callKey: '7',
        buildInstructions: () => 'test',
        tools: {},
        silencePromptS: 10,
        silenceFirstPromptS: 20,
      });
      session.recordGreeting('Hi.');
      const greetingMs = speechDelayMs('Hi.');
      vi.advanceTimersByTime(greetingMs + 15_000);
      expect(sent).toEqual([]);
      vi.advanceTimersByTime(5_000);
      expect(sent.some((m) => m.type === 'text' && m.token === CANNED.stillThere)).toBe(true);
      session.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('RelaySession hang-up and relay errors', () => {
  it('stores what was sent of a reply cut off by a hang-up as an interrupted turn', async () => {
    const { session, sent, turns } = setup(async function* (req) {
      yield meta();
      yield text('I am glad you called, ');
      await untilAborted(req.signal);
    });
    const handled = session.handle(prompt('Hi'));
    await tick();

    session.close();
    await handled;

    expect(turns.at(-1)).toMatchObject({
      role: 'assistant',
      text: 'I am glad you called, ',
      interrupted: true,
    });
    expect(session.turns[0]?.interrupted).toBe(true);
    // Nothing more is sent after the hang-up.
    expect(sent.some((m) => m.type === 'end')).toBe(false);
    await session.handle(prompt('Hello?'));
    expect(turns.filter((turn) => turn.role === 'user')).toHaveLength(1);
  });

  it('logs and counts a non-fatal relay error and keeps the call going', async () => {
    const log = vi.fn();
    const sent: OutgoingMessage[] = [];
    const session = new RelaySession({
      send: (message) => sent.push(message),
      router: { stream: () => simple({} as RouteRequest), forgetCall: vi.fn() },
      ctx: { callId: 1, direction: 'inbound', purpose: 'inbound', verified: true, verifyFailures: 0 },
      taskClass: 'conversation',
      callKey: '1',
      buildInstructions: () => 'test',
      tools: {},
      endDelayMs: () => 0,
      log,
    });

    await session.handle(JSON.stringify({ type: 'error', description: 'Unable to synthesize one token' }));
    await session.handle(JSON.stringify({ type: 'error', description: 'Slow audio' }));

    expect(session.relayErrors).toBe(2);
    expect(log).toHaveBeenCalledWith('relay.error', { description: 'Slow audio', count: 2 });
    expect(sent).toEqual([]);
    await session.handle(prompt('Hi'));
    expect(sent.at(0)).toMatchObject({ type: 'text' });
  });

  it('ends gracefully on a fatal relay error and raises the agent-failure alert', async () => {
    const { session, sent, onAgentFailure, turns } = setup(simple);

    await session.handle(
      JSON.stringify({ type: 'error', description: 'Fatal: speech provider unauthorized' }),
    );

    expect(sent).toEqual([
      { type: 'text', token: CANNED.closeAfterFailures, last: false },
      { type: 'text', token: '', last: true },
      { type: 'end' },
    ]);
    expect(onAgentFailure).toHaveBeenCalledTimes(1);
    expect(turns.at(-1)).toMatchObject({ text: CANNED.closeAfterFailures, failed: true });

    await session.handle(JSON.stringify({ type: 'error', description: 'Fatal again' }));
    expect(onAgentFailure).toHaveBeenCalledTimes(1);
    expect(sent.filter((m) => m.type === 'end')).toHaveLength(1);
  });

  it.each([
    ['Fatal error', true],
    ['Unsupported language', true],
    ['Invalid message received', false],
    ['Slow audio', false],
  ])('classifies %j as fatal: %s', (description, fatal) => {
    expect(isFatalRelayError(description)).toBe(fatal);
  });
});
