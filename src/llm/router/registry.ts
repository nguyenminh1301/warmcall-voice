import type { Config } from '../../config.js';
import { createModel } from '../models.js';
import type { ProviderEntry } from './types.js';

/**
 * Builds one entry per provider whose credentials are configured, so a server
 * with a single key still routes. OpenRouter also needs a model id because it
 * has no default.
 */
export function buildRegistry(config: Config): ProviderEntry[] {
  const entries: ProviderEntry[] = [];

  if (config.GOOGLE_GENERATIVE_AI_API_KEY !== undefined) {
    const { model, modelId } = createModel(config, 'google');
    entries.push({
      id: 'google',
      modelId,
      model,
      classes: ['conversation', 'dev', 'postcall'],
      priority: 1,
      rpm: config.GEMINI_RPM,
      rpd: config.GEMINI_RPD,
      paid: false,
    });
  }

  if (config.DEEPSEEK_API_KEY !== undefined) {
    const { model, modelId } = createModel(config, 'deepseek');
    entries.push({
      id: 'deepseek',
      modelId,
      model,
      classes: ['conversation', 'postcall'],
      priority: 2,
      // Post-call summaries are not latency-sensitive, so the cheap paid model goes first.
      classPriority: { postcall: 0 },
      paid: true,
      priceInPerM: config.DEEPSEEK_PRICE_INPUT_PER_M_USD,
      priceOutPerM: config.DEEPSEEK_PRICE_OUTPUT_PER_M_USD,
    });
  }

  if (config.OPENROUTER_API_KEY !== undefined && config.OPENROUTER_MODEL !== undefined) {
    const { model, modelId } = createModel(config, 'openrouter');
    entries.push({
      id: 'openrouter',
      modelId,
      model,
      classes: ['conversation', 'dev'],
      priority: 3,
      rpd: config.OPENROUTER_RPD,
      // Free OpenRouter models measured 2–16 s to first token: last resort only.
      explore: false,
      paid: false,
    });
  }

  return entries;
}
