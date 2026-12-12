import type { FastifyInstance } from 'fastify';
import { decideGuestCallback, normalizeUsCaNumber } from '../calls/guest-policy.js';
import type { OutboundGate } from '../calls/spend-guard.js';
import type { Config } from '../config.js';
import { insertScheduledCall } from '../db/calls.js';
import type { Database } from '../db/database.js';
import { findOrCreateGuestByPhone, setGuestName } from '../db/guests.js';
import { findPersonByPhone } from '../db/people.js';

export interface CallbackRequestDeps {
  config: Config;
  /** Budget guard; callbacks are refused while it is paused. */
  guard: OutboundGate;
  db: Database;
  clock?: () => Date;
  fetch?: typeof fetch;
}

const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const IP_LIMIT = 3;
const IP_WINDOW_MS = 60 * 60 * 1000;
const MAX_NAME_LENGTH = 40;

async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  try {
    const response = await doFetch(TURNSTILE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: remoteIp }).toString(),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch {
    return false;
  }
}

/**
 * `POST /api/callback-request`: a visitor of the Try-it page asks for a guest
 * check-in call. Public, so it is protected by Turnstile, a per-IP limit and
 * the guest callback policy.
 */
export function registerCallbackRequestRoute(
  app: FastifyInstance,
  deps: CallbackRequestDeps,
): void {
  const { config, db, guard } = deps;
  const clock = deps.clock ?? (() => new Date());
  const doFetch = deps.fetch ?? fetch;
  const requestsByIp = new Map<string, number[]>();

  function takeIpSlot(ip: string, now: number): number | undefined {
    const recent = (requestsByIp.get(ip) ?? []).filter((at) => now - at < IP_WINDOW_MS);
    if (recent.length >= IP_LIMIT) {
      requestsByIp.set(ip, recent);
      return Math.ceil(((recent[0] as number) + IP_WINDOW_MS - now) / 1000);
    }
    recent.push(now);
    requestsByIp.set(ip, recent);
    return undefined;
  }

  app.post('/api/callback-request', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const phone = typeof body.phone === 'string' ? normalizeUsCaNumber(body.phone) : undefined;
    if (!phone) {
      return reply.code(400).send({ ok: false, reason: 'invalid_phone' });
    }
    const rawName = typeof body.firstName === 'string' ? body.firstName.trim() : '';
    const firstName = rawName.slice(0, MAX_NAME_LENGTH);

    const now = clock();
    const retryAfter = takeIpSlot(request.ip, now.getTime());
    if (retryAfter !== undefined) {
      return reply
        .code(429)
        .header('retry-after', String(retryAfter))
        .send({ ok: false, reason: 'ip_limit' });
    }

    if (config.TURNSTILE_SECRET_KEY) {
      const token = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
      const verified =
        token !== '' &&
        (await verifyTurnstile(config.TURNSTILE_SECRET_KEY, token, request.ip, doFetch));
      if (!verified) {
        return reply.code(400).send({ ok: false, reason: 'turnstile_failed' });
      }
    }

    if (findPersonByPhone(db, phone)?.type === 'resident') {
      return reply.code(409).send({ ok: false, reason: 'resident_number' });
    }
    const decision = decideGuestCallback(db, {
      phoneE164: phone,
      now,
      dailyCap: config.GUEST_CALLBACK_DAILY_CAP,
    });
    if (!decision.ok) {
      return reply
        .code(decision.reason === 'not_us_ca' ? 400 : 429)
        .send({ ok: false, reason: decision.reason });
    }

    const guest = findOrCreateGuestByPhone(db, phone, now);
    if (firstName) setGuestName(db, guest.id, firstName);
    insertScheduledCall(db, {
      personId: guest.id,
      dueAt: now,
      reason: 'Try-it callback request',
      source: 'judge',
      createdAt: now,
    });
    request.log.info({ phone: `***${phone.slice(-2)}` }, 'callback.requested');

    if (!(await guard.outboundAllowed())) {
      return reply.code(503).send({ ok: false, reason: 'callbacks_paused' });
    }
    return { ok: true, etaSeconds: Math.max(5, config.SCHEDULER_TICK_S) };
  });
}
