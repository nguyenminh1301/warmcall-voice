import type { FastifyInstance } from 'fastify';
import type { AdminAuth } from '../api/admin-auth.js';
import { payloadFor, type EventBus } from '../events/bus.js';

const HEARTBEAT_MS = 20_000;

export interface EventsRouteDeps {
  bus: EventBus;
  auth: AdminAuth;
  heartbeatMs?: number;
}

/**
 * `GET /api/events`: server-sent events. Admins and the holder of a guest call's
 * `viewKey` see that guest's text; everyone else gets guest events as metadata only.
 */
export function registerEventsRoute(app: FastifyInstance, deps: EventsRouteDeps): void {
  const { bus, auth } = deps;
  const heartbeatMs = deps.heartbeatMs ?? HEARTBEAT_MS;
  const closers = new Set<() => void>();

  app.get('/api/events', (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const audience = {
      admin: auth.isAdmin(request),
      viewKey: typeof query.viewKey === 'string' && query.viewKey !== '' ? query.viewKey : null,
    };
    const raw = reply.raw;
    reply.hijack();
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    raw.write('retry: 3000\n\n');
    raw.flushHeaders();

    const unsubscribe = bus.subscribe((message) => {
      const data = payloadFor(message, audience);
      if (data === null) return;
      raw.write(`event: ${message.event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    const heartbeat = setInterval(() => raw.write(': heartbeat\n\n'), heartbeatMs);
    heartbeat.unref();

    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      closers.delete(close);
      if (!raw.writableEnded) raw.end();
    };
    closers.add(close);
    request.raw.on('close', close);
    raw.on('close', close);
  });

  app.addHook('onClose', () => {
    for (const close of [...closers]) close();
  });
}
