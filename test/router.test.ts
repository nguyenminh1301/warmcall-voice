import { APICallError, simulateReadableStream, tool } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { ProviderHealth } from '../src/llm/router/health.js';
import { buildRegistry } from '../src/llm/router/registry.js';
import {
  AllProvidersFailedError,
  CONTINUE_PROMPT,
  LlmRouter,
} from '../src/llm/router/router.js';
import type {
  ProviderEntry,
  RequestMetric,
  RouteRequest,
  RouterEvent,
} from '../src/llm/router/types.js';

const usage = (input = 1, output = 1) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

const finish = (reason: 'stop' | 'tool-calls' = 'stop', input = 1, output = 1) => ({
  type: 'finish',
  finishReason: { unified: reason, raw: reason },
  usage: usage(input, output),
});

const textChunks = (deltas: string[], input = 1, output = 1): unknown[] => [
  { type: 'text-start', id: 't' },
  ...deltas.map((delta) => ({ type: 'text-delta', id: 't', delta })),
  { type: 'text-end', id: 't' },
  finish('stop', input, output),
];

const toolCallChunks = (): unknown[] => [
  { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: '{}' },
  finish('tool-calls'),
];

interface Script {
  chunks?: unknown[];
  initialDelayInMs?: number;
  chunkDelayInMs?: number;
  reject?: Error;
}

/** A mock model whose n-th call follows the n-th script (the last one repeats). */
function mockModel(...scripts: Script[]): MockLanguageModelV4 {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: () => {
      const script = scripts[Math.min(call, scripts.length - 1)] as Script;
      call += 1;
      if (script.reject !== undefined) return Promise.reject(script.reject);
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: script.chunks ?? [],
          initialDelayInMs: script.initialDelayInMs ?? null,
          chunkDelayInMs: script.chunkDelayInMs ?? null,
        }),
      });
    },
  } as ConstructorParameters<typeof MockLanguageModelV4>[0]);
}

function entryFor(
  id: ProviderEntry['id'],
  model: MockLanguageModelV4,
  overrides: Partial<ProviderEntry> = {},
): ProviderEntry {
  return {
    id,
    modelId: `${id}-model`,
    model,
    classes: ['conversation', 'dev', 'postcall'],
    priority: id === 'google' ? 1 : id === 'deepseek' ? 2 : 3,
    paid: false,
    ...overrides,
  };
}

function apiError(statusCode: number, headers?: Record<string, string>): APICallError {
  return new APICallError({
    message: `status ${statusCode}`,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
    ...(headers === undefined ? {} : { responseHeaders: headers }),
  });
}

function setup(entries: ProviderEntry[], options: { hedgeMs?: number; cap?: number } = {}) {
  const clock = { t: Date.UTC(2026, 0, 1, 12, 0, 0) };
  const now = () => clock.t;
  const health = new ProviderHealth({
    now,
    windowSize: 20,
    defaultCooldownMs: 30_000,
    geminiReserve: 0.15,
    ...(options.cap === undefined ? {} : { dailySpendCapUsd: options.cap }),
  });
  const metrics: RequestMetric[] = [];
  const router = new LlmRouter({
    entries,
    health,
    hedgeMs: options.hedgeMs ?? 5_000,
    now,
    onMetric: (metric) => metrics.push(metric),
  });
  return { clock, health, router, metrics };
}

