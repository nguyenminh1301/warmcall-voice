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

      socket.on('message', (data: RawData, isBinary: boolean) => {
        if (isBinary) return;
        // A prompt registers its turn synchronously, so the index is known before the stream ends.
        const turnIndex = session.turns.length;
        const handled = session.handle(rawDataToString(data));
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

      socket.on('close', () => {
        session.close();
      });
    },
  );
}
