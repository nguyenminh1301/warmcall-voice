import formbody from '@fastify/formbody';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type Config } from './config.js';
import { createModel } from './llm/models.js';
import { createReplyStreamer } from './llm/stream-reply.js';
import { registerRelayRoute } from './relay/route.js';
import type { ReplyStreamer } from './relay/session.js';
import { registerCallPageRoute } from './routes/call-page.js';
import { registerTwimlRoutes } from './routes/twiml.js';
import { registerVoiceTokenRoute } from './routes/voice-token.js';

export interface BuildAppOptions {
  logger?: boolean;
  config?: Config;
  replyStreamer?: ReplyStreamer;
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

  void app.register(websocket);

  app.get('/health', () => ({ status: 'ok' }));

  registerTwimlRoutes(app, config);
  registerVoiceTokenRoute(app, config);
  registerCallPageRoute(app);

  const replyStreamer =
    options.replyStreamer ??
    createReplyStreamer(() => createModel(config, config.LLM_SPIKE_PROVIDER).model);
  // Registered inside a plugin so the WebSocket plugin is loaded before the route is added.
  void app.register((instance) => {
    registerRelayRoute(instance, config, replyStreamer);
    return Promise.resolve();
  });

  return app;
}
