import {
  hasToolCall,
  stepCountIs,
  streamText,
  type LanguageModelUsage,
  type ModelMessage,
  type TextStreamPart,
  type ToolSet,
} from 'ai';
import type { ProviderSnapshot } from '../../shared/api-types.js';
import type { ProviderHealth } from './health.js';
import type { ProviderEntry, RequestMetric, RouteRequest, RouterEvent } from './types.js';

export const CONTINUE_PROMPT = '(Continue your previous reply exactly where it stopped, without repeating it.)';

/** Raised when no provider can produce a reply; `partialText` is what was already spoken. */
export class AllProvidersFailedError extends Error {
  constructor(
    readonly causes: unknown[],
    readonly partialText = '',
  ) {
    super(
      causes.length === 0
        ? 'No LLM provider is available'
        : `All LLM providers failed: ${causes.map(describe).join('; ')}`,
    );
    this.name = 'AllProvidersFailedError';
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface LlmRouterOptions {
  entries: ProviderEntry[];
  health: ProviderHealth;
  hedgeMs: number;
  now: () => number;
  onMetric?: (metric: RequestMetric) => void;
  log?: (event: string, data: Record<string, unknown>) => void;
}

type Part = TextStreamPart<ToolSet>;

type Pulled =
  | { attempt: Attempt; kind: 'part'; part: Part }
  | { attempt: Attempt; kind: 'done' }
  | { attempt: Attempt; kind: 'error'; error: unknown };

interface Attempt {
  entry: ProviderEntry;
  controller: AbortController;
  iterator: AsyncIterator<Part>;
  responseMessages: () => Promise<ModelMessage[] | undefined>;
  startedAt: number;
  firstContentAt?: number;
  usage?: LanguageModelUsage;
  fallback: boolean;
  settleGate: (won: boolean) => void;
  unlink: () => void;
  pending?: Promise<Pulled>;
  hedgeTimer?: { promise: Promise<{ attempt: Attempt; kind: 'hedge' }>; cancel: () => void };
  reported: boolean;
}

interface Acquired {
  attempt: Attempt;
  first: Part;
}

const isContent = (part: Part): boolean =>
  part.type === 'text-delta' || part.type === 'tool-input-start' || part.type === 'tool-call';

/**
 * Wraps tool execution so a hedged attempt cannot run a tool unless it is the
 * attempt that won the race.
 */
function gateTools(tools: ToolSet | undefined, gate: Promise<boolean>): ToolSet | undefined {
  if (tools === undefined) return undefined;
  const gated: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    const execute = tool.execute;
    if (execute === undefined) {
      gated[name] = tool;
      continue;
    }
    gated[name] = {
      ...tool,
      execute: async (input: unknown, options: never) => {
        if (!(await gate)) throw new Error('Attempt was superseded by another provider');
        const output: unknown = await execute(input as never, options);
        return output;
      },
    } as typeof tool;
  }
  return gated;
}

/** What a call session needs from the router; lets tests substitute a fake. */
export interface ReplyRouter {
  stream(req: RouteRequest): AsyncIterable<RouterEvent>;
  forgetCall(callId: string): void;
}

/**
 * Sends each reply request to the best available provider, hedges to a second
 * one when the first is slow, and continues a reply on another provider when a
 * stream dies mid-sentence.
 */
export class LlmRouter implements ReplyRouter {
  /** Provider that last won a request, per call. */
  private readonly sticky = new Map<string, string>();

  constructor(private readonly opts: LlmRouterOptions) {}

  /** Read-only status of every configured provider, for the model health page. */
  snapshot(): ProviderSnapshot[] {
    return this.opts.entries.map((entry) => {
      const health = this.opts.health.snapshot(entry);
      return {
        id: entry.id,
        model: entry.modelId,
        classes: [...entry.classes],
        available: health.available,
        cooldownUntil:
          health.cooldownUntil === undefined ? null : new Date(health.cooldownUntil).toISOString(),
        medianTtftMs: health.medianTtftMs ?? null,
        requestsToday: health.requestsToday,
        rpd: entry.rpd ?? null,
        spentTodayUsd: health.spentTodayUsd,
      };
    });
  }

