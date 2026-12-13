import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AdminAuth } from './admin-auth.js';

/** Routes a signed-out visitor may use: exact method and path. */
const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/admin/session',
  'POST /api/admin/session',
  'DELETE /api/admin/session',
  'GET /api/public-config',
  'POST /api/guest-voice-token',
  'POST /api/callback-request',
]);

/** Reads a guest's own call: allowed only when the query carries a non-empty `viewKey`. */
const VIEW_KEY_READS = [/^\/api\/calls$/, /^\/api\/calls\/\d+$/, /^\/api\/events$/];

function hasViewKey(request: FastifyRequest): boolean {
  const query = (request.query ?? {}) as Record<string, unknown>;
  return typeof query.viewKey === 'string' && query.viewKey !== '';
}

/**
 * Deny by default for the care app API: every `/api/*` request needs the admin key
 * unless it is on the short public list. Individual routes still check admin as well.
 */
export function registerAdminGate(app: FastifyInstance, auth: AdminAuth): void {
  app.addHook('onRequest', (request, reply, done) => {
    const path = request.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) {
      done();
      return;
    }
    void reply.header('Cache-Control', 'no-store');
    const allowed =
      PUBLIC_ROUTES.has(`${request.method} ${path}`) ||
      (request.method === 'GET' && VIEW_KEY_READS.some((re) => re.test(path)) && hasViewKey(request)) ||
      auth.isAdmin(request);
    if (!allowed) {
      void reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    done();
  });
}
