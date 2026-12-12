import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import {
  insertAlert,
  insertNote,
  insertScheduledCall,
  insertToolEvent,
} from '../db/calls.js';
import type { Database } from '../db/database.js';
import { decideGuestCallback, normalizeUsCaNumber } from '../calls/guest-policy.js';
import { setGuestName } from '../db/guests.js';
import { checkVerification, findPersonByPhone } from '../db/people.js';
import { HANDOFF_REASON_CODES, type CallContext } from './call-context.js';

const MAX_DAYS_AHEAD = 14;
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function offsetMinutes(instantMs: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instantMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60000);
}

/**
 * Converts a wall-clock time ('YYYY-MM-DDTHH:mm') in an IANA timezone to a UTC
 * instant, using the zone offset at the target instant so DST is respected.
 * Returns undefined when the text is not a valid date-time.
 */
export function localTimeToUtc(local: string, timezone: string): Date | undefined {
  const match = LOCAL_TIME.exec(local.trim());
  if (!match) {
    return undefined;
  }
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const asUtc = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    asUtc.getUTCFullYear() !== year ||
    asUtc.getUTCMonth() !== month - 1 ||
    asUtc.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return undefined;
  }
  // First guess with the offset at the naive instant, then re-check at the guess.
  const first = asUtc.getTime() - offsetMinutes(asUtc.getTime(), timezone) * 60000;
  const second = asUtc.getTime() - offsetMinutes(first, timezone) * 60000;
  return new Date(second);
}

function spokenTime(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(instant);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')} at ${get('hour')}:${get('minute')} ${get('dayPeriod')}`;
}

function localHour(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: 'numeric',
  }).formatToParts(instant);
  return Number(parts.find((p) => p.type === 'hour')?.value);
}

const NO_PERSON = { ok: false, error: 'no person on this call' } as const;

