import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import {
  listDueScheduledCalls,
  markPlaced,
  markResult,
  type ScheduledCall,
} from '../db/schedule.js';
import { isCallbackNumber } from './guest-policy.js';
import type { Dialer } from './dialer.js';
import type { OutboundGate } from './spend-guard.js';

export interface SchedulerLog {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface SchedulerDeps {
  db: Database;
  dialer: Dialer;
  /** Decides whether the Twilio budget still allows outbound calls. */
  guard: OutboundGate;
  config: Config;
  now: Date;
  log: SchedulerLog;
}

const MAX_CALLS_PER_TICK = 10;

/** Keeps only the last two digits of a phone number for logging. */
export function maskPhone(phone: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 2 ? `***${digits.slice(-2)}` : '***';
}

async function dialOne(call: ScheduledCall, deps: SchedulerDeps): Promise<void> {
  const { db, dialer, config, log } = deps;
  const phone = call.phoneE164;
  const phoneTail = maskPhone(phone);

  // Daily default check-ins are shown as simulated and never dialed: the demo
  // residents are fictional, and the one mapped to a real phone is called only
  // by "Call now" or a call she asked the agent to book.
  if (call.source === 'default') {
    markResult(db, call.id, 'cancelled', 'default_not_dialed');
    log.info({ scheduledCallId: call.id }, 'scheduler.skipped_default');
    return;
  }
  if (!phone) {
    markResult(db, call.id, 'cancelled', 'no_phone');
    log.warn({ scheduledCallId: call.id }, 'scheduler.skipped_no_phone');
    return;
  }
  if (call.personType === 'guest' && !isCallbackNumber(phone)) {
    markResult(db, call.id, 'cancelled', 'not_us_ca');
    log.warn({ scheduledCallId: call.id, phone: phoneTail }, 'scheduler.skipped_guest_number');
    return;
  }
  const timeLimitS =
    call.personType === 'guest' ? config.GUEST_CALL_MAX_S : config.CALL_MAX_S + 60;
  try {
    const { sid } = await dialer.placeCall({ to: phone, scheduledCallId: call.id, timeLimitS });
    markPlaced(db, call.id, sid);
    log.info({ scheduledCallId: call.id, phone: phoneTail, sid }, 'scheduler.placed');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    markResult(db, call.id, 'failed', `dial_error: ${message}`.slice(0, 200));
    log.warn({ scheduledCallId: call.id, phone: phoneTail, error: message }, 'scheduler.dial_failed');
  }
}

/** Dials every call that is due now. Does nothing unless outbound calls are enabled. */
export async function runSchedulerTick(deps: SchedulerDeps): Promise<void> {
  if (!deps.config.OUTBOUND_CALLS_ENABLED) return;
  // Due calls stay pending while the budget guard has outbound dialing paused.
  if (!(await deps.guard.outboundAllowed())) {
    deps.log.warn({ reason: deps.guard.status().reason }, 'scheduler.paused_by_spend_guard');
    return;
  }
  const due = listDueScheduledCalls(deps.db, deps.now, MAX_CALLS_PER_TICK);
  for (const call of due) {
    await dialOne(call, deps);
  }
}

/** Runs a tick every `tickS` seconds, skipping a tick while the previous one runs. Returns a stop function. */
export function startScheduler(
  deps: Omit<SchedulerDeps, 'now'> & { clock?: () => Date },
  tickS: number,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    const now = (deps.clock ?? (() => new Date()))();
    runSchedulerTick({ ...deps, now })
      .catch((error: unknown) => {
        deps.log.warn(
          { error: error instanceof Error ? error.message : String(error) },
          'scheduler.tick_failed',
        );
      })
      .finally(() => {
        running = false;
      });
  }, Math.max(1, tickS) * 1000);
  return () => clearInterval(timer);
}
