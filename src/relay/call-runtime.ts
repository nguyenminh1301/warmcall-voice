import { createCallContext, type CallContext } from '../agent/call-context.js';
import { buildSystemPrompt } from '../agent/prompt.js';
import { buildTools } from '../agent/tools.js';
import { createCall, endCall, insertAlert, insertTurn } from '../db/calls.js';
import type { Database } from '../db/database.js';
import { findPersonByPhone, getPerson } from '../db/people.js';
import type { ReplyRouter } from '../llm/router/router.js';
import type { OutgoingMessage } from './protocol.js';
import { RelaySession, type TurnRecord } from './session.js';

export interface SetupFrame {
  callSid: string;
  from?: string | undefined;
  customParameters?: Record<string, string> | undefined;
}

export interface CallRuntimeDeps {
  db: Database;
  router: ReplyRouter;
  clock: () => Date;
  send: (message: OutgoingMessage) => void;
  log: (event: string, data?: Record<string, unknown>) => void;
  logError: (error: unknown, message: string) => void;
}

/** Everything one call needs, created when its setup frame arrives. */
export interface CallRuntime {
  session: RelaySession;
  ctx: CallContext;
  callKey: string;
  startedAt: Date;
  /** Closes the session, ends the call row and releases the router's per-call state. */
  finish(): void;
}

const DIRECTIONS = ['inbound', 'outbound', 'browser', 'text'] as const;
const PURPOSES = ['checkin', 'inbound', 'guest'] as const;

function pick<T extends string>(allowed: readonly T[], value: string | undefined): T | undefined {
  return allowed.find((item) => item === value);
}

/**
 * Creates the call row, context and conversation session for a setup frame.
 * Used by the relay socket route and by the scenario runner.
 */
export function startCallRuntime(deps: CallRuntimeDeps, setup: SetupFrame): CallRuntime {
  const { db, router, clock, send, log, logError } = deps;
  const params = setup.customParameters ?? {};
  const direction = pick(DIRECTIONS, params.direction) ?? 'inbound';
  const requestedId = /^[1-9]\d*$/.test(params.personId ?? '') ? Number(params.personId) : undefined;
  const person =
    (requestedId === undefined ? undefined : getPerson(db, requestedId)) ??
    (requestedId === undefined && setup.from !== undefined
      ? findPersonByPhone(db, setup.from)
      : undefined);
  const purpose =
    pick(PURPOSES, params.purpose) ??
    (direction === 'outbound' ? 'checkin' : person ? 'inbound' : 'guest');

  const startedAt = clock();
  let callId: number;
  try {
    callId = createCall(db, {
      personId: person?.id,
      direction,
      twilioSid: setup.callSid,
      startedAt,
    });
  } catch (error) {
    // A reconnect or a repeated setup can reuse a call SID; keep the call without it.
    log('relay.duplicate_sid', { message: error instanceof Error ? error.message : String(error) });
    callId = createCall(db, { personId: person?.id, direction, twilioSid: null, startedAt });
  }

  const recordTurn = (turn: TurnRecord): void => {
    try {
      insertTurn(db, { callId, ...turn, createdAt: clock() });
    } catch (error) {
      logError(error, 'failed to store turn');
    }
    if (turn.role === 'assistant') {
      log('relay.turn', {
        callSid: setup.callSid,
        ttftMs: turn.ttftMs ?? null,
        totalMs: turn.totalMs ?? null,
        provider: turn.provider ?? null,
        interrupted: turn.interrupted,
        failed: turn.failed ?? false,
      });
    }
  };

  const ctx = createCallContext(db, { callId, personId: person?.id, direction, purpose });
  const callKey = String(callId);
  const session = new RelaySession({
    send,
    router,
    ctx,
    // Text sessions (the fake relay, scenarios) never use the paid provider.
    taskClass: direction === 'text' || params.channel === 'text' ? 'dev' : 'conversation',
    callKey,
    buildInstructions: () => buildSystemPrompt(ctx, clock()),
    tools: buildTools(db, ctx, clock),
    log,
    onTurn: recordTurn,
    onCrisis: (kind, utterance) => {
      log('relay.crisis', { callSid: setup.callSid, kind });
      if (!person) return;
      insertAlert(db, {
        personId: person.id,
        callId,
        level: 'urgent',
        reason:
          kind === 'self_harm' ? 'Crisis phrase (self-harm)' : 'Crisis phrase (medical emergency)',
        quote: utterance,
        createdAt: clock(),
      });
    },
    onAgentFailure: () => {
      if (!person) return;
      insertAlert(db, {
        personId: person.id,
        callId,
        level: 'attention',
        reason: 'Agent could not reply; call closed with a promise to call back',
        quote: '',
        createdAt: clock(),
      });
    },
  });

  return {
    session,
    ctx,
    callKey,
    startedAt,
    finish: () => {
      session.close();
      const endedAt = clock();
      try {
        endCall(db, callId, {
          endedAt,
          status: 'completed',
          durationS: Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000)),
        });
      } catch (error) {
        logError(error, 'failed to end call');
      }
      router.forgetCall(callKey);
    },
  };
}
