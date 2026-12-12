import { describe, expect, it, vi } from 'vitest';
import { BALANCE_CACHE_MS, SpendGuard, type SpendStatus } from '../src/calls/spend-guard.js';
import { loadConfig } from '../src/config.js';

const base = {
  OUTBOUND_CALLS_ENABLED: 'true',
  TWILIO_ACCOUNT_SID: 'ACtest',
  TWILIO_AUTH_TOKEN: 'token-value',
  TWILIO_BALANCE_AT_START_USD: '25',
};

function setup(env: Record<string, string>, balances: (string | Error)[]) {
  let nowMs = Date.parse('2026-06-10T12:00:00.000Z');
  const requests: { url: string; authorization: string }[] = [];
  const log = { info: vi.fn(), warn: vi.fn() };
  const onPaused = vi.fn<(status: SpendStatus) => void>();
  const fakeFetch: typeof fetch = (input, init) => {
    requests.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      authorization: new Headers(init?.headers).get('authorization') ?? '',
    });
    const next = balances.shift();
    if (next instanceof Error) return Promise.reject(next);
    if (next === undefined) return Promise.resolve(new Response('{}', { status: 500 }));
    return Promise.resolve(Response.json({ balance: next, currency: 'USD' }));
  };
  const guard = new SpendGuard({
    config: loadConfig(env),
    fetch: fakeFetch,
    now: () => new Date(nowMs),
    log,
    onPaused,
  });
  return { guard, requests, log, onPaused, advance: (ms: number) => (nowMs += ms) };
}

describe('SpendGuard', () => {
  it('allows outbound calls while spend is below budget minus the reserve', async () => {
    const { guard, requests } = setup(base, ['12.50']);
    expect(await guard.outboundAllowed()).toBe(true);
    expect(requests[0]?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACtest/Balance.json');
    expect(requests[0]?.authorization).toBe(`Basic ${Buffer.from('ACtest:token-value').toString('base64')}`);
    expect(guard.status()).toMatchObject({ balanceUsd: 12.5, spentUsd: 12.5, stopAtSpentUsd: 15, reason: null });
  });

  it('pauses at the stop threshold and resumes when the balance is higher again', async () => {
    const { guard, advance, log, onPaused } = setup(base, ['10', '10', '10', '20']);
    expect(await guard.outboundAllowed()).toBe(false);
    expect(guard.status()).toMatchObject({ spentUsd: 15, reason: 'budget_reached' });
    expect(onPaused).toHaveBeenCalledTimes(1);
    advance(BALANCE_CACHE_MS + 1);
    expect(await guard.outboundAllowed()).toBe(false);
    expect(onPaused).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), 'spend.paused');
    expect(log.warn.mock.calls.filter(([, message]) => message === 'spend.paused')).toHaveLength(1);
    advance(BALANCE_CACHE_MS + 1);
    await guard.refresh();
    advance(BALANCE_CACHE_MS + 1);
    expect(await guard.outboundAllowed()).toBe(true);
    expect(log.info).toHaveBeenCalledWith(expect.anything(), 'spend.resumed');
  });

  it('caches the balance for 60 seconds', async () => {
    const { guard, requests, advance } = setup(base, ['20', '20']);
    await guard.outboundAllowed();
    advance(BALANCE_CACHE_MS - 1);
    await guard.outboundAllowed();
    expect(requests).toHaveLength(1);
    advance(2);
    await guard.outboundAllowed();
    expect(requests).toHaveLength(2);
  });

  it('shares one request between concurrent callers', async () => {
    const { guard, requests } = setup(base, ['20']);
    await Promise.all([guard.outboundAllowed(), guard.outboundAllowed(), guard.refresh()]);
    expect(requests).toHaveLength(1);
  });

  it('fails closed when the balance request fails or returns an error status', async () => {
    const failing = setup(base, [new Error('network down')]);
    expect(await failing.guard.outboundAllowed()).toBe(false);
    expect(failing.guard.status().reason).toBe('balance_unknown');
    const rejected = setup(base, []);
    expect(await rejected.guard.outboundAllowed()).toBe(false);
    expect(rejected.guard.status().reason).toBe('balance_unknown');
  });

  it('fails closed when the start balance is missing', async () => {
    const { guard } = setup({ ...base, TWILIO_BALANCE_AT_START_USD: '' }, ['20']);
    expect(await guard.outboundAllowed()).toBe(false);
    expect(guard.status().reason).toBe('start_balance_missing');
  });

  it('fails closed without Twilio credentials and does not call the network', async () => {
    const { guard, requests } = setup({ OUTBOUND_CALLS_ENABLED: 'true', TWILIO_BALANCE_AT_START_USD: '25' }, ['20']);
    expect(await guard.outboundAllowed()).toBe(false);
    expect(requests).toEqual([]);
  });

  it('stays paused when outbound calls are disabled, without spend events', async () => {
    const { guard, log, onPaused } = setup({ ...base, OUTBOUND_CALLS_ENABLED: 'false' }, ['20']);
    expect(await guard.outboundAllowed()).toBe(false);
    expect(guard.status().reason).toBe('outbound_disabled');
    expect(onPaused).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('uses the balance override instead of the API, so a low balance turns outbound off', async () => {
    const low = setup({ ...base, TWILIO_BALANCE_OVERRIDE_USD: '4' }, []);
    expect(await low.guard.outboundAllowed()).toBe(false);
    expect(low.requests).toEqual([]);
    expect(low.guard.status()).toMatchObject({ balanceUsd: 4, spentUsd: 21, reason: 'budget_reached' });
    const high = setup({ ...base, TWILIO_BALANCE_OVERRIDE_USD: '24' }, []);
    expect(await high.guard.outboundAllowed()).toBe(true);
  });

  it('prefers the API key over the auth token when both are set', async () => {
    const { guard, requests } = setup(
      { ...base, TWILIO_API_KEY_SID: 'SKkey', TWILIO_API_KEY_SECRET: 'key-secret' },
      ['20'],
    );
    await guard.outboundAllowed();
    expect(requests[0]?.authorization).toBe(`Basic ${Buffer.from('SKkey:key-secret').toString('base64')}`);
  });

  it('polls every ten minutes once started', async () => {
    vi.useFakeTimers();
    try {
      const { guard, requests } = setup(base, ['20', '20', '20']);
      const stop = guard.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(requests).toHaveLength(2);
      stop();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(requests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