  private keyOf(entry: ProviderEntry): string {
    return `${entry.id}/${entry.modelId}`;
  }

  private rank(req: RouteRequest): ProviderEntry[] {
    const { health } = this.opts;
    const served = this.opts.entries.filter(
      (entry) => entry.classes.includes(req.taskClass) && health.available(entry, req.taskClass),
    );
    const priorityOf = (entry: ProviderEntry): number =>
      entry.classPriority?.[req.taskClass] ?? entry.priority;

    // Latency only decides live conversation turns; other classes follow priority.
    const byLatency = req.taskClass === 'conversation';
    // A provider without measurements is tried first so it gets measured, unless it
    // is a last resort (explore: false), which stays behind every measured provider.
    const latencyOf = (entry: ProviderEntry): number => {
      if (!byLatency) return 0;
      const median = health.medianTtft(entry);
      if (median !== undefined) return median;
      return entry.explore === false ? Number.POSITIVE_INFINITY : 0;
    };

    const stickyKey = req.callId === undefined ? undefined : this.sticky.get(req.callId);
    return served.sort((a, b) => {
      const aSticky = this.keyOf(a) === stickyKey ? 0 : 1;
      const bSticky = this.keyOf(b) === stickyKey ? 0 : 1;
      return aSticky - bSticky || latencyOf(a) - latencyOf(b) || priorityOf(a) - priorityOf(b);
    });
  }

  /** Drops the call's sticky provider; call when the call ends. */
  forgetCall(callId: string): void {
    this.sticky.delete(callId);
  }

  async *stream(req: RouteRequest): AsyncGenerator<RouterEvent> {
    if (req.signal.aborted) return;
    const queue = this.rank(req);
    const causes: unknown[] = [];
    const flags = { hedged: false, fallbackNext: false };
    let messages = req.messages;
    let tools = req.tools;
    let spoken = '';
    let continued = false;

    for (;;) {
      const acquired = await this.acquire(req, queue, messages, tools, causes, flags);
      if (acquired === 'aborted') return;
      if (acquired === undefined) throw new AllProvidersFailedError(causes, spoken);
      const { attempt } = acquired;
      const { entry } = attempt;
      if (req.callId !== undefined) this.sticky.set(req.callId, this.keyOf(entry));
      attempt.settleGate(true);

      yield {
        type: 'meta',
        provider: entry.id,
        model: entry.modelId,
        hedged: flags.hedged,
        continued,
      };

      let part: Part = acquired.first;
      let failure: unknown;
      let toolCalled = false;
      let newStep = false;
      let completed = false;
      try {
        for (;;) {
          if (part.type === 'text-delta') {
            // Text from a later step (after a tool call) would otherwise run into the
            // previous sentence ("goodbye!Take care"), on screen and in the speech.
            const text =
              newStep && spoken !== '' && !/\s$/.test(spoken) && !/^\s/.test(part.text)
                ? ` ${part.text}`
                : part.text;
            newStep = false;
            spoken += text;
            yield { type: 'text', text };
          } else if (part.type === 'start-step') {
            newStep = true;
          } else if (part.type === 'tool-call') {
            toolCalled = true;
          } else if (part.type === 'finish') {
            attempt.usage = part.totalUsage;
          } else if (part.type === 'error') {
            failure = part.error;
            break;
          }
          const next = await attempt.iterator.next();
          if (next.done === true) break;
          part = next.value;
        }
        completed = true;
      } catch (error) {
        failure = error;
      } finally {
        if (!completed && failure === undefined && !req.signal.aborted && !attempt.reported) {
          // The consumer stopped iterating early.
          attempt.controller.abort();
          this.report(req, attempt, flags.hedged, 'aborted');
          this.opts.health.recordCancel(entry);
        }
      }

      if (req.signal.aborted) {
        attempt.controller.abort();
        this.report(req, attempt, flags.hedged, 'aborted');
        this.opts.health.recordCancel(entry);
        return;
      }

      if (failure === undefined) {
        const ttft = (attempt.firstContentAt ?? this.opts.now()) - attempt.startedAt;
        const metric = this.report(req, attempt, flags.hedged);
        this.opts.health.recordSuccess(entry, ttft, metric.costUsd);
        let response: ModelMessage[] | undefined;
        if (!continued) response = await attempt.responseMessages().catch(() => undefined);
        yield {
          type: 'response',
          messages: response ?? [{ role: 'assistant', content: spoken }],
        };
        return;
      }

      this.opts.health.recordFailure(entry, failure);
      this.report(req, attempt, flags.hedged, describe(failure));
      this.opts.log?.('router.attempt_failed', {
        provider: entry.id,
        model: entry.modelId,
        error: describe(failure),
        spokenChars: spoken.length,
      });
      causes.push(failure);
      flags.fallbackNext = true;

      if (spoken !== '' || toolCalled) {
        // Part of the reply is already with the caller: ask the next provider to carry on.
        messages = [
          ...req.messages,
          ...(spoken === '' ? [] : [{ role: 'assistant', content: spoken } as ModelMessage]),
          { role: 'user', content: CONTINUE_PROMPT },
        ];
        tools = undefined;
        continued = true;
      }
    }
  }

