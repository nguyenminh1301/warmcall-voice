import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import {
  deferScheduledCall,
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

const QUIET_START_HOUR = 21;
const QUIET_END_HOUR = 6;
const MAX_CALLS_PER_TICK = 10;

/** Keeps only the last two digits of a phone number for logging. */
export function maskPhone(phone: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 2 ? `***${digits.slice(-2)}` : '***';
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

function localParts(date: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
  }).formatToParts(date);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

function offsetMs(date: Date, timeZone: string): number {
  const p = localParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, date.getUTCMinutes(), date.getUTCSeconds());
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The UTC instant at which the wall clock in `timeZone` reads the given local time. */
function localToUtc(timeZone: string, year: number, month: number, day: number, hour: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour);
  const first = guess - offsetMs(new Date(guess), timeZone);
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

/**
 * When `due` falls in quiet hours (21:00 to 06:00 local), returns 06:00 local
 * of the next morning; otherwise undefined.
 */
export function quietHoursDeferral(due: Date, timeZone: string): Date | undefined {
  const local = localParts(due, timeZone);
  if (local.hour >= QUIET_START_HOUR) {
    const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    return localToUtc(
      timeZone,
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      QUIET_END_HOUR,
    );
  }
  if (local.hour < QUIET_END_HOUR) {
    return localToUtc(timeZone, local.year, local.month, local.day, QUIET_END_HOUR);
  }
  return undefined;
}

async function dialOne(call: ScheduledCall, deps: SchedulerDeps): Promise<void> {
  const { db, dialer, config, now, log } = deps;
  const phone = call.phoneE164;
  const phoneTail = maskPhone(phone);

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
  // Agent and judge calls were checked for quiet hours when they were created.
  // Only automatic default check-ins wait for daytime. "Call now" (manual) is an
  // explicit admin action, and agent/judge calls were checked when they were booked.
  if (call.source === 'default') {
    const deferred = quietHoursDeferral(now, call.timezone);
    if (deferred) {
      deferScheduledCall(db, call.id, deferred, 'quiet_hours');
      log.info(
        { scheduledCallId: call.id, deferredTo: deferred.toISOString() },
        'scheduler.deferred_quiet_hours',
      );
      return;
    }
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