function request(overrides: Partial<RouteRequest> = {}): RouteRequest {
  return {
    taskClass: 'conversation',
    instructions: 'Be brief.',
    messages: [{ role: 'user', content: 'hello' }],
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function collect(iterable: AsyncIterable<RouterEvent>): Promise<RouterEvent[]> {
  const events: RouterEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const textOf = (events: RouterEvent[]): string =>
  events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');

const metaOf = (events: RouterEvent[]) =>
  events.flatMap((event) => (event.type === 'meta' ? [event] : []));

describe('LlmRouter ranking', () => {
  it('prefers the provider with the lower median time to first token', async () => {
    const slow = mockModel({ chunks: textChunks(['slow']) });
    const fast = mockModel({ chunks: textChunks(['fast']) });
    const { router, health } = setup([entryFor('google', slow), entryFor('deepseek', fast)]);
    health.recordSuccess(entryFor('google', slow), 800, 0);
    health.recordSuccess(entryFor('deepseek', fast), 100, 0);

    const events = await collect(router.stream(request()));

    expect(textOf(events)).toBe('fast');
    expect(slow.doStreamCalls).toHaveLength(0);
  });

  it('tries an unmeasured provider before measured ones so it gets measured', async () => {
    const google = mockModel({ chunks: textChunks(['g']) });
    const deepseek = mockModel({ chunks: textChunks(['d']) });
    const { router, health } = setup([entryFor('google', google), entryFor('deepseek', deepseek)]);
    health.recordSuccess(entryFor('google', google), 400, 0);

    expect(textOf(await collect(router.stream(request())))).toBe('d');
  });

  it('keeps an unmeasured last-resort provider behind measured ones', async () => {
    const google = mockModel({ chunks: textChunks(['g']) });
    const openrouter = mockModel({ chunks: textChunks(['o']) });
    const { router, health } = setup([
      entryFor('google', google),
      entryFor('openrouter', openrouter, { explore: false }),
    ]);
    health.recordSuccess(entryFor('google', google), 900, 0);

    expect(textOf(await collect(router.stream(request())))).toBe('g');
    expect(openrouter.doStreamCalls).toHaveLength(0);
  });

  it('orders post-call work by priority, with DeepSeek first, and never by latency', async () => {
    const google = mockModel({ chunks: textChunks(['g']) });
    const deepseek = mockModel({ chunks: textChunks(['d']) });
    const entries = [
      entryFor('google', google),
      entryFor('deepseek', deepseek, { paid: true, classPriority: { postcall: 0 } }),
    ];
    const { router, health } = setup(entries);
    health.recordSuccess(entries[0] as ProviderEntry, 50, 0);
    health.recordSuccess(entries[1] as ProviderEntry, 900, 0);

    expect(textOf(await collect(router.stream(request({ taskClass: 'postcall' }))))).toBe('d');
  });

  it('keeps using the provider that served the previous turn of the same call', async () => {
    const a = mockModel({ chunks: textChunks(['a']) });
    const b = mockModel({ chunks: textChunks(['b']) });
    const entryA = entryFor('google', a);
    const entryB = entryFor('deepseek', b);
    const { router, health } = setup([entryA, entryB]);
    health.recordSuccess(entryA, 900, 0);
    health.recordSuccess(entryB, 100, 0);

    expect(textOf(await collect(router.stream(request({ callId: 'call-1' }))))).toBe('b');

    // Provider A now looks much faster, but call-1 stays on B.
    for (let i = 0; i < 20; i += 1) {
      health.recordSuccess(entryA, 10, 0);
      health.recordSuccess(entryB, 500, 0);
    }
    expect(textOf(await collect(router.stream(request({ callId: 'call-1' }))))).toBe('b');
    expect(textOf(await collect(router.stream(request({ callId: 'call-2' }))))).toBe('a');
  });
});

describe('LlmRouter hedging', () => {
  it('asks the second provider after hedgeMs and streams whichever answers first', async () => {
    const slow = mockModel({ chunks: textChunks(['slow']), initialDelayInMs: 400 });
    const fast = mockModel({ chunks: textChunks(['fast']) });
    const { router, metrics } = setup([entryFor('google', slow), entryFor('deepseek', fast)], {
      hedgeMs: 20,
    });

    const events = await collect(router.stream(request()));

    expect(textOf(events)).toBe('fast');
    expect(metaOf(events)[0]).toMatchObject({ provider: 'deepseek', hedged: true, continued: false });
    expect(slow.doStreamCalls).toHaveLength(1);
    expect(slow.doStreamCalls[0]?.abortSignal?.aborted).toBe(true);
    expect(fast.doStreamCalls[0]?.abortSignal?.aborted).toBeFalsy();
    const loser = metrics.find((metric) => metric.provider === 'google');
    expect(loser?.error).toMatch(/aborted/);
    expect(metrics.find((metric) => metric.provider === 'deepseek')).toMatchObject({
      hedged: true,
      fallback: false,
    });
  });

  it('lets the first provider win when it answers before hedgeMs and never calls the second', async () => {
    const first = mockModel({ chunks: textChunks(['one']), initialDelayInMs: 5 });
    const second = mockModel({ chunks: textChunks(['two']) });
    const { router } = setup([entryFor('google', first), entryFor('deepseek', second)], {
      hedgeMs: 300,
    });

    const events = await collect(router.stream(request()));

    expect(textOf(events)).toBe('one');
    expect(metaOf(events)[0]?.hedged).toBe(false);
    expect(second.doStreamCalls).toHaveLength(0);
  });

  it('keeps the first provider when it answers after the hedge but before the second', async () => {
    const first = mockModel({ chunks: textChunks(['one']), initialDelayInMs: 60 });
    const second = mockModel({ chunks: textChunks(['two']), initialDelayInMs: 400 });
    const { router } = setup([entryFor('google', first), entryFor('deepseek', second)], {
      hedgeMs: 20,
    });

    const events = await collect(router.stream(request()));

    expect(textOf(events)).toBe('one');
    expect(second.doStreamCalls[0]?.abortSignal?.aborted).toBe(true);
  });

  it('runs only the winning attempt\'s tool', async () => {
    const execute = vi.fn(() => Promise.resolve({ ok: true }));
    const tools = { lookup: tool({ inputSchema: z.object({}), execute }) };
    const slow = mockModel({ chunks: toolCallChunks(), initialDelayInMs: 150 });
    const fast = mockModel({ chunks: toolCallChunks() }, { chunks: textChunks(['done']) });
    const { router } = setup([entryFor('google', slow), entryFor('deepseek', fast)], {
      hedgeMs: 20,
    });

    const events = await collect(router.stream(request({ tools })));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(textOf(events)).toBe('done');
    expect(execute).toHaveBeenCalledTimes(1);
    const response = events.find((event) => event.type === 'response');
    expect(JSON.stringify(response)).toContain('lookup');
    expect(JSON.stringify(response)).toContain('done');
  });

  it('stops after a step that called a stop tool and never requests another step', async () => {
    const execute = vi.fn(() => Promise.resolve({ ok: true }));
    const tools = {
      transfer_to_human: tool({ inputSchema: z.object({}), execute }),
    };
    const model = mockModel(
      {
        chunks: [
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'I can connect you.' },
          { type: 'text-end', id: 't' },
          { type: 'tool-call', toolCallId: 'c1', toolName: 'transfer_to_human', input: '{}' },
          finish('tool-calls'),
        ],
      },
      { chunks: textChunks(['Connecting you now.']) },
    );
    const { router } = setup([entryFor('google', model)]);

    const events = await collect(
      router.stream(request({ tools, stopAfterTools: ['transfer_to_human', 'end_call'] })),
    );

    expect(textOf(events)).toBe('I can connect you.');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(model.doStreamCalls).toHaveLength(1);
  });

  it('puts a space between the text of consecutive steps', async () => {
    const execute = vi.fn(() => Promise.resolve({ ok: true }));
    const tools = { lookup: tool({ inputSchema: z.object({}), execute }) };
    const model = mockModel(
      {
        chunks: [
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Goodbye!' },
          { type: 'text-end', id: 't' },
          ...toolCallChunks(),
        ],
      },
      { chunks: textChunks(['Take care.']) },
    );
    const { router } = setup([entryFor('google', model)]);

    const events = await collect(router.stream(request({ tools })));

    expect(textOf(events)).toBe('Goodbye! Take care.');
  });

  it('moves to the next provider immediately when the first fails before any token', async () => {
    const broken = mockModel({ reject: apiError(500) });
    const healthy = mockModel({ chunks: textChunks(['ok']) });
    const { router, metrics } = setup([entryFor('google', broken), entryFor('deepseek', healthy)]);

    const started = Date.now();
    const events = await collect(router.stream(request()));

    expect(Date.now() - started).toBeLessThan(1_000);
    expect(textOf(events)).toBe('ok');
    expect(metaOf(events)[0]?.hedged).toBe(false);
    expect(metrics.find((metric) => metric.provider === 'google')?.error).toMatch(/500/);
    expect(metrics.find((metric) => metric.provider === 'deepseek')?.fallback).toBe(true);
  });
});

describe('LlmRouter cooldowns and limits', () => {
  it('skips a provider that answered 429 with Retry-After until it elapses, then probes once', async () => {
    const limited = mockModel(
      { reject: apiError(429, { 'Retry-After': '120' }) },
      { chunks: textChunks(['back']), initialDelayInMs: 80 },
    );
    const backup = mockModel({ chunks: textChunks(['backup']) });
    const { router, clock } = setup([entryFor('google', limited), entryFor('deepseek', backup)]);

    expect(textOf(await collect(router.stream(request())))).toBe('backup');
    expect(limited.doStreamCalls).toHaveLength(1);

    clock.t += 119_000;
    expect(textOf(await collect(router.stream(request())))).toBe('backup');
    expect(limited.doStreamCalls).toHaveLength(1);

    clock.t += 1_000;
    const probe = collect(router.stream(request()));
    await new Promise((resolve) => setTimeout(resolve, 20));
    // While the probe is in flight no other request may reach the provider.
    expect(textOf(await collect(router.stream(request())))).toBe('backup');
    expect(limited.doStreamCalls).toHaveLength(2);
    expect(textOf(await probe)).toBe('back');

    // The successful probe cleared the cooldown.
    expect(textOf(await collect(router.stream(request())))).toBe('back');
    expect(limited.doStreamCalls).toHaveLength(3);
  });

  it('doubles the cooldown when the probe fails too', async () => {
    const down = mockModel({ reject: apiError(503) });
    const backup = mockModel({ chunks: textChunks(['backup']) });
    const { router, clock } = setup([entryFor('google', down), entryFor('deepseek', backup)]);

    await collect(router.stream(request()));
    clock.t += 30_000;
    await collect(router.stream(request()));
    expect(down.doStreamCalls).toHaveLength(2);

    clock.t += 59_000;
    await collect(router.stream(request()));
    expect(down.doStreamCalls).toHaveLength(2);
    clock.t += 1_000;
    await collect(router.stream(request()));
    expect(down.doStreamCalls).toHaveLength(3);
  });

  it('keeps the daily reserve for conversation but not for developer tests', async () => {
    const model = mockModel({ chunks: textChunks(['hi']) });
    const entry = entryFor('google', model, { rpd: 10 });
    const { router, health } = setup([entry]);
    for (let i = 0; i < 9; i += 1) health.recordStart(entry);

    await expect(collect(router.stream(request({ taskClass: 'dev' })))).rejects.toBeInstanceOf(
      AllProvidersFailedError,
    );
    expect(textOf(await collect(router.stream(request({ taskClass: 'conversation' }))))).toBe('hi');
  });

  it('never uses a paid provider for dev requests', async () => {
    const model = mockModel({ chunks: textChunks(['hi']) });
    const { router } = setup([entryFor('deepseek', model, { paid: true })]);

    await expect(collect(router.stream(request({ taskClass: 'dev' })))).rejects.toBeInstanceOf(
      AllProvidersFailedError,
    );
    expect(model.doStreamCalls).toHaveLength(0);
  });

  it('stops using a paid provider once the daily spend cap is reached', async () => {
    const model = mockModel({ chunks: textChunks(['hi'], 1_000_000, 0) });
    const entry = entryFor('deepseek', model, { paid: true, priceInPerM: 0.4 });
    const { router } = setup([entry], { cap: 0.5 });

    expect(textOf(await collect(router.stream(request())))).toBe('hi'); // spends 0.40
    expect(textOf(await collect(router.stream(request())))).toBe('hi'); // spends 0.40 more
    await expect(collect(router.stream(request()))).rejects.toBeInstanceOf(AllProvidersFailedError);
    expect(model.doStreamCalls).toHaveLength(2);
  });
});

describe('LlmRouter failures', () => {
  it('continues a broken reply on the next provider without tools', async () => {
    const broken = mockModel({
      chunks: [
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: 'Hello there' },
        { type: 'error', error: apiError(503) },
      ],
    });
    const rescue = mockModel({ chunks: textChunks([', how are you?']) });
    const tools = { lookup: tool({ inputSchema: z.object({}), execute: () => ({}) }) };
    const { router, metrics } = setup([entryFor('google', broken), entryFor('deepseek', rescue)]);

    const events = await collect(router.stream(request({ tools })));

    expect(textOf(events)).toBe('Hello there, how are you?');
    const metas = metaOf(events);
    expect(metas.map((meta) => [meta.provider, meta.continued])).toEqual([
      ['google', false],
      ['deepseek', true],
    ]);
    const prompt = rescue.doStreamCalls[0]?.prompt ?? [];
    const serialized = JSON.stringify(prompt);
    expect(serialized).toContain('Hello there');
    expect(serialized).toContain(CONTINUE_PROMPT);
    expect(rescue.doStreamCalls[0]?.tools ?? []).toHaveLength(0);
    const response = events.at(-1);
    expect(response).toEqual({
      type: 'response',
      messages: [{ role: 'assistant', content: 'Hello there, how are you?' }],
    });
    expect(metrics.find((metric) => metric.provider === 'google')?.error).toMatch(/503/);
    expect(metrics.find((metric) => metric.provider === 'deepseek')?.fallback).toBe(true);
  });

  it('throws AllProvidersFailedError when every provider fails', async () => {
    const a = mockModel({ reject: apiError(500) });
    const b = mockModel({ reject: apiError(429) });
    const { router } = setup([entryFor('google', a), entryFor('deepseek', b)]);

    const failure = await collect(router.stream(request())).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AllProvidersFailedError);
    expect((failure as AllProvidersFailedError).causes).toHaveLength(2);
  });

  it('throws AllProvidersFailedError carrying the spoken text when the only provider dies mid-reply', async () => {
    const broken = mockModel({
      chunks: [
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: 'Well' },
        { type: 'error', error: apiError(500) },
      ],
    });
    const { router } = setup([entryFor('google', broken)]);
    const seen: RouterEvent[] = [];

    const failure = await (async () => {
      try {
        for await (const event of router.stream(request())) seen.push(event);
      } catch (error) {
        return error;
      }
      return undefined;
    })();

    expect(textOf(seen)).toBe('Well');
    expect(failure).toBeInstanceOf(AllProvidersFailedError);
    expect((failure as AllProvidersFailedError).partialText).toBe('Well');
  });

  it('treats an empty reply as a failure and tries the next provider', async () => {
    const empty = mockModel({ chunks: [finish()] });
    const healthy = mockModel({ chunks: textChunks(['ok']) });
    const { router } = setup([entryFor('google', empty), entryFor('deepseek', healthy)]);

    expect(textOf(await collect(router.stream(request())))).toBe('ok');
  });

  it('throws immediately when no provider serves the task class', async () => {
    const { router } = setup([]);
    await expect(collect(router.stream(request()))).rejects.toBeInstanceOf(AllProvidersFailedError);
  });
});