  /**
   * Starts attempts until one produces its first content part. Returns
   * `undefined` when candidates run out and `'aborted'` when the caller gave up.
   */
  private async acquire(
    req: RouteRequest,
    queue: ProviderEntry[],
    messages: ModelMessage[],
    tools: ToolSet | undefined,
    causes: unknown[],
    flags: { hedged: boolean; fallbackNext: boolean },
  ): Promise<Acquired | undefined | 'aborted'> {
    const live: Attempt[] = [];
    const settle = (attempt: Attempt, won: boolean): void => {
      attempt.hedgeTimer?.cancel();
      attempt.settleGate(won);
    };
    const cancelLosers = (winner: Attempt | undefined): void => {
      for (const other of live) {
        if (other === winner) continue;
        settle(other, false);
        other.controller.abort();
        this.report(req, other, flags.hedged, 'aborted: another provider answered first');
        this.opts.health.recordCancel(other.entry);
      }
    };
    const launch = (): boolean => {
      for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
        if (!this.opts.health.available(entry, req.taskClass)) continue;
        const attempt = this.start(req, entry, messages, tools, flags.fallbackNext);
        flags.fallbackNext = false;
        live.push(attempt);
        return true;
      }
      return false;
    };
    const onAbort = (): void => cancelLosers(undefined);
    req.signal.addEventListener('abort', onAbort, { once: true });

    try {
      for (;;) {
        if (req.signal.aborted) {
          cancelLosers(undefined);
          return 'aborted';
        }
        if (live.length === 0 && !launch()) return undefined;

        const racers: Promise<Pulled | { attempt: Attempt; kind: 'hedge' }>[] = [];
        for (const attempt of live) {
          attempt.pending ??= this.pull(attempt);
          racers.push(attempt.pending);
          if (live.length === 1 && attempt.hedgeTimer !== undefined && queue.length > 0) {
            racers.push(attempt.hedgeTimer.promise);
          }
        }
        const event = await Promise.race(racers);
        if (req.signal.aborted) continue;

        if (event.kind === 'hedge') {
          event.attempt.hedgeTimer = undefined;
          this.opts.log?.('router.hedge', { after: this.opts.hedgeMs });
          if (launch()) flags.hedged = true;
          continue;
        }

        const { attempt } = event;
        attempt.pending = undefined;

        if (event.kind === 'part' && !isContent(event.part) && event.part.type !== 'error') {
          if (event.part.type === 'finish') attempt.usage = event.part.totalUsage;
          continue;
        }
        if (event.kind === 'part' && isContent(event.part)) {
          attempt.firstContentAt = this.opts.now();
          cancelLosers(attempt);
          attempt.hedgeTimer?.cancel();
          return { attempt, first: event.part };
        }

        // The attempt failed before producing any content.
        let error: unknown = new Error('Provider returned an empty reply');
        if (event.kind === 'error') error = event.error;
        else if (event.kind === 'part' && event.part.type === 'error') error = event.part.error;
        live.splice(live.indexOf(attempt), 1);
        settle(attempt, false);
        attempt.controller.abort();
        this.opts.health.recordFailure(attempt.entry, error);
        this.report(req, attempt, flags.hedged, describe(error));
        this.opts.log?.('router.attempt_failed', {
          provider: attempt.entry.id,
          model: attempt.entry.modelId,
          error: describe(error),
        });
        causes.push(error);
        flags.fallbackNext = true;
      }
    } finally {
      req.signal.removeEventListener('abort', onAbort);
    }
  }

