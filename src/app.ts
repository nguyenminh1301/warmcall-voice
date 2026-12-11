import Fastify, { type FastifyInstance } from 'fastify';

export interface BuildAppOptions {
  logger?: boolean;
}

/**
 * Builds the HTTP application without listening, so tests can drive it with
 * `app.inject` and the entry point decides where to bind.
 */
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', () => ({ status: 'ok' }));

  return app;
}
