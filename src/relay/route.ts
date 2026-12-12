import type { FastifyInstance } from 'fastify';
import type { RawData } from 'ws';
import { buildSystemPrompt } from '../agent/prompt.js';
import { buildTools } from '../agent/tools.js';
import { createCallContext, type CallContext } from '../agent/call-context.js';
import type { Config } from '../config.js';
import { createCall, endCall, insertAlert, insertTurn } from '../db/calls.js';
import type { Database } from '../db/database.js';
import { findPersonByPhone, getPerson } from '../db/people.js';
import type { ReplyRouter } from '../llm/router/router.js';
import { parseIncoming } from './protocol.js';
import { isValidTwilioSignature, twilioWebhookUrl } from '../twilio/signature.js';
import { RelaySession, type TurnRecord } from './session.js';

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data as ArrayBuffer).toString('utf8');
}

/**
 * Summarizes an incoming frame for the log: its type, and for prompts the
 * recognized text, so a call without replies shows whether speech arrived.
 * Phone numbers in setup frames are not logged.
 */
export function describeFrame(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { type: 'invalid-json', length: text.length };
  }
  if (typeof parsed !== 'object' || parsed === null) return { type: 'not-an-object' };
  const frame = parsed as Record<string, unknown>;
  const summary: Record<string, unknown> = { type: frame.type };
  if (frame.type === 'prompt') {
    summary.voicePrompt = frame.voicePrompt;
    summary.last = frame.last;
    summary.lang = frame.lang;
  } else if (frame.type === 'interrupt') {
    summary.utteranceUntilInterrupt = frame.utteranceUntilInterrupt;
  } else if (frame.type === 'error') {
    summary.description = frame.description;
  } else if (frame.type === 'setup') {
    summary.direction = frame.direction;
  }
  return summary;
}

export interface RelayRouteDeps {
  config: Config;
  db: Database;
  router: ReplyRouter;
  clock?: () => Date;
}

const DIRECTIONS = ['inbound', 'outbound', 'browser', 'text'] as const;
const PURPOSES = ['checkin', 'inbound', 'guest'] as const;

function pick<T extends string>(allowed: readonly T[], value: string | undefined): T | undefined {
  return allowed.find((item) => item === value);
}

interface SetupFrame {
  callSid: string;
  from?: string | undefined;
  customParameters?: Record<string, string> | undefined;
}

/** Everything one call needs, created when its setup frame arrives. */
interface ActiveCall {
  session: RelaySession;
  ctx: CallContext;
  callKey: string;
  startedAt: Date;
}

/**
 * Registers the ConversationRelay WebSocket endpoint. The upgrade is accepted
 * only when Twilio's signature matches the public `wss://` or `https://` URL.
 * The `setup` frame creates the call row and its conversation session.
 */
