import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import type { Config } from '../config.js';

const TOKEN_TTL_SECONDS = 600;

/** Checks the bearer header against the admin token in constant time. */
function isAuthorized(header: string | undefined, adminToken: string | undefined): boolean {
  if (!adminToken || !header?.startsWith('Bearer ')) {
    return false;
  }
  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(adminToken);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Registers `POST /api/voice-token`, which issues a short-lived Twilio Voice
 * access token so the browser call page can place a call through the TwiML app.
 */
export function registerVoiceTokenRoute(app: FastifyInstance, config: Config): void {
  app.post('/api/voice-token', async (request, reply) => {
    if (!isAuthorized(request.headers.authorization, config.ADMIN_TOKEN)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }

    const accountSid = config.TWILIO_ACCOUNT_SID;
    const apiKeySid = config.TWILIO_API_KEY_SID;
    const apiKeySecret = config.TWILIO_API_KEY_SECRET;
    const twimlAppSid = config.TWILIO_TWIML_APP_SID;
    if (!accountSid || !apiKeySid || !apiKeySecret || !twimlAppSid) {
      return reply.code(503).send({ error: 'voice calling is not configured' });
    }

    const identity = `spike-${randomBytes(4).toString('hex')}`;
    const accessToken = new twilio.jwt.AccessToken(accountSid, apiKeySid, apiKeySecret, {
      identity,
      ttl: TOKEN_TTL_SECONDS,
    });
    accessToken.addGrant(
      new twilio.jwt.AccessToken.VoiceGrant({
        outgoingApplicationSid: twimlAppSid,
        incomingAllow: false,
      }),
    );
    return { token: accessToken.toJwt(), identity };
  });
}
