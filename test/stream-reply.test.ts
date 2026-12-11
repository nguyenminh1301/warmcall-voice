import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { createReplyStreamer } from '../src/llm/stream-reply.js';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

function modelWithChunks(chunks: unknown[], chunkDelayInMs: number | null = null) {
  return new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({
        stream: simulateReadableStream({ chunks, chunkDelayInMs }),
      }),
  } as ConstructorParameters<typeof MockLanguageModelV4>[0]);
}

const textChunks = (...deltas: string[]): unknown[] => [
  { type: 'text-start', id: 't' },
  ...deltas.map((delta) => ({ type: 'text-delta', id: 't', delta })),
  { type: 'text-end', id: 't' },
  { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
];

const history = [{ role: 'user', content: 'hello' }] as const;

async function collect(iterable: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const token of iterable) out.push(token);
  return out;
}

describe('createReplyStreamer', () => {
  it('yields text deltas in order', async () => {
    const streamer = createReplyStreamer(() => modelWithChunks(textChunks('Hi', ' there', '!')));
    const tokens = await collect(streamer(history, new AbortController().signal));
    expect(tokens).toEqual(['Hi', ' there', '!']);
  });

  it('passes the system prompt as instructions, not as a message', async () => {
    const model = modelWithChunks(textChunks('ok'));
    const streamer = createReplyStreamer(() => model);
    const tokens = await collect(
      streamer(
        [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'hello' },
        ],
        new AbortController().signal,
      ),
    );
    expect(tokens).toEqual(['ok']);
    const prompt = JSON.stringify(model.doStreamCalls[0]?.prompt);
    expect(prompt).toContain('Be brief.');
    expect(prompt).toContain('hello');
  });

  it('throws when the stream carries an error part', async () => {
    const chunks = [
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'Hi' },
      { type: 'error', error: new Error('provider down') },
    ];
    const streamer = createReplyStreamer(() => modelWithChunks(chunks));
    await expect(collect(streamer(history, new AbortController().signal))).rejects.toThrow(
      'provider down',
    );
  });

  it('stops iterating when the signal is aborted', async () => {
    const controller = new AbortController();
    const streamer = createReplyStreamer(() =>
      modelWithChunks(textChunks('a', 'b', 'c', 'd', 'e'), 20),
    );
    const seen: string[] = [];
    try {
      for await (const token of streamer(history, controller.signal)) {
        seen.push(token);
        if (seen.length === 1) controller.abort();
      }
    } catch {
      // An abort may surface as an error depending on timing; either way iteration stops.
    }
    expect(seen.length).toBeLessThan(5);
  });

  it('does not resolve the model until the first iteration', async () => {
    const getModel = vi.fn(() => modelWithChunks(textChunks('Hi')));
    const streamer = createReplyStreamer(getModel);
    expect(getModel).not.toHaveBeenCalled();
    const iterable = streamer(history, new AbortController().signal);
    expect(getModel).not.toHaveBeenCalled();
    await collect(iterable);
    expect(getModel).toHaveBeenCalledTimes(1);
  });
});