export function registerRelayRoute(app: FastifyInstance, deps: RelayRouteDeps): void {
  const { config, db, router } = deps;
  const clock = deps.clock ?? (() => new Date());
  app.get(
    '/relay',
    {
      websocket: true,
      preValidation: (request, reply, done) => {
        const token = config.TWILIO_AUTH_TOKEN;
        const baseUrl = config.PUBLIC_BASE_URL;
        const header = request.headers['x-twilio-signature'];
        const signature = Array.isArray(header) ? header[0] : header;

        const valid =
          token !== undefined &&
          baseUrl !== undefined &&
          isValidTwilioSignature(
            token,
            signature,
            [
              twilioWebhookUrl(baseUrl.replace(/^https?:\/\//, 'wss://'), request.url),
              twilioWebhookUrl(baseUrl.replace(/^https?:\/\//, 'https://'), request.url),
            ],
            {},
          );

        if (!valid) {
          request.log.warn(
            {
              path: request.url,
              configured: token !== undefined && baseUrl !== undefined,
              signaturePresent: signature !== undefined,
            },
            'rejected relay upgrade with invalid Twilio signature',
          );
          void reply.code(403).send({ error: 'invalid signature' });
          return;
        }
        done();
      },
    },
    (socket, request) => {
      const log = (event: string, data?: Record<string, unknown>): void => {
        request.log.info({ event, ...data }, event);
      };
      let call: ActiveCall | undefined;

      const startCall = (setup: SetupFrame): ActiveCall => {
        const params = setup.customParameters ?? {};
        const direction = pick(DIRECTIONS, params.direction) ?? 'inbound';
        const requestedId = /^[1-9]\d*$/.test(params.personId ?? '')
          ? Number(params.personId)
          : undefined;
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
          request.log.warn({ err: error, event: 'relay.duplicate_sid' }, 'call SID already stored');
          callId = createCall(db, { personId: person?.id, direction, twilioSid: null, startedAt });
        }

        const ctx = createCallContext(db, { callId, personId: person?.id, direction, purpose });
        const callKey = String(callId);
        const session = new RelaySession({
          send: (message) => socket.send(JSON.stringify(message)),
          router,
          ctx,
          // Text sessions (the fake relay) never use the paid provider.
          taskClass: direction === 'text' || params.channel === 'text' ? 'dev' : 'conversation',
          callKey,
          buildInstructions: () => buildSystemPrompt(ctx, clock()),
          tools: buildTools(db, ctx, clock),
          log,
          onTurn: (turn) => recordTurn(callId, setup.callSid, turn),
          onCrisis: (kind, utterance) => {
            log('relay.crisis', { callSid: setup.callSid, kind });
            if (!person) return;
            insertAlert(db, {
              personId: person.id,
              callId,
              level: 'urgent',
              reason:
                kind === 'self_harm'
                  ? 'Crisis phrase (self-harm)'
                  : 'Crisis phrase (medical emergency)',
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
        return { session, ctx, callKey, startedAt };
      };

      const recordTurn = (callId: number, callSid: string, turn: TurnRecord): void => {
        try {
          insertTurn(db, { callId, ...turn, createdAt: clock() });
        } catch (error) {
          request.log.error({ err: error }, 'failed to store turn');
        }
        if (turn.role === 'assistant') {
          request.log.info(
            {
              event: 'relay.turn',
              callSid,
              ttftMs: turn.ttftMs ?? null,
              totalMs: turn.totalMs ?? null,
              provider: turn.provider ?? null,
              interrupted: turn.interrupted,
              failed: turn.failed ?? false,
            },
            'relay turn',
          );
        }
      };

      request.log.info({ event: 'relay.open' }, 'relay socket open');

      socket.on('message', (data: RawData, isBinary: boolean) => {
        if (isBinary) {
          request.log.warn({ event: 'relay.binary_frame' }, 'ignored binary relay frame');
          return;
        }
        const text = rawDataToString(data);
        request.log.info(
          { event: 'relay.frame', callSid: call?.session.callSid ?? 'unknown', ...describeFrame(text) },
          'relay frame',
        );
        const message = parseIncoming(text);
        if (call === undefined) {
          if (message?.type !== 'setup') {
            request.log.warn({ event: 'relay.frame_before_setup' }, 'ignored frame before setup');
            return;
          }
          call = startCall(message);
        } else if (message?.type === 'setup') {
          return;
        }
        void call.session.handle(text).catch((error: unknown) => {
          request.log.error({ err: error }, 'relay message handling failed');
        });
      });

      socket.on('close', (code: number, reason: Buffer) => {
        request.log.info(
          {
            event: 'relay.close',
            callSid: call?.session.callSid ?? 'unknown',
            code,
            reason: reason.toString('utf8').slice(0, 200),
            turns: call?.session.turns.length ?? 0,
          },
          'relay socket closed',
        );
        if (call === undefined) return;
        call.session.close();
        const endedAt = clock();
        try {
          endCall(db, call.ctx.callId, {
            endedAt,
            status: 'completed',
            durationS: Math.max(0, Math.round((endedAt.getTime() - call.startedAt.getTime()) / 1000)),
          });
        } catch (error) {
          request.log.error({ err: error }, 'failed to end call');
        }
        router.forgetCall(call.callKey);
      });
    },
  );
}
