import type { preHandlerHookHandler } from 'fastify';
import twilio from 'twilio';
import type { Config } from '../config.js';

/** True when the signature matches the request parameters for any candidate URL. */
export function isValidTwilioSignature(
  authToken: string,
  signature: string | undefined,
  urls: string[],
  params: Record<string, string>,
): boolean {
  if (!signature) {
    return false;
  }
  return urls.some((url) => twilio.validateRequest(authToken, signature, url, params));
}

/**
 * Builds the URL Twilio signed: the public base URL plus the request path and
 * query. The proxy-facing host and protocol of the request are not used because
 * tunnels and hosting platforms terminate TLS before the app sees the request.
 */
export function twilioWebhookUrl(publicBaseUrl: string, requestUrl: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}${requestUrl}`;
}

function toStringParams(body: unknown): Record<string, string> {
  const params: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === 'string') {
        params[key] = value;
      }
    }
  }
  return params;
}

/** Rejects requests whose X-Twilio-Signature does not match the public URL. */
export function verifyTwilioWebhook(config: Config): preHandlerHookHandler {
  return (request, reply, done) => {
    const authToken = config.TWILIO_AUTH_TOKEN;
    const baseUrl = config.PUBLIC_BASE_URL;
    const header = request.headers['x-twilio-signature'];
    const signature = Array.isArray(header) ? header[0] : header;

    const valid =
      authToken !== undefined &&
      baseUrl !== undefined &&
      isValidTwilioSignature(
        authToken,
        signature,
        [twilioWebhookUrl(baseUrl, request.url)],
        toStringParams(request.body),
      );

    if (!valid) {
      request.log.warn(
        {
          path: request.url,
          configured: authToken !== undefined && baseUrl !== undefined,
          signaturePresent: signature !== undefined,
        },
        'rejected webhook with invalid Twilio signature',
      );
      void reply.code(403).send({ error: 'invalid signature' });
      return;
    }
    done();
  };
}
