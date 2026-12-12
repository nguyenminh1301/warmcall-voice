import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import {
  PROBE_SCENARIOS,
  measureTurn,
  summarize,
  type ProbeResult,
  type ProbeScenario,
} from '../src/llm/probe.js';
import { SPIKE_SYSTEM_PROMPT } from '../src/llm/spike-prompt.js';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 7, text: 7, reasoning: undefined },
};
const finish = { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage };

function modelWithChunks(chunks: unknown[]) {
  return new MockLanguageModelV4({
    doStream: () => Promise.resolve({ stream: simulateReadableStream({ chunks }) }),
  } as ConstructorParameters<typeof MockLanguageModelV4>[0]);
}

// Clock that advances 100 ms on every read: start = 0, then 100, 200, ...
function steppingClock() {
  let t = -100;
  return () => (t += 100);
}

const scenario = (name: ProbeScenario['name']): ProbeScenario => {
  const found = PROBE_SCENARIOS.find((s) => s.name === name);
  if (!found) throw new Error(`missing scenario ${name}`);
  return found;
};

describe('measureTurn', () => {
  it('measures time to the first non-empty text delta', async () => {
    const model = modelWithChunks([
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: '' },
      { type: 'text-delta', id: 't', delta: 'Hello' },
      { type: 'text-end', id: 't' },
      finish,
    ]);
    const result = await measureTurn(model, scenario('greeting'), { now: steppingClock() });
    expect(result.firstOutput).toBe('text');
    expect(result.toolCalled).toBe(false);
    expect(result.outputTokens).toBe(7);
    expect(result.error).toBeNull();
    // Reads: start, first non-empty delta, end of stream.
    expect(result.ttftMs).toBe(100);
    expect(result.totalMs).toBe(200);
  });

  it('counts a schedule_call tool reply with time at tool-input-start', async () => {
    const model = modelWithChunks([
      { type: 'tool-input-start', id: 'c1', toolName: 'schedule_call' },
      { type: 'tool-input-delta', id: 'c1', delta: '{"when":"tomorrow 6 am","reason":"wake up"}' },
      { type: 'tool-input-end', id: 'c1' },
      {
        type: 'tool-call',
        toolCallId: 'c1',
        toolName: 'schedule_call',
        input: '{"when":"tomorrow 6 am","reason":"wake up"}',
      },
      { ...finish, finishReason: { unified: 'tool-calls', raw: 'tool_calls' } },
    ]);
    const result = await measureTurn(model, scenario('tool'), { now: steppingClock() });
    expect(result.firstOutput).toBe('tool');
    expect(result.toolCalled).toBe(true);
    expect(result.ttftMs).toBe(100);
  });

  it('returns stream error parts without throwing', async () => {
    const model = modelWithChunks([{ type: 'error', error: new Error('provider down') }]);
    const result = await measureTurn(model, scenario('greeting'), { now: steppingClock() });
    expect(result.error).toBe('provider down');
    expect(result.ttftMs).toBeNull();
  });

  it('sends the system prompt and only offers tools when the scenario uses them', async () => {
    const plain = modelWithChunks([{ type: 'text-start', id: 't' }, finish]);
    await measureTurn(plain, scenario('greeting'));
    const plainCall = plain.doStreamCalls[0];
    expect(JSON.stringify(plainCall?.prompt)).toContain(SPIKE_SYSTEM_PROMPT);
    expect(plainCall?.tools ?? []).toHaveLength(0);

    const withTools = modelWithChunks([{ type: 'text-start', id: 't' }, finish]);
    await measureTurn(withTools, scenario('tool'));
    const names = (withTools.doStreamCalls[0]?.tools ?? []).map((t) => t.name);
    expect(names).toContain('schedule_call');
  });
});

describe('summarize', () => {
  const run = (ttftMs: number, extra: Partial<ProbeResult> = {}): ProbeResult => ({
    ttftMs,
    totalMs: ttftMs * 2,
    firstOutput: 'text',
    toolCalled: false,
    outputTokens: 5,
    error: null,
    ...extra,
  });

  it('computes nearest-rank percentiles, excludes errors and reports tool rate only for tool', () => {
    const rows = summarize([
      ...[100, 200, 300, 400, 500].map((ms) => ({ target: 'a', scenario: 'greeting', result: run(ms) })),
      { target: 'a', scenario: 'greeting', result: run(9999, { error: 'boom' }) },
      { target: 'a', scenario: 'tool', result: run(100, { toolCalled: true }) },
      { target: 'a', scenario: 'tool', result: run(300) },
    ]);
    const greeting = rows.find((r) => r.scenario === 'greeting');
    expect(greeting).toMatchObject({
      runs: 6,
      errors: 1,
      medianTtftMs: 300,
      p90TtftMs: 500,
      medianTotalMs: 600,
      toolCalledRate: null,
    });
    const tool = rows.find((r) => r.scenario === 'tool');
    expect(tool).toMatchObject({ runs: 2, errors: 0, medianTtftMs: 100, toolCalledRate: 0.5 });
  });
});

describe('PROBE_SCENARIOS', () => {
  it('long-context has eleven alternating messages ending with a user turn', () => {
    const { messages } = scenario('long-context');
    expect(messages).toHaveLength(11);
    expect(messages.at(-1)?.role).toBe('user');
    messages.forEach((m, i) => expect(m.role).toBe(i % 2 === 0 ? 'user' : 'assistant'));
  });
});
