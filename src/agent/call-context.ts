import type { Database } from '../db/database.js';
import { getMemory, getPerson, type Memory, type Person } from '../db/people.js';

export type PendingAction =
  | { type: 'end'; reason: string }
  | { type: 'handoff'; reason: string; summary: string };

/** Mutable per-call state shared by the system prompt, the tools and the relay session. */
export interface CallContext {
  callId: number;
  person?: Person;
  memory?: Memory;
  direction: 'inbound' | 'outbound' | 'browser' | 'text';
  purpose: 'checkin' | 'inbound' | 'guest';
  verified: boolean;
  verifyFailures: number;
  pendingAction?: PendingAction;
}

/**
 * Loads the person and memory for a call. Outbound calls start verified because
 * we dialed the registered number; every other direction must verify first.
 */
export function createCallContext(
  db: Database,
  input: {
    callId: number;
    personId?: number;
    direction: CallContext['direction'];
    purpose: CallContext['purpose'];
  },
): CallContext {
  const person = input.personId === undefined ? undefined : getPerson(db, input.personId);
  const memory = person ? getMemory(db, person.id) : undefined;
  return {
    callId: input.callId,
    person,
    memory,
    direction: input.direction,
    purpose: input.purpose,
    verified: input.direction === 'outbound',
    verifyFailures: 0,
  };
}
