import { APICallError } from 'ai';
import { describe, expect, it } from 'vitest';
import { ProviderHealth, isCooldownError, retryAfterMs } from '../src/llm/router/health.js';
import type { ProviderEntry } from '../src/llm/router/types.js';

function entry(overrides: Partial<ProviderEntry> = {}): ProviderEntry {
  return {
    id: 'google',
    modelId: 'm',
    model: {} as ProviderEntry['model'],
    classes: ['conversation', 'dev', 'postcall'],
    priority: 1,
    paid: false,
    ...overrides,
  };
}

function apiError(statusCode: number | undefined, headers?: Record<string, string>): APICallError {
  return new APICallError({
    message: `status ${String(statusCode)}`,
    url: 'https://example.test',
    requestBodyValues: {},
    ...(statusCode === undefined ? {} : { statusCode }),
    ...(headers === undefined ? {} : { responseHeaders: headers }),
  });
}

function makeHealth(extra: { cap?: number } = {}) {
  const clock = { t: Date.UTC(2026, 0, 1, 12, 0, 0) };
  const health = new ProviderHealth({
    now: () => clock.t,
    windowSize: 3,
    defaultCooldownMs: 30_000,
    geminiReserve: 0.15,
    ...(extra.cap === undefined ? {} : { dailySpendCapUsd: extra.cap }),
  });
  return { clock, health };
}

