import type { Config } from '../config.js';
import type { SpendPauseReason, SpendStatus } from '../shared/api-types.js';

export type { SpendPauseReason, SpendStatus };

/** What routes and the scheduler need from the guard; tests inject fakes. */
export interface OutboundGate {
  /** Re-reads the balance when the cached value is older than a minute, then decides. */
  outboundAllowed(): Promise<boolean>;
  /** The decision from the last balance read, without any network access. */
  status(): SpendStatus;
}

export interface SpendGuardLog {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface SpendGuardOptions {
  config: Config;
  fetch?: typeof fetch;
  now?: () => Date;
  log?: SpendGuardLog;
  /** Called once each time outbound calls switch from allowed to paused because of spend. */
  onPaused?: (status: SpendStatus) => void;
}

export const BALANCE_CACHE_MS = 60_000;
export const BALANCE_POLL_MS = 10 * 60_000;

/**
 * Fail-closed kill switch for outbound calls. Outbound dialing is allowed only
 * while it is enabled, the Twilio balance is known and the money spent since
 * the start balance is below the budget minus the reserve. Inbound calls never
 * consult it.
 */
export class SpendGuard implements OutboundGate {
  private readonly config: Config;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;
  private readonly log: SpendGuardLog | undefined;
  private readonly onPaused: ((status: SpendStatus) => void) | undefined;
  private balanceUsd: number | null = null;
  private lastCheckMs: number | null = null;
  private lastCheckedAt: string | null = null;
  private inFlight: Promise<void> | undefined;
  private lastAllowed: boolean | undefined;

  constructor(options: SpendGuardOptions) {
    this.config = options.config;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.log = options.log;
    this.onPaused = options.onPaused;
  }

  status(): SpendStatus {
    const { config } = this;
    const start = config.TWILIO_BALANCE_AT_START_USD;
    const spentUsd =
      start === undefined || this.balanceUsd === null ? null : round2(start - this.balanceUsd);
    const stopAtSpentUsd = round2(config.TWILIO_BUDGET_USD - config.TWILIO_OUTBOUND_STOP_REMAINING_USD);
    let reason: SpendPauseReason | null = null;
    if (!config.OUTBOUND_CALLS_ENABLED) reason = 'outbound_disabled';
    else if (start === undefined) reason = 'start_balance_missing';
    else if (spentUsd === null) reason = 'balance_unknown';
    else if (spentUsd >= stopAtSpentUsd) reason = 'budget_reached';
    return {
      outboundAllowed: reason === null,
      reason,
      balanceUsd: this.balanceUsd,
      spentUsd,
      stopAtSpentUsd,
      lastCheckedAt: this.lastCheckedAt,
    };
  }

  async outboundAllowed(): Promise<boolean> {
    const stale = this.lastCheckMs === null || this.now().getTime() - this.lastCheckMs > BALANCE_CACHE_MS;
    if (stale) await this.refresh();
    return this.status().outboundAllowed;
  }

  /** Reads the balance now; concurrent callers share one request. */
  refresh(): Promise<void> {
    this.inFlight ??= this.readBalance().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  /** Checks the balance every ten minutes until the returned function is called. */
  start(intervalMs = BALANCE_POLL_MS): () => void {
    void this.refresh();
    const timer = setInterval(() => void this.refresh(), intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  private async readBalance(): Promise<void> {
    let balance: number | null = null;
    try {
      balance = await this.fetchBalance();
    } catch (error) {
      this.log?.warn(
        { error: error instanceof Error ? error.message : String(error) },
        'spend.balance_read_failed',
      );
    }
    this.balanceUsd = balance;
    const at = this.now();
    this.lastCheckMs = at.getTime();
    this.lastCheckedAt = at.toISOString();
    this.reportChange();
  }

  private async fetchBalance(): Promise<number | null> {
    const { config } = this;
    if (config.TWILIO_BALANCE_OVERRIDE_USD !== undefined) return config.TWILIO_BALANCE_OVERRIDE_USD;
    const accountSid = config.TWILIO_ACCOUNT_SID;
    const user = config.TWILIO_API_KEY_SID ?? accountSid;
    const secret = config.TWILIO_API_KEY_SID ? config.TWILIO_API_KEY_SECRET : config.TWILIO_AUTH_TOKEN;
    if (!accountSid || !user || !secret) return null;
    const response = await this.fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Balance.json`,
      { headers: { Authorization: `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}` } },
    );
    if (!response.ok) throw new Error(`Twilio balance request returned ${String(response.status)}`);
    const body = (await response.json()) as { balance?: unknown };
    const value = Number(body.balance);
    return typeof body.balance === 'string' && Number.isFinite(value) ? value : null;
  }

  /** Logs `spend.paused` and `spend.resumed` once per change; a disabled flag is configuration, not a spend event. */
  private reportChange(): void {
    const status = this.status();
    if (status.reason === 'outbound_disabled') {
      this.lastAllowed = undefined;
      return;
    }
    if (this.lastAllowed === status.outboundAllowed) return;
    const previous = this.lastAllowed;
    this.lastAllowed = status.outboundAllowed;
    if (!status.outboundAllowed) {
      this.log?.warn(
        { reason: status.reason, spentUsd: status.spentUsd, stopAtSpentUsd: status.stopAtSpentUsd },
        'spend.paused',
      );
      this.onPaused?.(status);
    } else if (previous === false) {
      this.log?.info({ spentUsd: status.spentUsd }, 'spend.resumed');
    }
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
