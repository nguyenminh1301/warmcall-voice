// Runs the scripted conversations in scenarios/ against a free provider.
//
// Usage: npm run scenarios -- [--only <name>] [--provider google|openrouter] [--delay-ms 4500]
// The router only sees the chosen free provider, so the paid provider is never used.
// The delay between turns keeps the Gemini free tier (15 requests per minute) happy.
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadScenarios, runScenario, type ScenarioResult } from '../src/agent/scenario.js';
import { loadConfig } from '../src/config.js';
import { ProviderHealth } from '../src/llm/router/health.js';
import { buildRegistry } from '../src/llm/router/registry.js';
import { LlmRouter } from '../src/llm/router/router.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const providerId = flag('provider') ?? 'google';
if (providerId !== 'google' && providerId !== 'openrouter') {
  console.error('--provider must be google or openrouter');
  process.exit(1);
}
const delayMs = Number(flag('delay-ms') ?? 4500);
if (!Number.isFinite(delayMs) || delayMs < 0) {
  console.error('--delay-ms must be a non-negative number');
  process.exit(1);
}

const config = loadConfig(process.env);
const entries = buildRegistry(config).filter((entry) => entry.id === providerId);
if (entries.length === 0) {
  console.error(`Provider ${providerId} is not configured (see .env.example for the variable names).`);
  process.exit(1);
}

const router = new LlmRouter({
  entries,
  health: new ProviderHealth({
    now: Date.now,
    windowSize: config.LLM_TTFT_WINDOW,
    defaultCooldownMs: config.LLM_COOLDOWN_DEFAULT_S * 1000,
    geminiReserve: config.GEMINI_DAILY_RESERVE,
    dailySpendCapUsd: config.DEEPSEEK_DAILY_SPEND_CAP_USD,
  }),
  hedgeMs: config.LLM_HEDGE_MS,
  now: Date.now,
});

const only = flag('only');
const scenarios = loadScenarios('scenarios').filter((s) => only === undefined || s.name === only);
if (scenarios.length === 0) {
  console.error(only === undefined ? 'No scenarios found.' : `No scenario named ${only}.`);
  process.exit(1);
}

const results: ScenarioResult[] = [];
for (const scenario of scenarios) {
  if (results.length > 0) await sleep(delayMs);
  console.log(`\n== ${scenario.name} (${providerId})`);
  const totalTurns = scenario.turns.length + (scenario.followUp?.turns.length ?? 0);
  const result = await runScenario(scenario, {
    router,
    pause: () => sleep(delayMs),
    onTurn: async (index, turn) => {
      console.log(`  you:   ${turn.say}`);
      console.log(`  agent: ${turn.spoken}`);
      for (const tool of turn.tools) {
        console.log(`  tool:  ${tool.name} ${JSON.stringify(tool.input)}`);
      }
      const notes = [
        turn.ttftMs === undefined ? undefined : `ttft ${turn.ttftMs} ms`,
        turn.provider,
        turn.ended ? 'call ended' : undefined,
      ].filter((note) => note !== undefined);
      if (notes.length > 0) console.log(`  (${notes.join(', ')})`);
      if (index === scenario.turns.length - 1 && scenario.followUp !== undefined) {
        console.log('  -- call ends; post-call job runs, then a second call starts');
      }
      if (index < totalTurns - 1 && !turn.ended) await sleep(delayMs);
    },
  });
  for (const failure of result.failures) console.log(`  FAIL ${failure}`);
  results.push(result);
}

console.log('\nResults');
for (const result of results) {
  console.log(`  ${result.passed ? 'PASS' : 'FAIL'}  ${result.name}`);
}
const failed = results.filter((result) => !result.passed).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