describe('error classification', () => {
  it('treats 429, 5xx, missing status, abort and network errors as cooldown errors', () => {
    expect(isCooldownError(apiError(429))).toBe(true);
    expect(isCooldownError(apiError(503))).toBe(true);
    expect(isCooldownError(apiError(undefined))).toBe(true);
    expect(isCooldownError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
    expect(isCooldownError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe(true);
    expect(isCooldownError(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isCooldownError(new TypeError('fetch failed'))).toBe(true);
    expect(isCooldownError(new Error('boom', { cause: apiError(500) }))).toBe(true);
  });

  it('does not cool down on client errors or plain errors', () => {
    expect(isCooldownError(apiError(400))).toBe(false);
    expect(isCooldownError(apiError(401))).toBe(false);
    expect(isCooldownError(new Error('empty'))).toBe(false);
    expect(isCooldownError('text')).toBe(false);
  });

  it('reads retry-after in seconds regardless of header case', () => {
    expect(retryAfterMs(apiError(429, { 'Retry-After': '120' }))).toBe(120_000);
    expect(retryAfterMs(apiError(429, { 'retry-after': '7' }))).toBe(7_000);
    expect(retryAfterMs(apiError(429, { 'x-other': '1' }))).toBeUndefined();
    expect(retryAfterMs(apiError(429, { 'retry-after': 'soon' }))).toBeUndefined();
  });
});

describe('ProviderHealth', () => {
  it('computes the rolling median over the window', () => {
    const { health } = makeHealth();
    const e = entry();
    expect(health.medianTtft(e)).toBeUndefined();
    for (const ttft of [500, 100, 300]) health.recordSuccess(e, ttft, 0);
    expect(health.medianTtft(e)).toBe(300);
    health.recordSuccess(e, 900, 0); // window of 3 drops 500 -> [100, 300, 900]
    expect(health.medianTtft(e)).toBe(300);
    health.recordSuccess(e, 50, 0); // [300, 900, 50]
    expect(health.medianTtft(e)).toBe(300);
  });

  it('averages the two middle samples for an even count', () => {
    const { health } = makeHealth();
    const e = entry();
    health.recordSuccess(e, 100, 0);
    health.recordSuccess(e, 300, 0);
    expect(health.medianTtft(e)).toBe(200);
  });

  it('skips a provider for the Retry-After period, then allows exactly one probe', () => {
    const { clock, health } = makeHealth();
    const e = entry();
    health.recordStart(e);
    health.recordFailure(e, apiError(429, { 'Retry-After': '120' }));

    expect(health.available(e, 'conversation')).toBe(false);
    clock.t += 119_000;
    expect(health.available(e, 'conversation')).toBe(false);
    clock.t += 1_000;
    expect(health.available(e, 'conversation')).toBe(true);

    health.recordStart(e); // the probe
    expect(health.available(e, 'conversation')).toBe(false);

    health.recordSuccess(e, 200, 0);
    expect(health.available(e, 'conversation')).toBe(true);
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('releases the probe slot when a probe is cancelled', () => {
    const { clock, health } = makeHealth();
    const e = entry();
    health.recordFailure(e, apiError(500));
    clock.t += 30_000;
    health.recordStart(e);
    expect(health.available(e, 'conversation')).toBe(false);
    health.recordCancel(e);
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('doubles the default cooldown on consecutive failures and caps it at 10 minutes', () => {
    const { clock, health } = makeHealth();
    const e = entry();
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const before = clock.t;
      health.recordFailure(e, apiError(503));
      // Find when it becomes available again.
      let waited = 0;
      while (!health.available(e, 'conversation')) {
        clock.t += 1_000;
        waited += 1_000;
      }
      waits.push(waited);
      expect(clock.t - before).toBe(waited);
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
  });

  it('resets the backoff after a success', () => {
    const { clock, health } = makeHealth();
    const e = entry();
    health.recordFailure(e, apiError(503));
    clock.t += 30_000;
    health.recordSuccess(e, 100, 0);
    health.recordFailure(e, apiError(503));
    clock.t += 29_999;
    expect(health.available(e, 'conversation')).toBe(false);
    clock.t += 1;
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('does not cool down on errors that are not provider outages', () => {
    const { health } = makeHealth();
    const e = entry();
    health.recordFailure(e, apiError(400));
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('enforces requests per minute with a sliding window', () => {
    const { clock, health } = makeHealth();
    const e = entry({ rpm: 2 });
    health.recordStart(e);
    clock.t += 10_000;
    health.recordStart(e);
    expect(health.available(e, 'conversation')).toBe(false);
    clock.t += 50_000; // first request is now 60 s old
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('keeps the daily reserve for conversation by blocking dev first', () => {
    const { health } = makeHealth();
    const e = entry({ rpd: 100 });
    for (let i = 0; i < 85; i += 1) health.recordStart(e);
    expect(health.available(e, 'dev')).toBe(false);
    expect(health.available(e, 'conversation')).toBe(true);
    expect(health.available(e, 'postcall')).toBe(true);
    for (let i = 0; i < 15; i += 1) health.recordStart(e);
    expect(health.available(e, 'conversation')).toBe(false);
  });

  it('resets daily counters at the UTC day boundary', () => {
    const { clock, health } = makeHealth();
    const e = entry({ rpd: 1 });
    health.recordStart(e);
    expect(health.available(e, 'conversation')).toBe(false);
    clock.t = Date.UTC(2026, 0, 2, 0, 0, 1);
    expect(health.available(e, 'conversation')).toBe(true);
  });

  it('never offers a paid provider for dev and blocks it after the daily spend cap', () => {
    const { clock, health } = makeHealth({ cap: 0.5 });
    const paid = entry({ id: 'deepseek', paid: true });
    expect(health.available(paid, 'dev')).toBe(false);
    expect(health.available(paid, 'conversation')).toBe(true);

    health.recordSuccess(paid, 300, 0.3);
    expect(health.spentTodayUsd(paid)).toBeCloseTo(0.3);
    expect(health.available(paid, 'postcall')).toBe(true);
    health.recordSuccess(paid, 300, 0.2);
    expect(health.available(paid, 'postcall')).toBe(false);

    clock.t = Date.UTC(2026, 0, 2, 0, 0, 1);
    expect(health.spentTodayUsd(paid)).toBe(0);
    expect(health.available(paid, 'postcall')).toBe(true);
  });
});
