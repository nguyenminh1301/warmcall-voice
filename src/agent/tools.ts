import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import {
  insertAlert,
  insertNote,
  insertScheduledCall,
  insertToolEvent,
} from '../db/calls.js';
import type { Database } from '../db/database.js';
import { checkVerification } from '../db/people.js';
import type { CallContext } from './call-context.js';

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

export function buildTools(db: Database, ctx: CallContext, clock: () => Date): ToolSet {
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

  return {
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
        summary: z.string().describe('Short summary of the call so far for the person taking over'),
      }),
      execute: logged('transfer_to_human', ({ reason, summary }) => {
        ctx.pendingAction = { type: 'handoff', reason, summary };
        return {
          ok: true,
          say: 'Tell the caller you are connecting them with someone from the team now.',
        };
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
          return { verified: false, locked: true };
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
          return { verified: false, locked: true };
        }
        return { verified: false, attemptsLeft: 1 };
      }, () => ({ answer: '[redacted]' })),
    }),

    end_call: tool({
      description: 'End the call. Use it after you have said goodbye.',
      inputSchema: z.object({ reason: z.string() }),
      execute: logged('end_call', ({ reason }) => {
        ctx.pendingAction = { type: 'end', reason };
        return { ok: true };
      }),
    }),
  };
}
