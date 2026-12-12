import { z } from 'zod';

// Environment files copied from the example template contain blank values
// (`NAME=`). Treat blank and whitespace-only strings as "not set" so optional
// variables stay optional and defaults still apply.
const blankToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(blankToUndefined, z.string().optional());

const numberWithDefault = (fallback: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().nonnegative().default(fallback));

export const configSchema = z.object({
  PORT: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).max(65535).default(3000),
  ),
  PUBLIC_BASE_URL: z.preprocess(blankToUndefined, z.url().optional()),
  ADMIN_TOKEN: optionalString,
  DATABASE_PATH: z.preprocess(
    blankToUndefined,
    z.string().default('./data/warmcall.sqlite'),
  ),

  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_API_KEY_SID: optionalString,
  TWILIO_API_KEY_SECRET: optionalString,
  TWILIO_PHONE_NUMBER: optionalString,
  TWILIO_TWIML_APP_SID: optionalString,
  DEMO_RESIDENT_PHONE: optionalString,

  GOOGLE_GENERATIVE_AI_API_KEY: optionalString,
  OPENROUTER_API_KEY: optionalString,
  DEEPSEEK_API_KEY: optionalString,

  TURNSTILE_SITE_KEY: optionalString,
  TURNSTILE_SECRET_KEY: optionalString,
  NGROK_DOMAIN: optionalString,

  TWILIO_BUDGET_USD: numberWithDefault(20),
  TWILIO_OUTBOUND_STOP_REMAINING_USD: numberWithDefault(5),
  TWILIO_BALANCE_AT_START_USD: z.preprocess(
    blankToUndefined,
    z.coerce.number().nonnegative().optional(),
  ),
  GUEST_CALLBACK_DAILY_CAP: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().nonnegative().default(10),
  ),
  DEEPSEEK_DAILY_SPEND_CAP_USD: numberWithDefault(0.5),

  // LLM router: hedging, cooldowns, rolling TTFT window and provider quotas.
  LLM_HEDGE_MS: numberWithDefault(700),
  LLM_COOLDOWN_DEFAULT_S: numberWithDefault(30),
  LLM_TTFT_WINDOW: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(1).default(20),
  ),
  GEMINI_RPM: numberWithDefault(15),
  GEMINI_RPD: numberWithDefault(500),
  GEMINI_DAILY_RESERVE: z.preprocess(
    blankToUndefined,
    z.coerce.number().min(0).max(1).default(0.15),
  ),
  OPENROUTER_RPD: numberWithDefault(50),
  DEEPSEEK_PRICE_INPUT_PER_M_USD: numberWithDefault(0.28),
  DEEPSEEK_PRICE_OUTPUT_PER_M_USD: numberWithDefault(0.42),

  RELAY_TTS_PROVIDER: z.preprocess(
    blankToUndefined,
    z.enum(['Google', 'Amazon', 'ElevenLabs']).default('Google'),
  ),
  // Chosen by listening tests; it must be a voice of RELAY_TTS_PROVIDER.
  RELAY_VOICE: z.preprocess(blankToUndefined, z.string().default('en-US-Chirp3-HD-Leda')),
  RELAY_TRANSCRIPTION_PROVIDER: z.preprocess(
    blankToUndefined,
    z.enum(['Google', 'Deepgram']).default('Deepgram'),
  ),
  RELAY_LANGUAGE: z.preprocess(blankToUndefined, z.string().default('en-US')),

  LLM_SPIKE_PROVIDER: z.preprocess(
    blankToUndefined,
    z.enum(['google', 'openrouter', 'deepseek']).default('google'),
  ),
  GEMINI_MODEL: z.preprocess(
    blankToUndefined,
    z.string().default('gemini-flash-lite-latest'),
  ),
  OPENROUTER_MODEL: optionalString,
  DEEPSEEK_MODEL: z.preprocess(blankToUndefined, z.string().default('deepseek-chat')),
});

export type Config = z.infer<typeof configSchema>;

/**
 * Validates environment variables and returns the typed configuration.
 * On failure the error names each invalid variable with the validation reason
 * but never includes the offending values, so secrets cannot leak into logs.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env);
  if (result.success) {
    return result.data;
  }

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    return `${name}: ${issue.message}`;
  });
  throw new Error(`Invalid environment configuration: ${problems.join('; ')}`);
}
