import { describe, expect, it, vi } from 'vitest';
import type { ReplyRouter } from '../src/llm/router/router.js';
import type { RouteRequest, RouterEvent } from '../src/llm/router/types.js';
import { VALID } from './postcall-fixtures.js';
import { ExtractionError, extractPostCall, postCallSchema } from '../src/postcall/extraction.js';

function scripted(replies: string[]) {
  const requests: RouteRequest[] = [];
  const stream = vi.fn(async function* (req: RouteRequest): AsyncGenerator<RouterEvent> {
    await Promise.resolve();
    requests.push({ ...req, messages: [...req.messages] });
    const reply = replies[requests.length - 1];
    if (reply === undefined) throw new Error('no scripted reply left');
    // Split to prove chunks are joined.
    yield { type: 'text', text: reply.slice(0, 10) };
    yield { type: 'text', text: reply.slice(10) };
  });
  const router: ReplyRouter = { stream, forgetCall: vi.fn() };
  return { router, requests };
}

const input = { transcript: ['Caller: hello', 'Wren: hi'] };

describe('extractPostCall', () => {
  it('parses a valid JSON reply and sends no tools', async () => {
    const { router, requests } = scripted([JSON.stringify(VALID)]);
    const result = await extractPostCall({ router, taskClass: 'dev' }, input);
    expect(result).toEqual(postCallSchema.parse(VALID));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.taskClass).toBe('dev');
    expect(requests[0]?.tools).toBeUndefined();
    expect(JSON.stringify(requests[0]?.messages)).toContain('Caller: hello');
  });

  it('tells the model that asking for a person or ending the call is not a concern', async () => {
    const { router, requests } = scripted([JSON.stringify(VALID)]);
    await extractPostCall({ router, taskClass: 'postcall' }, input);
    expect(requests[0]?.instructions).toMatch(/asking for a person.*never a concern by itself/i);
  });

  it('accepts JSON wrapped in a code fence', async () => {
    const { router } = scripted(['```json\n' + JSON.stringify(VALID) + '\n```']);
    const result = await extractPostCall({ router, taskClass: 'postcall' }, input);
    expect(result.mood).toBe(4);
  });

  it('includes the previous summary and open items in the request', async () => {
    const { router, requests } = scripted([JSON.stringify(VALID)]);
    await extractPostCall(
      { router, taskClass: 'dev' },
      {
        ...input,
        memory: {
          profile: {} as never,
          rollingSummary: 'Earlier summary text',
          openItems: ['knee pain for 3 days'],
        },
      },
    );
    const text = JSON.stringify(requests[0]?.messages);
    expect(text).toContain('Earlier summary text');
    expect(text).toContain('knee pain for 3 days');
  });

  it('retries with the validation error after an invalid reply', async () => {
    const { router, requests } = scripted([
      JSON.stringify({ ...VALID, mood: 9 }),
      JSON.stringify(VALID),
    ]);
    const result = await extractPostCall({ router, taskClass: 'dev' }, input);
    expect(result.mood).toBe(4);
    expect(requests).toHaveLength(2);
    const second = requests[1]?.messages ?? [];
    expect(second).toHaveLength(3);
    expect(JSON.stringify(second.at(-1))).toContain('mood');
  });

  it('retries after prose that is not JSON', async () => {
    const { router, requests } = scripted(['Sure! Here is the summary.', JSON.stringify(VALID)]);
    await extractPostCall({ router, taskClass: 'dev' }, input);
    expect(requests).toHaveLength(2);
  });

  it('throws ExtractionError after three invalid replies', async () => {
    const { router, requests } = scripted(['nope', '{}', '[1]']);
    await expect(extractPostCall({ router, taskClass: 'dev' }, input)).rejects.toBeInstanceOf(
      ExtractionError,
    );
    expect(requests).toHaveLength(3);
  });
});
