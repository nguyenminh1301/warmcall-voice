import formbody from '@fastify/formbody';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type Config } from './config.js';
import { registerTwimlRoutes } from './routes/twiml.js';

export interface BuildAppOptions {
  logger?: boolean;
  config?: Config;
}

/**
 * Builds the HTTP application without listening, so tests can drive it with
 * `app.inject` and the entry point decides where to bind.
 */
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const config = options.config ?? loadConfig(process.env);
  const app = Fastify({ logger: options.logger ?? false });

  // Twilio webhooks are form-encoded.
  void app.register(formbody);

  app.get('/health', () => ({ status: 'ok' }));

  registerTwimlRoutes(app, config);

  return app;
}
