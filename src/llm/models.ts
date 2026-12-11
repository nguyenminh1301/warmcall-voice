import { createDeepSeek } from '@ai-sdk/deepseek';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';
import type { Config } from '../config.js';

export type SpikeProvider = 'google' | 'openrouter' | 'deepseek';

function required(value: string | undefined, name: string): string {
  if (value === undefined) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

/**
 * Builds the language model for the chosen provider. Throws when the provider's
 * key (or, for OpenRouter, the model id) is missing, naming only the variable.
 */
export function createModel(
  config: Config,
  provider: SpikeProvider,
): { model: LanguageModel; modelId: string } {
  switch (provider) {
    case 'google': {
      const apiKey = required(config.GOOGLE_GENERATIVE_AI_API_KEY, 'GOOGLE_GENERATIVE_AI_API_KEY');
      const modelId = config.GEMINI_MODEL;
      return { model: createGoogleGenerativeAI({ apiKey })(modelId), modelId };
    }
    case 'openrouter': {
      const apiKey = required(config.OPENROUTER_API_KEY, 'OPENROUTER_API_KEY');
      const modelId = required(config.OPENROUTER_MODEL, 'OPENROUTER_MODEL');
      return { model: createOpenRouter({ apiKey }).chat(modelId), modelId };
    }
    case 'deepseek': {
      const apiKey = required(config.DEEPSEEK_API_KEY, 'DEEPSEEK_API_KEY');
      const modelId = config.DEEPSEEK_MODEL;
      return { model: createDeepSeek({ apiKey })(modelId), modelId };
    }
  }
}
