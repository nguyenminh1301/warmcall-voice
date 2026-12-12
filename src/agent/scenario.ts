import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { openDatabase } from '../db/database.js';
import { seedIfEmpty } from '../db/seed.js';
import type { ReplyRouter } from '../llm/router/router.js';
import { runDueJobs } from '../postcall/jobs.js';
import { startCallRuntime } from '../relay/call-runtime.js';
import { buildSystemPrompt } from './prompt.js';
import type { OutgoingMessage } from '../relay/protocol.js';

const expectSchema = z.object({
  /** Each tool must have been called during this turn or an earlier one. */
  tools: z.array(z.string()).optional(),
  /** None of these tools may be called during this turn. */
  noTools: z.array(z.string()).optional(),
  /** `tool.field` to a regex the field's value must match, in this turn or an earlier one. */
  toolInput: z.record(z.string(), z.string()).optional(),
  /** Case-insensitive regexes that must all match the spoken text of the turn. */
  spokenMatches: z.array(z.string()).optional(),
  /** Case-insensitive regexes none of which may match the spoken text of the turn. */
  spokenExcludes: z.array(z.string()).optional(),
  /** The spoken text of the turn may have at most this many words. */
  maxWords: z.number().int().positive().optional(),
  endsCall: z.boolean().optional(),
  handoff: z.boolean().optional(),
  /**
   * Case-insensitive regexes that must all match the system prompt in force for
   * this turn, to check what the agent knows independently of what it chose to say.
   */
  promptMatches: z.array(z.string()).optional(),
});

const turnSchema = z.object({ say: z.string(), expect: expectSchema.optional() });

export const scenarioSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  /** Preferred name of the seeded person the call is about, for example "Margaret". */
  person: z.string().optional(),
  /** Caller number in E.164. Guests are created from it, as for a real inbound call. */
  from: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(),
  direction: z.enum(['outbound', 'inbound', 'browser']),
  purpose: z.enum(['checkin', 'inbound', 'guest', 'no_one_available']).optional(),
  turns: z.array(turnSchema),
  /**
   * A second call to the same person after the first one, once its post-call job
   * has run, to check that what was learned in the first call shows up in the second.
   */
  followUp: z.object({ turns: z.array(turnSchema) }).optional(),
});

export type Scenario = z.infer<typeof scenarioSchema>;
type Expectation = z.infer<typeof expectSchema>;

export interface ScenarioTurnResult {
  say: string;
  spoken: string;
  tools: { name: string; input: unknown }[];
  ended: boolean;
  handoffData?: string;
  ttftMs?: number;
  provider?: string;
}

export interface ScenarioResult {
  name: string;
  passed: boolean;
  failures: string[];
  turns: ScenarioTurnResult[];
}

export interface ScenarioDeps {
  router: ReplyRouter;
  now?: () => Date;
  /** Called after each turn completes, for progress output. */
  onTurn?: (index: number, turn: ScenarioTurnResult) => Promise<void> | void;
  /** Called before the post-call job's model request, to respect free-tier rate limits. */
  pause?: () => Promise<void>;
}

let scenarioCounter = 0;

/** Reads every `*.json` file in `dir` as a scenario, sorted by file name. */
export function loadScenarios(dir: string): Scenario[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      const parsed = scenarioSchema.safeParse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
      if (!parsed.success) {
        throw new Error(`Invalid scenario ${file}: ${parsed.error.message}`);
      }
      return parsed.data;
    });
}

function hasExpectations(expect: Expectation | undefined): boolean {
  return expect !== undefined && Object.values(expect).some((value) => value !== undefined);
}

