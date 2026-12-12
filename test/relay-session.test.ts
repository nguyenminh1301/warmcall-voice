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
import { RelaySession, type TurnRecord } from '../src/relay/session.js';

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

function setup(script: Script, options: { now?: () => number; ctx?: Partial<CallContext> } = {}) {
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
      { type: 'text', token: 'Hello', last: false },
      { type: 'text', token: ' there', last: false },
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
    expect(log).toHaveBeenCalledWith('relay.error', { description: 'bad' });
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
    expect(sent.at(-1)).toEqual({ type: 'text', token: 'Hello there, how', last: false });
    expect(turns.at(-1)).toMatchObject({
      role: 'assistant',
      text: 'Hello there, how',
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
    ctx.pendingAction = { type: 'handoff', reason: 'caller asked for staff', summary: 'Wants a nurse' };

    await session.handle(prompt('Get me a nurse'));

    expect(sent.at(-2)).toEqual({ type: 'text', token: '', last: true });
    expect(sent.at(-1)).toEqual({
      type: 'end',
      handoffData: JSON.stringify({ reason: 'caller asked for staff', summary: 'Wants a nurse' }),
    });
    expect(ctx.pendingAction).toBeUndefined();
  });

  it('sends a plain end for an end action', async () => {
    const { session, sent, ctx } = setup(simple);
    ctx.pendingAction = { type: 'end', reason: 'goodbye' };

    await session.handle(prompt('Bye'));

    expect(sent.at(-1)).toEqual({ type: 'end' });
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
