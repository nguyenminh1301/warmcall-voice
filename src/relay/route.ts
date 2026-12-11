import type { FastifyInstance } from 'fastify';
import type { RawData } from 'ws';
import type { Config } from '../config.js';
import { SPIKE_SYSTEM_PROMPT } from '../llm/spike-prompt.js';
import { isValidTwilioSignature, twilioWebhookUrl } from '../twilio/signature.js';
import { RelaySession, type ReplyStreamer } from './session.js';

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

/**
 * Registers the ConversationRelay WebSocket endpoint. The upgrade is accepted
 * only when Twilio's signature matches the public `wss://` or `https://` URL.
 */
export function registerRelayRoute(
  app: FastifyInstance,
  config: Config,
  streamer: ReplyStreamer,
): void {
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
      const session = new RelaySession({
        send: (message) => socket.send(JSON.stringify(message)),
        streamer,
        systemPrompt: SPIKE_SYSTEM_PROMPT,
        log: (event, data) => request.log.info({ event, ...data }, event),
      });

      const logTurn = (index: number): void => {
        const turn = session.turns[index];
        if (!turn) return;
        request.log.info(
          {
            event: 'relay.turn',
            callSid: session.callSid ?? 'unknown',
            ttftMs: turn.firstTokenAt === undefined ? null : turn.firstTokenAt - turn.promptAt,
            totalMs: turn.lastTokenAt === undefined ? null : turn.lastTokenAt - turn.promptAt,
            interrupted: turn.interrupted,
            failed: turn.failed,
          },
          'relay turn',
        );
      };

      request.log.info({ event: 'relay.open' }, 'relay socket open');

      socket.on('message', (data: RawData, isBinary: boolean) => {
        if (isBinary) {
          request.log.warn({ event: 'relay.binary_frame' }, 'ignored binary relay frame');
          return;
        }
        const text = rawDataToString(data);
        request.log.info(
          { event: 'relay.frame', callSid: session.callSid ?? 'unknown', ...describeFrame(text) },
          'relay frame',
        );
        // A prompt registers its turn synchronously, so the index is known before the stream ends.
        const turnIndex = session.turns.length;
        const handled = session.handle(text);
        const startsTurn = session.turns.length > turnIndex;
        void handled.then(
          () => {
            if (startsTurn) logTurn(turnIndex);
          },
          (error: unknown) => {
            request.log.error({ err: error }, 'relay message handling failed');
          },
        );
      });

      socket.on('close', (code: number, reason: Buffer) => {
        request.log.info(
          {
            event: 'relay.close',
            callSid: session.callSid ?? 'unknown',
            code,
            reason: reason.toString('utf8').slice(0, 200),
            turns: session.turns.length,
          },
          'relay socket closed',
        );
        session.close();
      });
    },
  );
}
