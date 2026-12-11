import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { findVoice, type VoiceChoice } from '../relay/voices.js';
import { verifyTwilioWebhook } from '../twilio/signature.js';

const WELCOME_GREETING = 'Hi, this is Wren from Sunrise Care. How are you doing today?';

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Keeps only the last two digits of a phone number for logging. */
function maskPhone(value: unknown): string {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 2 ? `***${digits.slice(-2)}` : '***';
}

function buildInboundTwiml(
  config: Config,
  host: string,
  voiceChoice: VoiceChoice | undefined,
): string {
  const ttsProvider = voiceChoice?.ttsProvider ?? config.RELAY_TTS_PROVIDER;
  const voice = voiceChoice ? voiceChoice.voice : config.RELAY_VOICE;
  const attributes: [string, string][] = [
    ['url', `wss://${host}/relay`],
    ['welcomeGreeting', WELCOME_GREETING],
    ['ttsProvider', ttsProvider],
  ];
  if (voice) {
    attributes.push(['voice', voice]);
  }
  attributes.push(
    ['transcriptionProvider', config.RELAY_TRANSCRIPTION_PROVIDER],
    ['language', config.RELAY_LANGUAGE],
    ['interruptible', 'any'],
  );
  const rendered = attributes
    .map(([name, value]) => `${name}="${escapeXmlAttribute(value)}"`)
    .join(' ');

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Response><Connect><ConversationRelay ${rendered}>` +
    '<Parameter name="direction" value="inbound"/>' +
    '</ConversationRelay></Connect></Response>'
  );
}

export function registerTwimlRoutes(app: FastifyInstance, config: Config): void {
  app.post(
    '/twiml/inbound',
    { preHandler: verifyTwilioWebhook(config) },
    async (request, reply) => {
      // The signature check guarantees PUBLIC_BASE_URL is set.
      const host = new URL(config.PUBLIC_BASE_URL ?? '').host;
      const body = (request.body ?? {}) as Record<string, unknown>;
      // Only ids from the voice allowlist are honoured; anything else is ignored.
      const voiceChoice = findVoice(body.voice);
      request.log.info(
        {
          from: maskPhone(body.From),
          callSid: body.CallSid,
          voiceId: voiceChoice?.id,
        },
        'inbound call',
      );
      return reply.type('text/xml').send(buildInboundTwiml(config, host, voiceChoice));
    },
  );
}