describe('LlmRouter metrics and cancellation', () => {
  it('emits one metric per attempt with tokens and an estimated cost', async () => {
    const model = mockModel({ chunks: textChunks(['hi'], 1_000, 2_000) });
    const entry = entryFor('deepseek', model, {
      paid: true,
      priceInPerM: 0.28,
      priceOutPerM: 0.42,
    });
    const { router, metrics, health } = setup([entry]);

    await collect(router.stream(request({ callId: 'c-9' })));

    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({
      callId: 'c-9',
      taskClass: 'conversation',
      provider: 'deepseek',
      model: 'deepseek-model',
      inputTokens: 1_000,
      outputTokens: 2_000,
      hedged: false,
      fallback: false,
    });
    expect(metrics[0]?.costUsd).toBeCloseTo(0.00028 + 0.00084, 8);
    expect(metrics[0]?.ttftMs).toBe(0);
    expect(metrics[0]?.error).toBeUndefined();
    expect(health.spentTodayUsd(entry)).toBeCloseTo(0.00112, 8);
  });

  it('costs free providers at zero', async () => {
    const model = mockModel({ chunks: textChunks(['hi'], 500, 500) });
    const { router, metrics } = setup([entryFor('google', model)]);
    await collect(router.stream(request()));
    expect(metrics[0]?.costUsd).toBe(0);
  });

  it('emits meta before the first text and the response last', async () => {
    const model = mockModel({ chunks: textChunks(['a', 'b']) });
    const { router } = setup([entryFor('google', model)]);

    const events = await collect(router.stream(request()));

    expect(events.map((event) => event.type)).toEqual(['meta', 'text', 'text', 'response']);
    expect(events.at(-1)).toMatchObject({
      type: 'response',
      messages: [{ role: 'assistant' }],
    });
  });

  it('passes instructions, messages and the abort signal to the model', async () => {
    const model = mockModel({ chunks: textChunks(['ok']) });
    const { router } = setup([entryFor('google', model)]);

    await collect(router.stream(request()));

    const call = model.doStreamCalls[0];
    expect(JSON.stringify(call?.prompt)).toContain('Be brief.');
    expect(JSON.stringify(call?.prompt)).toContain('hello');
    expect(call?.abortSignal).toBeDefined();
  });

  it('aborts the model call when the request signal aborts and does not blame the provider', async () => {
    const model = mockModel({ chunks: textChunks(['a', 'b', 'c', 'd']), chunkDelayInMs: 30 });
    const entry = entryFor('google', model);
    const { router, health, metrics } = setup([entry]);
    const controller = new AbortController();
    const seen: RouterEvent[] = [];

    for await (const event of router.stream(request({ signal: controller.signal }))) {
      seen.push(event);
      if (event.type === 'text') controller.abort();
    }

    expect(textOf(seen).length).toBeLessThan(4);
    expect(seen.some((event) => event.type === 'response')).toBe(false);
    expect(model.doStreamCalls[0]?.abortSignal?.aborted).toBe(true);
    expect(health.available(entry, 'conversation')).toBe(true);
    expect(metrics.at(-1)?.error).toBe('aborted');
  });

  it('aborts the model call when the consumer stops iterating', async () => {
    const model = mockModel({ chunks: textChunks(['a', 'b', 'c']), chunkDelayInMs: 30 });
    const { router } = setup([entryFor('google', model)]);

    for await (const event of router.stream(request())) {
      if (event.type === 'text') break;
    }

    expect(model.doStreamCalls[0]?.abortSignal?.aborted).toBe(true);
  });

  it('returns without calling a model when the signal is already aborted', async () => {
    const model = mockModel({ chunks: textChunks(['hi']) });
    const { router } = setup([entryFor('google', model)]);
    const controller = new AbortController();
    controller.abort();

    expect(await collect(router.stream(request({ signal: controller.signal })))).toEqual([]);
    expect(model.doStreamCalls).toHaveLength(0);
  });
});

