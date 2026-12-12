import type { FastifyInstance } from 'fastify';
import type { GuestSessions } from '../api/guest-sessions.js';
import type { Config } from '../config.js';
import {
  findCallByTwilioSid,
  insertAlert,
  isCallVerified,
  parseReasonCode,
  setHandoffRequest,
  setHandoffStatus,
} from '../db/calls.js';
import type { Database } from '../db/database.js';
import { createGuest, findOrCreateGuestByPhone } from '../db/guests.js';
import { findPersonByPhone, getPerson, type Person } from '../db/people.js';
import {
  publishHandoffConnected,
  publishHandoffRinging,
  publishHandoffUnanswered,
} from '../events/publish.js';
import { recordLastStatus } from '../db/schedule.js';
import { findVoice } from '../relay/voices.js';
import {
  HANGUP_TWIML,
  buildHints,
  conversationRelayTwiml,
  dialCoordinatorTwiml,
  sayAndHangupTwiml,
  sayVoiceFor,
  whisperTwiml,
} from '../twilio/conversation-relay-twiml.js';
import { verifyTwilioWebhook } from '../twilio/signature.js';

const AFTER_RELAY_PATH = '/twiml/after-relay';
const DEFAULT_GREETING = 'Hi, this is Wren from Sunrise Care. How are you doing today?';
const UNKNOWN_CALLER_GREETING =
  'Hi, this is Wren from Sunrise Care. This is a demo of WarmCall, a check-in caller, and everything here is fictional. What\'s your first name?';
const NO_ONE_AVAILABLE_GREETING =
  "I'm sorry, nobody from the team could pick up right now. I've written everything down and someone will call you back soon. Is there anything else you'd like me to pass on?";
/** `AnsweredBy` values that mean an answering machine finished its greeting, or a fax. */
const VOICEMAIL_ANSWERED_BY = /^(machine_end_(beep|silence|other)|fax)$/;
const MAX_REASON_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;
const MAX_WHISPER_SUMMARY_LENGTH = 220;

/** The first sentence of a summary, shortened to a length that is quick to listen to. */
function firstSentence(text: string): string {
  const match = /^.*?[.!?](?=\s|$)/.exec(text.trim());
  const sentence = (match?.[0] ?? text).trim();
  return sentence.length > MAX_WHISPER_SUMMARY_LENGTH
    ? `${sentence.slice(0, MAX_WHISPER_SUMMARY_LENGTH - 1).trimEnd()}…`
    : sentence;
}

