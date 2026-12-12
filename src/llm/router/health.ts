import { APICallError } from 'ai';
import type { ProviderEntry, TaskClass } from './types.js';

const MAX_COOLDOWN_MS = 10 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

export interface ProviderHealthOptions {
  now: () => number;
  /** Number of recent time-to-first-token samples kept per provider. */
  windowSize: number;
  defaultCooldownMs: number;
  /** Fraction of a provider's daily quota that `dev` requests must leave unused. */
  geminiReserve: number;
  /** Daily spend limit that takes a paid provider out of rotation. */
  dailySpendCapUsd?: number;
}

interface State {
  minuteStarts: number[];
  dayKey: string;
  dayCount: number;
  spendDayKey: string;
  spentUsd: number;
  ttfts: number[];
  consecutiveFailures: number;
  cooldownUntil: number | undefined;
  probeInFlight: boolean;
}

function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && chain.length < 5) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

/** True for failures that mean the provider itself is unwell and should rest. */
export function isCooldownError(error: unknown): boolean {
  for (const item of causeChain(error)) {
    if (APICallError.isInstance(item)) {
      // No status code means the request never got an HTTP response (network failure).
      if (item.statusCode === undefined) return true;
      if (item.statusCode === 429 || item.statusCode >= 500) return true;
      continue;
    }
    if (typeof item !== 'object') continue;
    const { name, code, message } = item as { name?: unknown; code?: unknown; message?: unknown };
    if (name === 'AbortError' || name === 'TimeoutError') return true;
    if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
    if (name === 'TypeError' && message === 'fetch failed') return true;
  }
  return false;
}

/** Reads `retry-after` (seconds) from an API error's response headers, case-insensitively. */
export function retryAfterMs(error: unknown): number | undefined {
  for (const item of causeChain(error)) {
    if (!APICallError.isInstance(item) || item.responseHeaders === undefined) continue;
    for (const [name, value] of Object.entries(item.responseHeaders)) {
      if (name.toLowerCase() !== 'retry-after') continue;
      const seconds = Number(value.trim());
      if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    }
  }
  return undefined;
}

/**
 * Tracks per-provider request counts, latency, spend and cooldowns so the
 * router can skip providers that are rate limited, failing or too expensive.
 */
export class ProviderHealth {
  private readonly states = new Map<string, State>();

  constructor(private readonly opts: ProviderHealthOptions) {}

  private utcDay(): string {
    return new Date(this.opts.now()).toISOString().slice(0, 10);
  }

  private state(entry: ProviderEntry): State {
    const key = `${entry.id}/${entry.modelId}`;
    let state = this.states.get(key);
    if (state === undefined) {
      state = {
        minuteStarts: [],
        dayKey: this.utcDay(),
        dayCount: 0,
        spendDayKey: this.utcDay(),
        spentUsd: 0,
        ttfts: [],
        consecutiveFailures: 0,
        cooldownUntil: undefined,
        probeInFlight: false,
      };
      this.states.set(key, state);
    }
    const today = this.utcDay();
    if (state.dayKey !== today) {
      state.dayKey = today;
      state.dayCount = 0;
    }
    if (state.spendDayKey !== today) {
      state.spendDayKey = today;
      state.spentUsd = 0;
    }
    const cutoff = this.opts.now() - MINUTE_MS;
    state.minuteStarts = state.minuteStarts.filter((at) => at > cutoff);
    return state;
  }

  available(entry: ProviderEntry, taskClass: TaskClass): boolean {
    if (entry.paid) {
      if (taskClass === 'dev') return false;
      const cap = this.opts.dailySpendCapUsd;
      if (cap !== undefined && this.state(entry).spentUsd >= cap) return false;
    }
    const state = this.state(entry);

    if (entry.rpd !== undefined) {
      const limit = taskClass === 'dev' ? entry.rpd * (1 - this.opts.geminiReserve) : entry.rpd;
      if (state.dayCount >= limit) return false;
    }
    if (entry.rpm !== undefined && state.minuteStarts.length >= entry.rpm) return false;

    if (state.cooldownUntil !== undefined) {
      if (this.opts.now() < state.cooldownUntil) return false;
      // Cooldown elapsed: exactly one probe request may be in flight.
      return !state.probeInFlight;
    }
    return true;
  }

  recordStart(entry: ProviderEntry): void {
    const state = this.state(entry);
    state.minuteStarts.push(this.opts.now());
    state.dayCount += 1;
    if (state.cooldownUntil !== undefined) state.probeInFlight = true;
  }

  recordSuccess(entry: ProviderEntry, ttftMs: number, costUsd: number): void {
    const state = this.state(entry);
    state.consecutiveFailures = 0;
    state.cooldownUntil = undefined;
    state.probeInFlight = false;
    state.spentUsd += costUsd;
    state.ttfts.push(ttftMs);
    if (state.ttfts.length > this.opts.windowSize) {
      state.ttfts.splice(0, state.ttfts.length - this.opts.windowSize);
    }
  }

  /** Releases a probe slot when a request ends without a verdict (aborted by the caller or a hedge). */
  recordCancel(entry: ProviderEntry): void {
    this.state(entry).probeInFlight = false;
  }

  recordFailure(entry: ProviderEntry, error: unknown): void {
    const state = this.state(entry);
    state.probeInFlight = false;
    if (!isCooldownError(error)) return;
    state.consecutiveFailures += 1;
    const explicit = retryAfterMs(error);
    const backoff = this.opts.defaultCooldownMs * 2 ** (state.consecutiveFailures - 1);
    state.cooldownUntil = this.opts.now() + Math.min(explicit ?? backoff, MAX_COOLDOWN_MS);
  }

  medianTtft(entry: ProviderEntry): number | undefined {
    const samples = [...this.state(entry).ttfts].sort((a, b) => a - b);
    if (samples.length === 0) return undefined;
    const middle = Math.floor(samples.length / 2);
    const upper = samples[middle] as number;
    return samples.length % 2 === 1 ? upper : ((samples[middle - 1] as number) + upper) / 2;
  }

  spentTodayUsd(entry: ProviderEntry): number {
    return this.state(entry).spentUsd;
  }

  /**
   * Read-only view of a provider for the dashboard. Unlike the routing methods it
   * creates no state and starts no probe.
   */
  snapshot(entry: ProviderEntry): {
    cooldownUntil: number | undefined;
    medianTtftMs: number | undefined;
    requestsToday: number;
    spentTodayUsd: number;
    available: boolean;
  } {
    const state = this.states.get(`${entry.id}/${entry.modelId}`);
    const today = this.utcDay();
    const cooldownUntil =
      state?.cooldownUntil !== undefined && state.cooldownUntil > this.opts.now()
        ? state.cooldownUntil
        : undefined;
    return {
      cooldownUntil,
      medianTtftMs: state === undefined ? undefined : this.medianTtft(entry),
      requestsToday: state !== undefined && state.dayKey === today ? state.dayCount : 0,
      spentTodayUsd: state !== undefined && state.spendDayKey === today ? state.spentUsd : 0,
      available: state === undefined ? true : this.available(entry, 'conversation'),
    };
  }
}
