import type { FastifyInstance } from 'fastify';
import type { AdminAuth } from '../api/admin-auth.js';
import type { AdminSessionResponse } from '../shared/api-types.js';

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 10;
const MAX_TRACKED_CLIENTS = 1000;

/**
 * `/api/admin/session`: sign in with the admin token (sets the signed session
 * cookie), check, and sign out. Failed sign-ins are limited per client IP.
 */
export function registerAdminSessionRoutes(app: FastifyInstance, auth: AdminAuth): void {
  const failures = new Map<string, number[]>();

  app.post('/api/admin/session', (request, reply) => {
    const now = Date.now();
    if (failures.size > MAX_TRACKED_CLIENTS) {
      for (const [key, times] of failures) {
        if (now - Math.max(...times) >= WINDOW_MS) failures.delete(key);
      }
    }
    const recent = (failures.get(request.ip) ?? []).filter((at) => now - at < WINDOW_MS);
    if (recent.length >= MAX_FAILURES) {
      failures.set(request.ip, recent);
      return reply.code(429).send({ error: 'too many attempts' });
    }
    const body = (request.body ?? {}) as { token?: unknown };
    if (typeof body.token !== 'string' || !auth.checkToken(body.token)) {
      recent.push(now);
      failures.set(request.ip, recent);
      return reply.code(401).send({ error: 'unauthorized' });
    }
    failures.delete(request.ip);
    void reply.header('Set-Cookie', auth.createSession());
    const response: AdminSessionResponse = { admin: true };
    return response;
  });

  app.get('/api/admin/session', (request): AdminSessionResponse => ({ admin: auth.isAdmin(request) }));

  app.delete('/api/admin/session', (request, reply) => {
    auth.destroySession(request);
    void reply.header('Set-Cookie', auth.clearCookie());
    const response: AdminSessionResponse = { admin: false };
    return response;
  });
}
