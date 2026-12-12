import type { Database } from '../db/database.js';
import { getMemory, getPerson, type Memory, type Person } from '../db/people.js';

export const HANDOFF_REASON_CODES = [
  'explicit_request',
  'safety',
  'medical_question',
  'out_of_scope',
  'repeated_misunderstanding',
] as const;

export type HandoffReasonCode = (typeof HANDOFF_REASON_CODES)[number];

export type PendingAction =
  | { type: 'end'; reason: string }
  | { type: 'handoff'; reason: string; reasonCode: HandoffReasonCode; summary: string };

/** Mutable per-call state shared by the system prompt, the tools and the relay session. */
export interface CallContext {
  callId: number;
  person?: Person;
  memory?: Memory;
  direction: 'inbound' | 'outbound' | 'browser' | 'text';
  purpose: 'checkin' | 'inbound' | 'guest' | 'no_one_available';
  verified: boolean;
  verifyFailures: number;
  pendingAction?: PendingAction;
  /** Latest notes saved about a guest, oldest first. Guests have no other memory. */
  guestNotes?: string[];
  /** Why a handoff found nobody, for `no_one_available` calls. */
  handoffReason?: string;
  /** The caller's last two utterances, oldest first, kept by the session for tool guards. */
  recentCallerTexts?: string[];
  /** Set when the time limit is close; the prompt then asks the agent to wrap up. */
  wrappingUp?: boolean;
}

const GUEST_NOTES_SHOWN = 5;

/**
 * Loads the person and memory for a call. Outbound calls start verified because
 * we dialed the registered number, and guests are always verified (they have no
 * health data); every other call must verify first.
 */
export function createCallContext(
  db: Database,
  input: {
    callId: number;
    personId?: number;
    direction: CallContext['direction'];
    purpose: CallContext['purpose'];
    handoffReason?: string;
  },
): CallContext {
  const person = input.personId === undefined ? undefined : getPerson(db, input.personId);
  const memory = person ? getMemory(db, person.id) : undefined;
  const isGuest = person?.type === 'guest';
  const guestNotes = isGuest
    ? db
        .prepare<[number, number], { text: string }>(
          'SELECT text FROM notes WHERE person_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
        )
        .all(person.id, GUEST_NOTES_SHOWN)
        .map((row) => row.text)
        .reverse()
    : undefined;
  return {
    callId: input.callId,
    person,
    memory,
    direction: input.direction,
    purpose: input.purpose,
    // Guests have no health data, so there is nothing to verify before using their own notes.
    verified: input.direction === 'outbound' || isGuest,
    verifyFailures: 0,
    ...(guestNotes === undefined ? {} : { guestNotes }),
    ...(input.handoffReason === undefined ? {} : { handoffReason: input.handoffReason }),
  };
}
