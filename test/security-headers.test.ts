import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('security headers', () => {
  for (const url of ['/health', '/', '/app/residents']) {
    it(`are sent on GET ${url}`, async () => {
      const app = buildApp();
      const response = await app.inject({ method: 'GET', url });
      const csp = String(response.headers['content-security-policy']);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
      expect(csp).toContain('connect-src');
      expect(csp).toContain('wss://*.twilio.com');
      expect(csp).toContain('https://eventgw.twilio.com');
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("form-action 'self'");
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['permissions-policy']).toBe('microphone=(self), camera=(), geolocation=()');
      await app.close();
    });
  }
});
