import { streamText, tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import { SPIKE_SYSTEM_PROMPT } from './spike-prompt.js';

export type ProbeScenario = {
  name: 'greeting' | 'tool' | 'long-context';
  messages: { role: 'user' | 'assistant'; content: string }[];
  useTools: boolean;
};

/**
 * Tool without `execute`: the probe only measures whether the model emits the
 * call, so nothing runs and the stream ends after the tool call.
 */
export const SCHEDULE_CALL_TOOL = tool({
  description: 'Schedule a one-off check-in call at a time the caller asked for.',
  inputSchema: z.object({
    when: z.string().describe("Requested time in the caller's words, e.g. tomorrow 6 am"),
    reason: z.string(),
  }),
});

export const PROBE_SCENARIOS: ProbeScenario[] = [
  {
    name: 'greeting',
    useTools: false,
    messages: [
      { role: 'user', content: "Hi Wren, I'm Margaret. My knee has been sore since yesterday." },
    ],
  },
  {
    name: 'tool',
    useTools: true,
    messages: [
      { role: 'user', content: 'Could you call me tomorrow at six in the morning to wake me up?' },
    ],
  },
  {
    name: 'long-context',
    useTools: false,
    messages: [
      { role: 'user', content: "Good morning Wren. I spent an hour in the garden before breakfast." },
      { role: 'assistant', content: 'Good morning Margaret. That sounds lovely, what are you growing this month?' },
      { role: 'user', content: 'Tomatoes mostly, and the roses need pruning, but my knee complains when I kneel.' },
      { role: 'assistant', content: "I'm sorry the knee is bothering you. Is it sore all day or only when you kneel?" },
      { role: 'user', content: 'Mostly when I kneel. My niece Claire is visiting on Saturday and she says she will help.' },
      { role: 'assistant', content: 'How nice that Claire is coming. Are you looking forward to the visit?' },
      { role: 'user', content: 'Very much. I slept badly last night though, I kept waking up around three.' },
      { role: 'assistant', content: "That sounds tiring. Did you manage to have a proper breakfast this morning?" },
      { role: 'user', content: 'Just toast and tea. I will make soup for lunch with the last of the carrots.' },
      { role: 'assistant', content: 'Soup sounds comforting. Is there anything else on your mind today?' },
      { role: 'user', content: 'Anyway, what were we talking about before?' },
    ],
  },
];

export type ProbeResult = {
  ttftMs: number | null;
  totalMs: number;
  firstOutput: 'text' | 'tool' | null;
  toolCalled: boolean;
  outputTokens: number | undefined;
  error: string | null;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Streams one scenario turn and measures time to the first model output
 * (non-empty text or the start of a tool call). Failures are returned in
 * `error` rather than thrown so a probe run can continue.
 */
export async function measureTurn(
  model: LanguageModel,
  scenario: ProbeScenario,
  options: {
    providerOptions?: Record<string, unknown>;
    now?: () => number;
    signal?: AbortSignal;
  } = {},
): Promise<ProbeResult> {
  const now = options.now ?? (() => performance.now());
  const start = now();
  const result: ProbeResult = {
    ttftMs: null,
    totalMs: 0,
    firstOutput: null,
    toolCalled: false,
    outputTokens: undefined,
    error: null,
  };

  const markFirst = (kind: 'text' | 'tool'): void => {
    if (result.ttftMs === null) {
      result.ttftMs = now() - start;
      result.firstOutput = kind;
    }
  };

  try {
    const stream = streamText({
      model,
      instructions: SPIKE_SYSTEM_PROMPT,
      messages: scenario.messages,
      ...(scenario.useTools ? { tools: { schedule_call: SCHEDULE_CALL_TOOL } } : {}),
      ...(options.providerOptions === undefined
        ? {}
        : { providerOptions: options.providerOptions as never }),
      ...(options.signal === undefined ? {} : { abortSignal: options.signal }),
    });

    for await (const part of stream.fullStream) {
      switch (part.type) {
        case 'text-delta':
          if (part.text !== '') markFirst('text');
          break;
        case 'tool-input-start':
          markFirst('tool');
          break;
        case 'tool-call':
          markFirst('tool');
          if (part.toolName === 'schedule_call') result.toolCalled = true;
          break;
        case 'finish':
          result.outputTokens = part.totalUsage.outputTokens;
          break;
        case 'error':
          result.error = errorMessage(part.error);
          break;
        default:
          break;
      }
    }
  } catch (error) {
    result.error = errorMessage(error);
  }

  result.totalMs = now() - start;
  return result;
}

export type SummaryRow = {
  target: string;
  scenario: string;
  runs: number;
  errors: number;
  medianTtftMs: number | null;
  p90TtftMs: number | null;
  medianTotalMs: number | null;
  toolCalledRate: number | null;
};

// Nearest-rank percentile (p in 0..100) over an unsorted list.
function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}

/** Groups results by target and scenario; failed runs count as errors and are excluded from timings. */
export function summarize(
  results: { target: string; scenario: string; result: ProbeResult }[],
): SummaryRow[] {
  const groups = new Map<string, { target: string; scenario: string; items: ProbeResult[] }>();
  for (const { target, scenario, result } of results) {
    const key = `${target}\u0000${scenario}`;
    const group = groups.get(key) ?? { target, scenario, items: [] };
    group.items.push(result);
    groups.set(key, group);
  }

  return [...groups.values()].map(({ target, scenario, items }) => {
    const ok = items.filter((item) => item.error === null);
    const ttfts = ok.flatMap((item) => (item.ttftMs === null ? [] : [item.ttftMs]));
    return {
      target,
      scenario,
      runs: items.length,
      errors: items.length - ok.length,
      medianTtftMs: percentile(ttfts, 50),
      p90TtftMs: percentile(ttfts, 90),
      medianTotalMs: percentile(
        ok.map((item) => item.totalMs),
        50,
      ),
      toolCalledRate:
        scenario === 'tool' && ok.length > 0
          ? ok.filter((item) => item.toolCalled).length / ok.length
          : null,
    };
  });
}
