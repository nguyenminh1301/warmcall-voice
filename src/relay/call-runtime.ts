import { createCallContext, type CallContext } from '../agent/call-context.js';
import { buildSystemPrompt } from '../agent/prompt.js';
import { buildTools } from '../agent/tools.js';
import { createGuest, findOrCreateGuestByPhone } from '../db/guests.js';
import {
  createCall,
  endCall,
  findCallByTwilioSid,
  insertAlert,
  insertTurn,
  isCallVerified,
} from '../db/calls.js';
import type { Database } from '../db/database.js';
import { findPersonByPhone, getPerson } from '../db/people.js';
import type { ReplyRouter } from '../llm/router/router.js';
import type { TurnItem } from '../shared/api-types.js';
import { publishCallEnded, publishCallStarted, publishTurn } from '../events/publish.js';
import { enqueuePostCall, POSTCALL_DELAY_MS, rearmPostCall } from '../postcall/jobs.js';
import type { OutgoingMessage } from './protocol.js';
import { RelaySession, type SetTimer, type TurnRecord } from './session.js';

export interface SetupFrame {
  callSid: string;
  from?: string | undefined;
  customParameters?: Record<string, string> | undefined;
}

/** Call length limits in seconds; 0 turns a limit off. */
export interface CallLimits {
  wrapUpS: number;
  maxS: number;
  guestWrapUpS: number;
  guestMaxS: number;
}

export const DEFAULT_CALL_LIMITS: CallLimits = {
  wrapUpS: 300,
  maxS: 420,
  guestWrapUpS: 180,
  guestMaxS: 240,
};

export interface CallRuntimeDeps {
  db: Database;
  router: ReplyRouter;
  clock: () => Date;
  send: (message: OutgoingMessage) => void;
  log: (event: string, data?: Record<string, unknown>) => void;
  logError: (error: unknown, message: string) => void;
  /** Wrap-up and hard time limits; defaults to the configuration defaults. */
  limits?: CallLimits;
  /** Most guest callbacks per UTC day, across all guests. */
  guestCallbackDailyCap?: number;
  /** Delay before `end` after the closing line; defaults to a length-based estimate. */
  endDelayMs?: (spokenText: string) => number;
  /** Timer for the delayed `end`, the call limits and the silence checks; replaced in tests. */
  setTimer?: SetTimer;
  /** Seconds of silence before the agent asks if the caller is still there; 0 or unset is off. */
  silencePromptS?: number;
  /** Seconds to wait for the caller's first reply after the greeting; defaults to `silencePromptS`. */
  silenceFirstPromptS?: number;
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
const PURPOSES = ['checkin', 'inbound', 'guest', 'no_one_available'] as const;
const MAX_GREETING_LENGTH = 500;
const E164 = /^\+[1-9]\d{7,14}$/;
const VIEW_KEY = /^[0-9a-f]{32}$/;
const defaultSetTimer: SetTimer = (run, ms) => {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
};

function toTurnItem(turn: TurnRecord, at: Date): TurnItem {
  return {
    idx: turn.idx,
    role: turn.role === 'user' ? 'caller' : 'agent',
    text: turn.text,
    spokenText: turn.spokenText ?? null,
    interrupted: turn.interrupted,
    provider: turn.provider ?? null,
    model: turn.model ?? null,
    ttftMs: turn.ttftMs ?? null,
    totalMs: turn.totalMs ?? null,
    hedged: turn.hedged,
    fallback: turn.fallback,
    at: at.toISOString(),
  };
}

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
  let requestedId: number | undefined = /^[1-9]\d*$/.test(params.personId ?? '')
    ? Number(params.personId)
    : undefined;
  // One Twilio call is one row: a reconnect (for example back to the agent after an
  // unanswered handoff) continues the row that call already has.
  const existing = findCallByTwilioSid(db, setup.callSid);
  const startedAt = existing ? new Date(existing.startedAt) : clock();
  if (existing?.personId != null && requestedId === undefined) {
    requestedId = existing.personId;
  }
  let person =
    (requestedId === undefined ? undefined : getPerson(db, requestedId)) ??
    (requestedId === undefined && setup.from !== undefined
      ? findPersonByPhone(db, setup.from)
      : undefined);
  if (person === undefined && requestedId === undefined && direction !== 'outbound') {
    // An unknown caller becomes a guest record so the agent can remember them.
    if (setup.from !== undefined && E164.test(setup.from)) {
      person = findOrCreateGuestByPhone(db, setup.from, startedAt);
    } else if (direction === 'browser') {
      person = createGuest(db, { now: startedAt });
    }
  }
  const requestedPurpose = pick(PURPOSES, params.purpose);
  const purpose =
    requestedPurpose === 'no_one_available'
      ? requestedPurpose
      : person?.type === 'guest'
        ? 'guest'
        : (requestedPurpose ??
          (direction === 'outbound' ? 'checkin' : person ? 'inbound' : 'guest'));
  const scheduledCallId = /^[1-9]\d*$/.test(params.scheduledCallId ?? '')
    ? Number(params.scheduledCallId)
    : undefined;
  const scheduledExists =
    scheduledCallId !== undefined &&
    db.prepare('SELECT 1 FROM scheduled_calls WHERE id = ?').get(scheduledCallId) !== undefined;
  const linkedScheduledId = scheduledExists ? scheduledCallId : undefined;

