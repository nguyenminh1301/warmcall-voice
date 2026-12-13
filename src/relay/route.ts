import type { FastifyInstance } from 'fastify';
import type { RawData } from 'ws';
import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import type { ReplyRouter } from '../llm/router/router.js';
import { parseIncoming } from './protocol.js';
import { isValidTwilioSignature, twilioWebhookUrl } from '../twilio/signature.js';
import { startCallRuntime, type CallRuntime, type SetupFrame } from './call-runtime.js';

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
  /** Overrides the wait before `end` after a closing line; tests use it to skip the wait. */
  endDelayMs?: (spokenText: string) => number;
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
      let call: CallRuntime | undefined;

      const startCall = (setup: SetupFrame): CallRuntime =>
        startCallRuntime(
          {
            db,
            router,
            clock,
            send: (message) => {
              // A reply that was still streaming when the caller hung up has nowhere to go.
              if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
            },
            log,
            logError: (error, message) => request.log.error({ err: error }, message),
            limits: {
              wrapUpS: config.CALL_WRAP_UP_S,
              maxS: config.CALL_MAX_S,
              guestWrapUpS: config.GUEST_CALL_WRAP_UP_S,
              guestMaxS: config.GUEST_CALL_MAX_S,
            },
            guestCallbackDailyCap: config.GUEST_CALLBACK_DAILY_CAP,
            silencePromptS: config.SILENCE_PROMPT_S,
            silenceFirstPromptS: config.SILENCE_FIRST_PROMPT_S,
            ...(deps.endDelayMs === undefined ? {} : { endDelayMs: deps.endDelayMs }),
          },
          setup,
        );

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
        call.finish();
      });
    },
  );
}