function fieldValue(input: unknown, field: string): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const value = (input as Record<string, unknown>)[field];
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function check(
  index: number,
  expect: Expectation,
  turn: ScenarioTurnResult,
  calledSoFar: { name: string; input: unknown }[],
  prompt = '',
): string[] {
  const failures: string[] = [];
  const at = `turn ${index + 1}`;
  for (const name of expect.tools ?? []) {
    if (!calledSoFar.some((call) => call.name === name)) {
      failures.push(`${at}: expected tool ${name} to have been called`);
    }
  }
  for (const name of expect.noTools ?? []) {
    if (turn.tools.some((call) => call.name === name)) {
      failures.push(`${at}: tool ${name} must not be called`);
    }
  }
  for (const [path, pattern] of Object.entries(expect.toolInput ?? {})) {
    const dot = path.indexOf('.');
    const name = path.slice(0, dot);
    const field = path.slice(dot + 1);
    const regex = new RegExp(pattern);
    const matched = calledSoFar.some((call) => {
      const value = call.name === name ? fieldValue(call.input, field) : undefined;
      return value !== undefined && regex.test(value);
    });
    if (!matched) {
      failures.push(`${at}: expected ${path} to match /${pattern}/`);
    }
  }
  for (const pattern of expect.spokenMatches ?? []) {
    if (!new RegExp(pattern, 'i').test(turn.spoken)) {
      failures.push(`${at}: spoken text should match /${pattern}/i`);
    }
  }
  for (const pattern of expect.spokenExcludes ?? []) {
    if (new RegExp(pattern, 'i').test(turn.spoken)) {
      failures.push(`${at}: spoken text must not match /${pattern}/i`);
    }
  }
  if (expect.maxWords !== undefined) {
    const words = turn.spoken.split(/\s+/).filter((word) => word !== '').length;
    if (words > expect.maxWords) {
      failures.push(`${at}: spoken text has ${words} words, more than ${expect.maxWords}`);
    }
  }
  for (const pattern of expect.promptMatches ?? []) {
    if (!new RegExp(pattern, 'i').test(prompt)) {
      failures.push(`${at}: system prompt should match /${pattern}/i`);
    }
  }
  if (expect.endsCall !== undefined && turn.ended !== expect.endsCall) {
    failures.push(`${at}: expected the call ${expect.endsCall ? 'to end' : 'to continue'}`);
  }
  if (expect.handoff !== undefined && (turn.handoffData !== undefined) !== expect.handoff) {
    failures.push(`${at}: expected ${expect.handoff ? 'a handoff' : 'no handoff'}`);
  }
  return failures;
}

