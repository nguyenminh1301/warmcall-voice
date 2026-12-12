import type { Database } from '../db/database.js';

// North American Numbering Plan area codes outside the US and Canada (Caribbean
// nations, Bermuda), plus premium, personal and non-geographic codes. Calls to
// them cost far more than US/CA calls and are a known toll-fraud target.
const BLOCKED_AREA_CODES = new Set([
  '242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721',
  '758', '767', '784', '809', '829', '849', '868', '869', '876',
  '900', '976', '500', '521', '522', '533', '544', '566', '577', '588', '700',
  '800', '822', '833', '844', '855', '866', '877', '888',
]);

/**
 * True when the number is a plain US or Canadian number we may call back:
 * `+1`, ten digits, a valid area code and exchange, and not a blocked code.
 */
export function isCallbackNumber(e164: string): boolean {
  const match = /^\+1([2-9]\d{2})([2-9]\d{2})\d{4}$/.exec(e164);
  if (!match) return false;
  const [, area, exchange] = match as unknown as [string, string, string];
  if (area.endsWith('11') || exchange.endsWith('11')) return false;
  return !BLOCKED_AREA_CODES.has(area);
}

/** Normalizes a typed US/CA number ("(415) 555-0100", "415.555.0100") to E.164, or undefined. */
export function normalizeUsCaNumber(input: string): string | undefined {
  const digits = input.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length !== 10) return undefined;
  const e164 = `+1${national}`;
  return isCallbackNumber(e164) ? e164 : undefined;
}

export type CallbackDecision =
  | { ok: true }
  | { ok: false; reason: 'not_us_ca' | 'number_daily_limit' | 'global_daily_limit' };

const utcDayStart = (now: Date): string => `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;

/**
 * Decides whether a guest callback to `phoneE164` may be scheduled now: US/CA
 * numbers only, one guest callback per number per UTC day, and at most
 * `dailyCap` guest callbacks in total per UTC day (DESIGN §13).
 */
export function decideGuestCallback(
  db: Database,
  input: { phoneE164: string; now: Date; dailyCap: number },
): CallbackDecision {
  if (!isCallbackNumber(input.phoneE164)) return { ok: false, reason: 'not_us_ca' };
  const since = utcDayStart(input.now);
  const forNumber = db
    .prepare<[string, string], { n: number }>(
      `SELECT COUNT(*) AS n FROM scheduled_calls s JOIN people p ON p.id = s.person_id
       WHERE s.source = 'judge' AND p.phone_e164 = ? AND s.created_at >= ?`,
    )
    .get(input.phoneE164, since);
  if ((forNumber?.n ?? 0) >= 1) return { ok: false, reason: 'number_daily_limit' };
  const total = db
    .prepare<[string], { n: number }>(
      "SELECT COUNT(*) AS n FROM scheduled_calls WHERE source = 'judge' AND created_at >= ?",
    )
    .get(since);
  if ((total?.n ?? 0) >= input.dailyCap) return { ok: false, reason: 'global_daily_limit' };
  return { ok: true };
}