const NOT_A_GUEST = { ok: false, error: 'only available on guest calls' } as const;
const MAX_CALLBACK_MINUTES = 24 * 60;
const FIRST_NAME = /^[\p{L}][\p{L} '.-]{0,29}$/u;

/** Settings the tools need beyond the call itself. */
export interface ToolsConfig {
  /** Most guest callbacks the whole service schedules per UTC day. */
  guestCallbackDailyCap: number;
}

const DEFAULT_TOOLS_CONFIG: ToolsConfig = { guestCallbackDailyCap: 10 };

const CALLBACK_REFUSALS = {
  not_us_ca: 'Callbacks work for US and Canadian numbers only, so I can\'t call that number back.',
  number_daily_limit: "I've already got a callback planned for that number today, so I can't add another.",
  global_daily_limit: "I can't schedule any more callbacks today, but you're welcome to try again tomorrow.",
  number_in_use: "I can't use that number for a callback.",
  need_phone: 'What US or Canadian phone number should I call you back on?',
} as const;

function spokenMinutes(minutes: number): string {
  return minutes === 1 ? 'in about a minute' : `in about ${minutes} minutes`;
}

/** Words that show the caller asked for a person; speech recognition errors alone must not start a transfer. */
const PERSON_REQUEST =
  /\b(person|people|human|someone|somebody|real|nurse|coordinator|staff|team|operator|representative|(?:talk|speak)(?:ing)? (?:to|with))\b/i;

function mentionsPerson(utterances: readonly string[]): boolean {
  return utterances.some((text) => PERSON_REQUEST.test(text));
}

export function buildTools(
  db: Database,
  ctx: CallContext,
  clock: () => Date,
  config: ToolsConfig = DEFAULT_TOOLS_CONFIG,
): ToolSet {
  /** Runs a tool body and records its input and output as one tool_events row. */
  function logged<I, O>(
    name: string,
    run: (input: I) => O,
    redact: (input: I) => unknown = (input) => input,
  ): (input: I) => O {
    return (input) => {
      const output = run(input);
      insertToolEvent(db, {
        callId: ctx.callId,
        name,
        input: redact(input),
        output,
        createdAt: clock(),
      });
      return output;
    };
  }

  const base: ToolSet = {
    schedule_call: tool({
      description:
        "Schedule a call back to the person. Give the time as local date-time 'YYYY-MM-DDTHH:mm' in the person's own timezone. Read the day and time back to the caller first.",
      inputSchema: z.object({
        when: z.string().describe("Local date-time 'YYYY-MM-DDTHH:mm' in the person's timezone"),
        reason: z.string().describe('Why the call is being scheduled'),
        explicitRequest: z
          .boolean()
          .describe('True only when the caller explicitly asked for this exact time'),
      }),
      execute: logged('schedule_call', ({ when, reason, explicitRequest }) => {
        const person = ctx.person;
        if (!person) {
          return NO_PERSON;
        }
        const due = localTimeToUtc(when, person.timezone);
        if (!due) {
          return { ok: false, error: "time must look like 'YYYY-MM-DDTHH:mm'" };
        }
        const now = clock();
        if (due.getTime() <= now.getTime()) {
          return { ok: false, error: 'that time is in the past' };
        }
        if (due.getTime() > now.getTime() + MAX_DAYS_AHEAD * 24 * 3600 * 1000) {
          return { ok: false, error: `calls can only be scheduled up to ${MAX_DAYS_AHEAD} days ahead` };
        }
        const hour = localHour(due, person.timezone);
        if ((hour >= 21 || hour < 6) && !explicitRequest) {
          return {
            ok: false,
            error: 'that is between 9 PM and 6 AM; pick a daytime hour unless the caller asked for it',
          };
        }
        insertScheduledCall(db, {
          personId: person.id,
          dueAt: due,
          reason,
          source: 'agent',
          createdAt: now,
        });
        return { ok: true, spoken: spokenTime(due, person.timezone) };
      }),
    }),

    add_note: tool({
      description: 'Save a short note about the person for the care team and future calls.',
      inputSchema: z.object({ text: z.string() }),
      execute: logged('add_note', ({ text }) => {
        if (!ctx.person) {
          return NO_PERSON;
        }
        insertNote(db, { personId: ctx.person.id, callId: ctx.callId, text, createdAt: clock() });
        return { ok: true };
      }),
    }),

    flag_concern: tool({
      description:
        "Raise a concern for the care team when the caller says something worrying. Quote the caller's own words.",
      inputSchema: z.object({
        level: z.enum(['attention', 'urgent']),
        reason: z.string(),
        quote: z.string().describe("The caller's own words"),
      }),
      execute: logged('flag_concern', ({ level, reason, quote }) => {
        if (!ctx.person) {
          return NO_PERSON;
        }
        insertAlert(db, {
          personId: ctx.person.id,
          callId: ctx.callId,
          level,
          reason,
          quote,
          createdAt: clock(),
        });
        return { ok: true };
      }),
    }),

    transfer_to_human: tool({
      description:
        'Connect the caller with a person from the team. Use when the caller asks for a person or needs help you cannot give.',
      inputSchema: z.object({
        reason: z.string(),
        reasonCode: z
          .enum(HANDOFF_REASON_CODES)
          .describe('Why the caller needs a person: asked for one, safety, medical question, out of scope, or repeated misunderstanding'),
        summary: z.string().describe('Short summary of the call so far for the person taking over'),
      }),
      execute: logged('transfer_to_human', ({ reason, reasonCode, summary }) => {
        if (reasonCode === 'explicit_request' && !mentionsPerson(ctx.recentCallerTexts ?? [])) {
          return { ok: false, error: 'The caller did not ask for a person. Ask what they need.' };
        }
        ctx.pendingAction = { type: 'handoff', reason, reasonCode, summary };
        return { ok: true };
      }),
    }),

    verify_identity: tool({
      description:
        "Check the caller's answer to the identity question (their birth year). Call it before discussing health or earlier calls.",
      inputSchema: z.object({ answer: z.string().describe("The caller's birth year in digits, for example 1945") }),
      execute: logged('verify_identity', ({ answer }: { answer: string }) => {
        if (!ctx.person) {
          return NO_PERSON;
        }
        if (ctx.verified) {
          return { verified: true };
        }
        if (ctx.verifyFailures >= 2) {
          return {
            verified: false,
            locked: true,
            note: 'Do not discuss earlier calls or health details. Do not transfer for this; keep chatting politely.',
          };
        }
        if (checkVerification(db, ctx.person.id, answer)) {
          ctx.verified = true;
          return { verified: true };
        }
        ctx.verifyFailures += 1;
        if (ctx.verifyFailures >= 2) {
          insertNote(db, {
            personId: ctx.person.id,
            callId: ctx.callId,
            text: 'Identity check failed twice on this call.',
            createdAt: clock(),
          });
          return {
            verified: false,
            locked: true,
            note: 'Do not discuss earlier calls or health details. Do not transfer for this; keep chatting politely.',
          };
        }
        return { verified: false, attemptsLeft: 1 };
      }, () => ({ answer: '[redacted]' })),
    }),

    end_call: tool({
      description: 'End the call. Use it after you have said goodbye.',
      inputSchema: z.object({ reason: z.string() }),
      execute: logged('end_call', ({ reason }) => {
        ctx.pendingAction = { type: 'end', reason };
        // Everything after this is spoken aloud: the model must not narrate the tool.
        return {
          ok: true,
          note: 'The line closes after your goodbye. Do not mention this tool or say that the call has ended.',
        };
      }),
    }),
  };

  const guestTools: ToolSet = {
    save_guest_details: tool({
      description:
        "Save the guest's first name and, when they tell you something to remember for next time, a short note about it.",
      inputSchema: z.object({
        firstName: z.string().optional().describe("The guest's first name"),
        rememberThis: z.string().optional().describe('Something the guest wants remembered'),
      }),
      execute: logged('save_guest_details', ({ firstName, rememberThis }) => {
        const person = ctx.person;
        if (person?.type !== 'guest') {
          return NOT_A_GUEST;
        }
        const name = firstName?.trim();
        if (name !== undefined && name !== '') {
          if (!FIRST_NAME.test(name)) {
            return { ok: false, error: 'that does not look like a first name' };
          }
          setGuestName(db, person.id, name);
          ctx.person = { ...person, preferredName: name, fullName: name };
        }
        const note = rememberThis?.trim();
        if (note !== undefined && note !== '') {
          insertNote(db, { personId: person.id, callId: ctx.callId, text: note, createdAt: clock() });
        }
        return { ok: true };
      }),
    }),

    schedule_guest_callback: tool({
      description:
        "Schedule a first check-in callback to the guest. Only after they agreed. Leave phone out to call the number they are calling from; for browser callers pass the US or Canadian number they gave.",
      inputSchema: z.object({
        phone: z.string().optional().describe('US or Canadian phone number, when the guest gave one'),
        minutesFromNow: z.number().describe('How many minutes from now to call, usually 2'),
      }),
      execute: logged('schedule_guest_callback', ({ phone, minutesFromNow }) => {
        const person = ctx.person;
        if (person?.type !== 'guest') {
          return NOT_A_GUEST;
        }
        const refuse = (reason: keyof typeof CALLBACK_REFUSALS) => ({
          ok: false,
          reason,
          spoken: CALLBACK_REFUSALS[reason],
        });
        const typed = phone?.trim();
        const target =
          typed !== undefined && typed !== '' ? normalizeUsCaNumber(typed) : (person.phoneE164 ?? undefined);
        if (typed !== undefined && typed !== '' && target === undefined) {
          return refuse('not_us_ca');
        }
        if (target === undefined) {
          return refuse('need_phone');
        }
        const owner = findPersonByPhone(db, target);
        if (owner !== undefined && owner.id !== person.id) {
          return refuse('number_in_use');
        }
        const now = clock();
        const decision = decideGuestCallback(db, {
          phoneE164: target,
          now,
          dailyCap: config.guestCallbackDailyCap,
        });
        if (!decision.ok) {
          return refuse(decision.reason);
        }
        if (person.phoneE164 !== target) {
          db.prepare('UPDATE people SET phone_e164 = ? WHERE id = ?').run(target, person.id);
          ctx.person = { ...person, phoneE164: target };
        }
        const minutes = Math.min(MAX_CALLBACK_MINUTES, Math.max(1, Math.round(minutesFromNow)));
        insertScheduledCall(db, {
          personId: person.id,
          dueAt: new Date(now.getTime() + minutes * 60000),
          reason: 'First check-in callback requested during a demo call',
          source: 'judge',
          createdAt: now,
        });
        return { ok: true, spoken: spokenMinutes(minutes) };
      }),
    }),
  };

  if (ctx.person?.type === 'guest') {
    // Guests have no health data to verify, and callbacks go through the guest limits only.
    const kept = Object.fromEntries(
      Object.entries(base).filter(([name]) => name !== 'verify_identity' && name !== 'schedule_call'),
    );
    return { ...kept, ...guestTools };
  }
  return base;
}