  // Text sessions (fake relay, scenarios) stay on free models during and after the call.
  const viewKey = VIEW_KEY.test(params.viewKey ?? '') ? (params.viewKey as string) : null;
  const channel = direction === 'text' || params.channel === 'text' ? 'text' : 'voice';
  let callId: number;
  let turnOffset = 0;
  if (existing) {
    callId = existing.id;
    const last = db
      .prepare<[number], { next: number | null }>(
        'SELECT MAX(idx) + 1 AS next FROM turns WHERE call_id = ?',
      )
      .get(callId);
    turnOffset = last?.next ?? 0;
    db.prepare(
      "UPDATE calls SET status = 'in_progress', ended_at = NULL, duration_s = NULL WHERE id = ?",
    ).run(callId);
    rearmPostCall(db, callId, clock(), channel === 'text' ? 0 : POSTCALL_DELAY_MS);
  } else {
    try {
      callId = createCall(db, {
        personId: person?.id,
        direction,
        twilioSid: setup.callSid,
        scheduledCallId: linkedScheduledId,
        channel,
        viewKey,
        startedAt,
      });
    } catch (error) {
      // A reconnect or a repeated setup can reuse a call SID; keep the call without it.
      log('relay.duplicate_sid', {
        message: error instanceof Error ? error.message : String(error),
      });
      try {
        callId = createCall(db, {
          personId: person?.id,
          direction,
          twilioSid: null,
          channel,
          viewKey,
          startedAt,
        });
      } catch {
        // The view key is unique; a repeated setup frame keeps its call without it.
        callId = createCall(db, {
          personId: person?.id,
          direction,
          twilioSid: null,
          channel,
          startedAt,
        });
      }
    }
  }

  const recordTurn = (original: TurnRecord): void => {
    let turn = original;
    const at = clock();
    // A reconnected call continues the numbering of the turns it already has.
    turn = { ...turn, idx: turn.idx + turnOffset };
    try {
      insertTurn(db, { callId, ...turn, createdAt: at });
    } catch (error) {
      logError(error, 'failed to store turn');
    }
    publishTurn(db, callId, toTurnItem(turn, at));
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

  const ctx = createCallContext(db, {
    callId,
    personId: person?.id,
    direction,
    purpose,
    ...(params.handoffReason === undefined ? {} : { handoffReason: params.handoffReason }),
  });
  // "Talk as the demo resident" from the Try-it page: the browser caller is the resident.
  if (params.demo === '1' && direction === 'browser' && person?.type === 'resident') {
    ctx.verified = true;
  }
  if (existing && isCallVerified(db, callId)) {
    // The caller passed the identity check earlier in this same call.
    ctx.verified = true;
  }
  publishCallStarted(db, callId);
  const setTimer = deps.setTimer ?? defaultSetTimer;
  const limits = deps.limits ?? DEFAULT_CALL_LIMITS;
  const isGuest = person?.type === 'guest';
  const wrapUpS = isGuest ? limits.guestWrapUpS : limits.wrapUpS;
  const maxS = isGuest ? limits.guestMaxS : limits.maxS;
  // Text sessions never reconnect, so their post-call job runs at once.
  const postCallDelayMs = channel === 'text' ? 0 : POSTCALL_DELAY_MS;
  const callKey = String(callId);
  const session = new RelaySession({
    send,
    router,
    ctx,
    // Text sessions (the fake relay, scenarios) never use the paid provider.
    taskClass: channel === 'text' ? 'dev' : 'conversation',
    callKey,
    buildInstructions: () => buildSystemPrompt(ctx, clock()),
    tools: buildTools(db, ctx, clock, {
      guestCallbackDailyCap: deps.guestCallbackDailyCap ?? 10,
    }),
    ...(deps.endDelayMs === undefined ? {} : { endDelayMs: deps.endDelayMs }),
    setTimer,
    // Text sessions have no spoken silence to wait for.
    silencePromptS: channel === 'text' ? 0 : (deps.silencePromptS ?? 0),
    ...(deps.silenceFirstPromptS === undefined ? {} : { silenceFirstPromptS: deps.silenceFirstPromptS }),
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

  // ConversationRelay speaks the welcome greeting itself; the TwiML repeats it as a parameter.
  session.recordGreeting((params.greeting ?? '').slice(0, MAX_GREETING_LENGTH));

  let finished = false;
  const cancelTimers: (() => void)[] = [];
  if (wrapUpS > 0) {
    cancelTimers.push(
      setTimer(() => {
        ctx.wrappingUp = true;
      }, wrapUpS * 1000),
    );
  }
  if (maxS > 0) {
    cancelTimers.push(
      setTimer(() => {
        log('relay.time_limit', { callSid: setup.callSid });
        session.timeUp();
      }, maxS * 1000),
    );
  }

  return {
    session,
    ctx,
    callKey,
    startedAt,
    finish: () => {
      // The socket close and a failure path can both finish the call; it ends once.
      if (finished) return;
      finished = true;
      for (const cancel of cancelTimers) cancel();
      cancelTimers.length = 0;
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
      publishCallEnded(db, callId, 'completed');
      try {
        enqueuePostCall(db, callId, endedAt, postCallDelayMs);
      } catch (error) {
        logError(error, 'failed to queue post-call job');
      }
      router.forgetCall(callKey);
    },
  };
}
