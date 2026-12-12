import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import twilio from 'twilio';
import type { Config } from '../config.js';

const TOKEN_TTL_SECONDS = 600;
const HOUR_MS = 60 * 60 * 1000;
const COORDINATOR_IDENTITY = 'coordinator';

/** Checks the bearer header against the admin token in constant time. */
function isAuthorized(header: string | undefined, adminToken: string | undefined): boolean {
  if (!adminToken || !header?.startsWith('Bearer ')) {
    return false;
  }
  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(adminToken);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

interface VoiceCredentials {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  twimlAppSid: string;
}

function voiceCredentials(config: Config): VoiceCredentials | undefined {
  const accountSid = config.TWILIO_ACCOUNT_SID;
  const apiKeySid = config.TWILIO_API_KEY_SID;
  const apiKeySecret = config.TWILIO_API_KEY_SECRET;
  const twimlAppSid = config.TWILIO_TWIML_APP_SID;
  if (!accountSid || !apiKeySid || !apiKeySecret || !twimlAppSid) {
    return undefined;
  }
  return { accountSid, apiKeySid, apiKeySecret, twimlAppSid };
}

function issueToken(
  credentials: VoiceCredentials,
  identity: string,
  incomingAllow: boolean,
): string {
  const accessToken = new twilio.jwt.AccessToken(
    credentials.accountSid,
    credentials.apiKeySid,
    credentials.apiKeySecret,
    { identity, ttl: TOKEN_TTL_SECONDS },
  );
  accessToken.addGrant(
    new twilio.jwt.AccessToken.VoiceGrant({
      outgoingApplicationSid: credentials.twimlAppSid,
      incomingAllow,
    }),
  );
  return accessToken.toJwt();
}

/**
 * Registers `POST /api/voice-token` (admin only). The default token is for the
 * browser test call page; `{ role: 'coordinator' }` returns the coordinator
 * softphone identity, the only token that can receive calls.
 */
export function registerVoiceTokenRoute(app: FastifyInstance, config: Config): void {
  app.post('/api/voice-token', async (request, reply) => {
    if (!isAuthorized(request.headers.authorization, config.ADMIN_TOKEN)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }

    const credentials = voiceCredentials(config);
    if (!credentials) {
      return reply.code(503).send({ error: 'voice calling is not configured' });
    }

    const body = (request.body ?? {}) as { role?: unknown };
    if (body.role === 'coordinator') {
      return {
        token: issueToken(credentials, COORDINATOR_IDENTITY, true),
        identity: COORDINATOR_IDENTITY,
        incomingAllow: true,
      };
    }

    const identity = `spike-${randomBytes(4).toString('hex')}`;
    return { token: issueToken(credentials, identity, false), identity };
  });
}

/**
 * Registers the public `POST /api/guest-voice-token` for the "try it" page.
 * Identities are random `guest-` values and the token can place calls but never
 * receive them. Requests are limited per client IP per hour, in memory.
 */
export function registerGuestVoiceTokenRoute(app: FastifyInstance, config: Config): void {
  const issuedByIp = new Map<string, number[]>();

  app.post('/api/guest-voice-token', (request, reply) => {
    const credentials = voiceCredentials(config);
    if (!credentials) {
      return reply.code(503).send({ error: 'voice calling is not configured' });
    }

    const now = Date.now();
    const recent = (issuedByIp.get(request.ip) ?? []).filter((at) => now - at < HOUR_MS);
    if (recent.length >= config.GUEST_BROWSER_TOKENS_PER_IP_HOUR) {
      issuedByIp.set(request.ip, recent);
      const oldest = recent[0] ?? now;
      const retryAfterS = Math.max(1, Math.ceil((oldest + HOUR_MS - now) / 1000));
      return reply
        .code(429)
        .header('Retry-After', String(retryAfterS))
        .send({ error: 'too many requests' });
    }
    recent.push(now);
    issuedByIp.set(request.ip, recent);

    const identity = `guest-${randomBytes(8).toString('hex')}`;
    return { token: issueToken(credentials, identity, false), identity };
  });
}