/** The sentence-ending punctuation is added when the text does not end with one. */
const ended = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** Keeps only the last two digits of a phone number for logging. */
function maskPhone(value: unknown): string {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 2 ? `***${digits.slice(-2)}` : '***';
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A guest who has not given a name yet is stored as "Guest". */
const hasName = (person: Person): boolean => person.preferredName !== 'Guest';

function startOfUtcDay(now: Date): string {
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

function countBrowserCallsToday(db: Database, now: Date): number {
  const row = db
    .prepare<[string], { n: number }>(
      "SELECT COUNT(*) AS n FROM calls WHERE direction = 'browser' AND started_at >= ?",
    )
    .get(startOfUtcDay(now));
  return row?.n ?? 0;
}

interface ScheduledCallRow {
  id: number;
  person_id: number;
}

/**
 * Registers the TwiML webhooks: the inbound entry point (phone and browser),
 * the outbound entry point for scheduled calls, and the callbacks that follow a
 * ConversationRelay session (human handoff and its unanswered fallback).
 */
export function registerTwimlRoutes(
  app: FastifyInstance,
  config: Config,
  db: Database,
  guestSessions?: GuestSessions,
): void {
  const preHandler = verifyTwilioWebhook(config);
  // The signature check guarantees PUBLIC_BASE_URL is set.
  const hostOf = (): string => new URL(config.PUBLIC_BASE_URL ?? '').host;

  const relay = (
    voice: ReturnType<typeof findVoice>,
    welcomeGreeting: string,
    params: Record<string, string>,
  ): string =>
    conversationRelayTwiml({
      config,
      host: hostOf(),
      welcomeGreeting,
      params,
      voice,
      hints: buildHints(db),
      actionPath: AFTER_RELAY_PATH,
    });

  app.post('/twiml/inbound', { preHandler }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const from = asString(body.From);
    const now = new Date();
    reply.type('text/xml');
    // Only ids from the voice allowlist are honoured; anything else is ignored.
    const voice = findVoice(body.voice);
    request.log.info(
      { from: from.startsWith('client:') ? from.slice(0, 14) : maskPhone(from), callSid: body.CallSid },
      'inbound call',
    );

    if (from === 'client:coordinator') {
      // The coordinator softphone only receives calls; it must never reach the agent.
      return sayAndHangupTwiml('This line is not available.');
    }

    if (from.startsWith('client:spike-')) {
      return relay(voice, DEFAULT_GREETING, { direction: 'browser', purpose: 'guest' });
    }

    if (from.startsWith('client:guest-')) {
      if (countBrowserCallsToday(db, now) >= config.GUEST_BROWSER_CALLS_DAILY_CAP) {
        return sayAndHangupTwiml(
          "Thanks for trying WarmCall. We've reached today's limit on demo calls, so please try again tomorrow.",
        );
      }
      const session = guestSessions?.lookup(from.slice('client:'.length));
      const viewKeyParam: Record<string, string> = session ? { viewKey: session.viewKey } : {};
      const demoResident =
        session?.demoPersonId != null ? getPerson(db, session.demoPersonId) : undefined;
      if (demoResident?.type === 'resident') {
        // Browser demo as the resident: the caller is trusted, so the runtime skips verification.
        return relay(
          voice,
          `Hi ${demoResident.preferredName}, it's Wren from Sunrise Care. How are you doing today?`,
          {
            direction: 'browser',
            purpose: 'inbound',
            personId: String(demoResident.id),
            demo: '1',
            ...viewKeyParam,
          },
        );
      }
      const guest = createGuest(db, { now });
      return relay(voice, UNKNOWN_CALLER_GREETING, {
        direction: 'browser',
        purpose: 'guest',
        personId: String(guest.id),
        ...viewKeyParam,
      });
    }

    const known = from.startsWith('+') ? findPersonByPhone(db, from) : undefined;
    if (known?.type === 'resident') {
      return relay(
        voice,
        `Hi ${known.preferredName}, it's Wren from Sunrise Care. How are you doing today?`,
        { direction: 'inbound', purpose: 'inbound', personId: String(known.id) },
      );
    }

    const guest = known ?? (from.startsWith('+') ? findOrCreateGuestByPhone(db, from, now) : createGuest(db, { now }));
    const greeting = known && hasName(guest)
      ? `Hi ${guest.preferredName}, it's Wren from Sunrise Care again. Good to hear from you.`
      : UNKNOWN_CALLER_GREETING;
    return relay(voice, greeting, {
      direction: 'inbound',
      purpose: 'guest',
      personId: String(guest.id),
    });
  });

  app.post('/twiml/outbound', { preHandler }, (request, reply) => {
    reply.type('text/xml');
    const query = (request.query ?? {}) as Record<string, unknown>;
    const id = Number(asString(query.scheduledCallId));
    const scheduled = Number.isInteger(id)
      ? db
          .prepare<[number], ScheduledCallRow>('SELECT id, person_id FROM scheduled_calls WHERE id = ?')
          .get(id)
      : undefined;
    const person = scheduled ? getPerson(db, scheduled.person_id) : undefined;
    if (!scheduled || !person) {
      request.log.warn({ scheduledCallId: asString(query.scheduledCallId) }, 'outbound twiml for unknown scheduled call');
      return HANGUP_TWIML;
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    if (VOICEMAIL_ANSWERED_BY.test(asString(body.AnsweredBy))) {
      // Leave a short fixed message, no health words, and let the status callback retry later.
      recordLastStatus(db, scheduled.id, 'voicemail');
      request.log.info({ scheduledCallId: scheduled.id, answeredBy: body.AnsweredBy }, 'call.voicemail');
      const greeting = hasName(person) ? `Hi ${person.preferredName}, it's` : "Hi, it's";
      return sayAndHangupTwiml(
        person.type === 'resident'
          ? `${greeting} Wren from Sunrise Care with your check-in. I'll try again later. Take care.`
          : `${greeting} Wren from Sunrise Care, returning your call. Sorry I missed you. I'll try again later. Take care.`,
      );
    }

    const params = {
      direction: 'outbound',
      personId: String(person.id),
      scheduledCallId: String(scheduled.id),
    };
    if (person.type === 'resident') {
      return relay(
        undefined,
        `Hi ${person.preferredName}, it's Wren from Sunrise Care, calling for your check-in. Is now a good time?`,
        { ...params, purpose: 'checkin' },
      );
    }
    const name = hasName(person) ? ` ${person.preferredName}` : '';
    return relay(
      undefined,
      `Hi${name}, it's Wren from Sunrise Care calling you back, like I promised. Do you have a couple of minutes?`,
      { ...params, purpose: 'guest' },
    );
  });

  app.post(AFTER_RELAY_PATH, { preHandler }, (request, reply) => {
    reply.type('text/xml');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const handoffData = asString(body.HandoffData);
    if (asString(body.SessionStatus) !== 'ended' || handoffData === '') {
      return HANGUP_TWIML;
    }

    let reason = 'unspecified';
    let summary = '';
    let reasonCode: ReturnType<typeof parseReasonCode> = null;
    try {
      const parsed = JSON.parse(handoffData) as {
        reason?: unknown;
        reasonCode?: unknown;
        summary?: unknown;
      };
      reasonCode = parseReasonCode(parsed.reasonCode);
      if (typeof parsed.reason === 'string' && parsed.reason.trim() !== '') {
        reason = parsed.reason.trim().slice(0, MAX_REASON_LENGTH);
      }
      if (typeof parsed.summary === 'string') {
        summary = parsed.summary.trim().slice(0, MAX_SUMMARY_LENGTH);
      }
    } catch {
      // Malformed handoff data still gets the caller a human.
    }
    const handoffSid = asString(body.CallSid);
    const handoffCall = findCallByTwilioSid(db, handoffSid);
    if (handoffCall) {
      setHandoffRequest(db, handoffCall.id, { status: 'ringing', reason, reasonCode, summary });
    }
    publishHandoffRinging(db, handoffCall?.id ?? 0, reason, summary, reasonCode);
    request.log.info({ callSid: body.CallSid, reason, reasonCode }, 'handing off to coordinator');
    const actionUrl = `https://${hostOf()}/twiml/after-dial?reason=${encodeURIComponent(reason)}`;
    const whisperUrl = `https://${hostOf()}/twiml/whisper?callSid=${encodeURIComponent(handoffSid)}`;
    return dialCoordinatorTwiml(config.HANDOFF_DIAL_TIMEOUT_S, actionUrl, whisperUrl);
  });

  /**
   * Played to the coordinator alone after they accept and before the caller is bridged:
   * who is calling, whether their identity is confirmed, why, and one sentence of context.
   */
  app.post('/twiml/whisper', { preHandler }, (request, reply) => {
    reply.type('text/xml');
    const query = (request.query ?? {}) as Record<string, unknown>;
    const call = findCallByTwilioSid(db, asString(query.callSid));
    const sayVoice = sayVoiceFor(config.RELAY_TTS_PROVIDER, config.RELAY_VOICE);
    if (!call) {
      return whisperTwiml('Transfer from Wren. Connecting you now.', sayVoice);
    }

    const person = call.personId === null ? undefined : getPerson(db, call.personId);
    const resident = person?.type === 'resident';
    const parts: string[] = [];
    if (call.reasonCode === 'safety') {
      parts.push('Urgent.');
    }
    const name = person && hasName(person) ? person.preferredName : 'a caller';
    if (resident) {
      parts.push(`${name} is on the line, ${isCallVerified(db, call.id) ? 'identity confirmed' : 'identity not confirmed'}.`);
    } else {
      parts.push(`${name === 'a caller' ? 'A guest' : `${name}, a guest,`} is on the line.`);
    }
    if (call.reason && call.reason !== 'unspecified') {
      parts.push(`Reason: ${ended(call.reason)}`);
    }
    if (call.summary) {
      parts.push(ended(firstSentence(call.summary)));
    }
    parts.push('Connecting now.');

    if (call.handoffStatus !== 'connected') {
      setHandoffStatus(db, call.id, 'connected');
      publishHandoffConnected(db, call.id);
    }
    return whisperTwiml(parts.join(' '), sayVoice);
  });

  app.post('/twiml/after-dial', { preHandler }, (request, reply) => {
    reply.type('text/xml');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const callSid = asString(body.CallSid);
    const call = findCallByTwilioSid(db, callSid);
    if (asString(body.DialCallStatus) === 'completed') {
      if (call && call.handoffStatus !== 'connected') {
        setHandoffStatus(db, call.id, 'connected');
        publishHandoffConnected(db, call.id);
      }
      return HANGUP_TWIML;
    }

    const query = (request.query ?? {}) as Record<string, unknown>;
    const reason = asString(query.reason).slice(0, MAX_REASON_LENGTH) || 'unspecified';

    const params: Record<string, string> = {
      direction: call?.direction ?? 'inbound',
      purpose: 'no_one_available',
      handoffReason: reason,
    };
    if (call) {
      setHandoffStatus(db, call.id, 'unanswered');
      publishHandoffUnanswered(db, call.id, reason);
    }
    const person = call?.personId == null ? undefined : getPerson(db, call.personId);
    if (call && person) {
      params.personId = String(person.id);
      // The caller was promised a call back, so the alert is a task for a person to do.
      insertAlert(db, {
        personId: person.id,
        callId: call.id,
        level: call.reasonCode === 'safety' ? 'urgent' : 'attention',
        reason: `Call back ${person.preferredName}: ${reason}`,
        quote: '',
        kind: 'callback',
      });
    } else {
      request.log.warn({ callSid }, 'unanswered handoff for a call without a person');
    }
    return relay(undefined, NO_ONE_AVAILABLE_GREETING, params);
  });
}
