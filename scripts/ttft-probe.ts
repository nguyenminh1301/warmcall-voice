// Time-to-first-token probe for LLM candidates. Calls live providers.
//
// Usage: npm run ttft-probe -- [--targets provider:modelId[#nothink],...]
//   [--runs 3] [--scenarios greeting,tool,long-context] [--delay-ms 4500]
//   [--out results.json] [--include-paid]
// Targets split on the first colon, so OpenRouter ids such as
// `openrouter:vendor/model:free` work. `#nothink` lowers Google thinking.
import { existsSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { createModel, type SpikeProvider } from '../src/llm/models.js';
import {
  PROBE_SCENARIOS,
  measureTurn,
  summarize,
  type ProbeResult,
} from '../src/llm/probe.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const PROVIDERS: readonly string[] = ['google', 'openrouter', 'deepseek'];

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  return process.argv[index + 1] ?? fail(`--${name} needs a value`);
}

function intFlag(name: string, fallback: number): number {
  const raw = flag(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) fail(`--${name} must be a non-negative integer`);
  return value;
}

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  fail(error instanceof Error ? error.message : 'Invalid environment configuration');
}

const includePaid = process.argv.includes('--include-paid');
const runs = intFlag('runs', 3);
if (runs < 1) fail('--runs must be at least 1');
const delayMs = intFlag('delay-ms', 4500);
const outPath = flag('out');

const scenarioNames = (flag('scenarios') ?? PROBE_SCENARIOS.map((s) => s.name).join(',')).split(',');
const scenarios = scenarioNames.map(
  (name) => PROBE_SCENARIOS.find((s) => s.name === name) ?? fail(`Unknown scenario: ${name}`),
);

type Target = {
  label: string;
  model: ReturnType<typeof createModel>['model'];
  providerOptions: Record<string, unknown> | undefined;
};

const targetSpecs = (flag('targets') ?? `google:${config.GEMINI_MODEL}`).split(',');
const targets: Target[] = targetSpecs.map((spec) => {
  const colon = spec.indexOf(':');
  if (colon < 1) fail(`Target must look like provider:modelId, got: ${spec}`);
  const provider = spec.slice(0, colon);
  let modelId = spec.slice(colon + 1);
  const noThink = modelId.endsWith('#nothink');
  if (noThink) modelId = modelId.slice(0, -'#nothink'.length);
  if (modelId === '') fail(`Target has an empty model id: ${spec}`);
  if (!PROVIDERS.includes(provider)) fail(`Unknown provider: ${provider}`);
  if (provider === 'deepseek' && !includePaid) {
    fail('DeepSeek targets cost money and need the owner approval; pass --include-paid to allow them.');
  }
  if (noThink && provider !== 'google') fail('#nothink is only supported for google targets');

  let providerOptions: Record<string, unknown> | undefined;
  if (noThink) {
    providerOptions = {
      google: {
        thinkingConfig: modelId.includes('2.5')
          ? { thinkingBudget: 0 }
          : { thinkingLevel: 'minimal' },
      },
    };
  }

  try {
    const { model } = createModel(config, provider as SpikeProvider, modelId);
    return { label: spec, model, providerOptions };
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Could not create model');
  }
});

const REQUEST_TIMEOUT_MS = 30_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const fmt = (value: number | null) => (value === null ? '-' : value.toFixed(0));

const results: { target: string; scenario: string; run: number; result: ProbeResult }[] = [];
let first = true;
for (const target of targets) {
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run++) {
      if (!first && delayMs > 0) await sleep(delayMs);
      first = false;
      // A hung provider must not stall the run; a timeout is recorded as an error.
      const result = await measureTurn(target.model, scenario, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(target.providerOptions === undefined ? {} : { providerOptions: target.providerOptions }),
      });
      results.push({ target: target.label, scenario: scenario.name, run, result });
      console.log(
        [
          target.label,
          scenario.name,
          run,
          `ttft=${fmt(result.ttftMs)}ms`,
          `total=${fmt(result.totalMs)}ms`,
          `first=${result.firstOutput ?? '-'}`,
          `tool=${result.toolCalled}`,
          `error=${result.error ?? '-'}`,
        ].join(' '),
      );
    }
  }
}

const summary = summarize(results);
console.table(summary);

if (outPath !== undefined) {
  writeFileSync(outPath, `${JSON.stringify({ results, summary }, null, 2)}\n`);
}
