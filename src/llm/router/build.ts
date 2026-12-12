import type { Config } from '../../config.js';
import { insertLlmUsage } from '../../db/calls.js';
import type { Database } from '../../db/database.js';
import { ProviderHealth } from './health.js';
import { buildRegistry } from './registry.js';
import { LlmRouter } from './router.js';

/** Builds the production router: configured providers, health tracking and usage logging. */
export function buildRouter(
  config: Config,
  db: Database,
  log: (event: string, data: Record<string, unknown>) => void,
): LlmRouter {
  return new LlmRouter({
    entries: buildRegistry(config),
    health: new ProviderHealth({
      now: Date.now,
      windowSize: config.LLM_TTFT_WINDOW,
      defaultCooldownMs: config.LLM_COOLDOWN_DEFAULT_S * 1000,
      geminiReserve: config.GEMINI_DAILY_RESERVE,
      dailySpendCapUsd: config.DEEPSEEK_DAILY_SPEND_CAP_USD,
    }),
    hedgeMs: config.LLM_HEDGE_MS,
    now: Date.now,
    onMetric: (metric) => {
      insertLlmUsage(db, {
        ...metric,
        callId: metric.callId === undefined ? null : Number(metric.callId),
      });
    },
    log,
  });
}