  private start(
    req: RouteRequest,
    entry: ProviderEntry,
    messages: ModelMessage[],
    tools: ToolSet | undefined,
    fallback: boolean,
  ): Attempt {
    const controller = new AbortController();
    const link = (): void => controller.abort();
    if (req.signal.aborted) controller.abort();
    else req.signal.addEventListener('abort', link, { once: true });

    let settleGate: (won: boolean) => void = () => undefined;
    const gate = new Promise<boolean>((resolve) => {
      settleGate = resolve;
    });
    this.opts.health.recordStart(entry);
    const gatedTools = gateTools(tools, gate);
    const result = streamText({
      model: entry.model,
      instructions: req.instructions,
      messages,
      ...(gatedTools === undefined ? {} : { tools: gatedTools }),
      stopWhen: [
        stepCountIs(req.maxSteps ?? 3),
        ...(req.stopAfterTools ?? []).map((name) => hasToolCall(name)),
      ],
      maxRetries: 0,
      abortSignal: controller.signal,
      // Failures arrive as `error` parts, which the router handles itself.
      onError: () => undefined,
    });
    const attempt: Attempt = {
      entry,
      controller,
      iterator: result.fullStream[Symbol.asyncIterator](),
      responseMessages: async () => await result.responseMessages,
      startedAt: this.opts.now(),
      fallback,
      settleGate,
      unlink: () => req.signal.removeEventListener('abort', link),
      reported: false,
    };

    if (this.opts.hedgeMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      const promise = new Promise<{ attempt: Attempt; kind: 'hedge' }>((resolve) => {
        timer = setTimeout(() => resolve({ attempt, kind: 'hedge' }), this.opts.hedgeMs);
      });
      attempt.hedgeTimer = {
        promise,
        cancel: () => {
          if (timer !== undefined) clearTimeout(timer);
        },
      };
    }
    return attempt;
  }

  private pull(attempt: Attempt): Promise<Pulled> {
    return attempt.iterator.next().then(
      (step): Pulled =>
        step.done === true ? { attempt, kind: 'done' } : { attempt, kind: 'part', part: step.value },
      (error: unknown): Pulled => ({ attempt, kind: 'error', error }),
    );
  }

  /** Emits the attempt's metric once. */
  private report(
    req: RouteRequest,
    attempt: Attempt,
    hedged: boolean,
    error?: string,
  ): RequestMetric {
    const { entry } = attempt;
    const inputTokens = attempt.usage?.inputTokens ?? 0;
    const outputTokens = attempt.usage?.outputTokens ?? 0;
    const costUsd =
      (inputTokens * (entry.priceInPerM ?? 0) + outputTokens * (entry.priceOutPerM ?? 0)) / 1_000_000;
    const metric: RequestMetric = {
      ...(req.callId === undefined ? {} : { callId: req.callId }),
      taskClass: req.taskClass,
      provider: entry.id,
      model: entry.modelId,
      ttftMs:
        attempt.firstContentAt === undefined ? null : attempt.firstContentAt - attempt.startedAt,
      totalMs: this.opts.now() - attempt.startedAt,
      inputTokens,
      outputTokens,
      costUsd,
      hedged,
      fallback: attempt.fallback,
      ...(error === undefined ? {} : { error }),
    };
    if (!attempt.reported) {
      attempt.reported = true;
      attempt.settleGate(error === undefined);
      attempt.hedgeTimer?.cancel();
      attempt.unlink();
      this.opts.onMetric?.(metric);
    }
    return metric;
  }
}