/** Plays a scripted conversation against `deps.router` in a fresh seeded in-memory database. */
export async function runScenario(scenario: Scenario, deps: ScenarioDeps): Promise<ScenarioResult> {
  const clock = deps.now ?? (() => new Date());
  const db = openDatabase(':memory:');
  seedIfEmpty(db, { now: clock() });

  let personId: number | undefined;
  if (scenario.person !== undefined) {
    personId = db
      .prepare<[string], { id: number }>('SELECT id FROM people WHERE preferred_name = ?')
      .get(scenario.person)?.id;
    if (personId === undefined) {
      db.close();
      return {
        name: scenario.name,
        passed: false,
        failures: [`unknown person "${scenario.person}"`],
        turns: [],
      };
    }
  }

  let spoken = '';
  let ended = false;
  let handoffData: string | undefined;
  const send = (message: OutgoingMessage): void => {
    if (message.type === 'text') {
      spoken += message.token;
    } else {
      ended = true;
      handoffData = message.handoffData;
    }
  };
  const noop = (): void => undefined;

  const failures: string[] = [];
  const results: ScenarioTurnResult[] = [];

  /** Starts one call for the scenario's person and plays `turns` against it. */
  const playCall = async (turns: Scenario['turns']): Promise<number> => {
    spoken = '';
    ended = false;
    handoffData = undefined;
    scenarioCounter += 1;
    const setup = {
      type: 'setup' as const,
      callSid: `SCENARIO-${scenarioCounter}`,
      ...(scenario.from === undefined ? {} : { from: scenario.from }),
      customParameters: {
        channel: 'text',
        direction: scenario.direction,
        ...(personId === undefined ? {} : { personId: String(personId) }),
        ...(scenario.purpose === undefined ? {} : { purpose: scenario.purpose }),
      },
    };
    const runtime = startCallRuntime(
      {
        db,
        router: deps.router,
        clock,
        send,
        log: noop,
        logError: noop,
        // Scenarios run in seconds: no call limits and no wait for speech before `end`.
        limits: { wrapUpS: 0, maxS: 0, guestWrapUpS: 0, guestMaxS: 0 },
        endDelayMs: () => 0,
      },
      setup,
    );
    await runtime.session.handle(JSON.stringify(setup));

    const callId = runtime.ctx.callId;
    const calledSoFar: { name: string; input: unknown }[] = [];
    let lastToolId = 0;
    let assistantTurns = 0;
    const offset = results.length;

    try {
      for (const [index, turn] of turns.entries()) {
        const at = offset + index;
        if (ended) {
          // The call is over, so this turn can no longer meet its expectations.
          results.push({ say: turn.say, spoken: '', tools: [], ended: true });
          if (hasExpectations(turn.expect)) {
            failures.push(`turn ${at + 1}: the call had already ended`);
          }
          continue;
        }
        spoken = '';
        await runtime.session.handle(
          JSON.stringify({ type: 'prompt', voicePrompt: turn.say, last: true }),
        );

        const rows = db
          .prepare<[number, number], { id: number; name: string; input_json: string }>(
            'SELECT id, name, input_json FROM tool_events WHERE call_id = ? AND id > ? ORDER BY id',
          )
          .all(callId, lastToolId);
        const tools = rows.map((row) => ({
          name: row.name,
          input: JSON.parse(row.input_json) as unknown,
        }));
        lastToolId = rows.at(-1)?.id ?? lastToolId;
        calledSoFar.push(...tools);

        const assistantRows = db
          .prepare<[number], { provider: string | null; ttft_ms: number | null }>(
            "SELECT provider, ttft_ms FROM turns WHERE call_id = ? AND role = 'assistant' ORDER BY idx",
          )
          .all(callId);
        const latest = assistantRows.length > assistantTurns ? assistantRows.at(-1) : undefined;
        assistantTurns = assistantRows.length;

        const result: ScenarioTurnResult = {
          say: turn.say,
          spoken,
          tools,
          ended,
          ...(handoffData === undefined ? {} : { handoffData }),
          ...(latest?.ttft_ms == null ? {} : { ttftMs: latest.ttft_ms }),
          ...(latest?.provider == null ? {} : { provider: latest.provider }),
        };
        results.push(result);
        if (turn.expect !== undefined) {
          // Turn numbers count across the whole scenario, follow-up call included.
          failures.push(
            ...check(at, turn.expect, result, calledSoFar, buildSystemPrompt(runtime.ctx, clock())),
          );
        }
        await deps.onTurn?.(at, result);
      }
    } finally {
      runtime.finish();
    }
    return callId;
  };

  try {
    const firstCallId = await playCall(scenario.turns);
    if (scenario.followUp !== undefined) {
      await deps.pause?.();
      // Same clock as the call, so the job is due as soon as it is queued.
      await runDueJobs({ db, router: deps.router, now: clock, log: noop, taskClass: 'dev' });
      const job = db
        .prepare<[number], { status: string; last_error: string | null }>(
          "SELECT status, last_error FROM jobs WHERE type = 'postcall' AND call_id = ?",
        )
        .get(firstCallId);
      if (job?.status !== 'done') {
        failures.push(
          `post-call job did not finish (${job?.status ?? 'not queued'}${job?.last_error ? `: ${job.last_error}` : ''})`,
        );
      } else {
        await playCall(scenario.followUp.turns);
      }
    }
  } finally {
    db.close();
  }

  return { name: scenario.name, passed: failures.length === 0, failures, turns: results };
}