describe('LlmRouter stickiness', () => {
  it('forgets the sticky provider of a call', async () => {
    // Fast provider has the better priority; the slow one wins the first request only
    // because the fast one fails, which makes it the call's sticky provider.
    const flaky = mockModel({ reject: apiError(500) }, { chunks: textChunks(['a']) });
    const other = mockModel({ chunks: textChunks(['b']) });
    const { clock, router } = setup([entryFor('google', flaky), entryFor('deepseek', other)]);

    const first = await collect(router.stream(request({ callId: 'c1' })));
    expect(metaOf(first)[0]?.provider).toBe('deepseek');
    clock.t += 10 * 60_000;

    const sticky = await collect(router.stream(request({ callId: 'c1' })));
    expect(metaOf(sticky)[0]?.provider).toBe('deepseek');

    router.forgetCall('c1');
    clock.t += 10 * 60_000;
    const afterForget = await collect(router.stream(request({ callId: 'c1' })));
    expect(metaOf(afterForget)[0]?.provider).toBe('google');
  });
});

describe('buildRegistry', () => {
  it('creates entries only for providers with credentials', () => {
    expect(buildRegistry(loadConfig({}))).toEqual([]);

    const entries = buildRegistry(
      loadConfig({
        GOOGLE_GENERATIVE_AI_API_KEY: 'test-google',
        DEEPSEEK_API_KEY: 'test-deepseek',
        OPENROUTER_API_KEY: 'test-openrouter',
        OPENROUTER_MODEL: 'vendor/free-model:free',
      }),
    );

    expect(entries.map((entry) => [entry.id, entry.priority])).toEqual([
      ['google', 1],
      ['deepseek', 2],
      ['openrouter', 3],
    ]);
    const [google, deepseek, openrouter] = entries as [ProviderEntry, ProviderEntry, ProviderEntry];
    expect(google).toMatchObject({ classes: ['conversation', 'dev', 'postcall'], rpm: 15, rpd: 500, paid: false });
    expect(deepseek).toMatchObject({
      classes: ['conversation', 'postcall'],
      classPriority: { postcall: 0 },
      paid: true,
      priceInPerM: 0.28,
      priceOutPerM: 0.42,
    });
    expect(openrouter).toMatchObject({ classes: ['conversation', 'dev'], rpd: 50, paid: false });
    expect(openrouter.modelId).toBe('vendor/free-model:free');
  });

  it('skips OpenRouter when no model id is configured', () => {
    const entries = buildRegistry(loadConfig({ OPENROUTER_API_KEY: 'test-openrouter' }));
    expect(entries).toEqual([]);
  });
});
