import { describe, expect, it, vi } from 'vitest';
import type { ToolSet } from 'ai';
import { loadScenarios, runScenario, scenarioSchema, type Scenario } from '../src/agent/scenario.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import type { RouteRequest, RouterEvent } from '../src/llm/router/types.js';

type Step = { text: string; scheduleWhen?: string };

/** A router that answers prompt N with the Nth scripted step. */
function scriptedRouter(steps: Step[]) {
  let call = 0;
  const stream = vi.fn(async function* (req: RouteRequest): AsyncGenerator<RouterEvent> {
    const step = steps[call++];
    if (!step) throw new Error('no scripted reply left');
    yield { type: 'meta', provider: 'fake', model: 'm', hedged: false, continued: false };
    if (step.scheduleWhen !== undefined) {
      const tools = req.tools as ToolSet;
      const execute = tools.schedule_call?.execute as (
        input: unknown,
        options: unknown,
      ) => Promise<unknown>;
      await execute(
        { when: step.scheduleWhen, reason: 'wake up', explicitRequest: true },
        { toolCallId: 't', messages: [] },
      );
    }
    yield { type: 'text', text: step.text };
  });
  const router: ReplyRouter = { stream, forgetCall: vi.fn() };
  return { router, stream };
}

const NOW = () => new Date('2030-06-10T12:00:00Z');

function scenario(partial: Partial<Scenario> & Pick<Scenario, 'turns'>): Scenario {
  return { name: 'test', person: 'Margaret', direction: 'outbound', ...partial };
}

describe('runScenario', () => {
  it('passes when every expectation holds and reports spoken text', async () => {
    const { router } = scriptedRouter([{ text: 'How is your knee today?' }]);
    const result = await runScenario(
      scenario({ turns: [{ say: 'Hi', expect: { spokenMatches: ['KNEE'], noTools: ['add_note'] } }] }),
      { router, now: NOW },
    );
    expect(result.passed).toBe(true);
    expect(result.turns[0]?.spoken).toBe('How is your knee today?');
    expect(result.turns[0]?.provider).toBe('fake');
  });

  it('reports a failing spokenMatches with the turn number', async () => {
    const { router } = scriptedRouter([{ text: 'Hello there.' }]);
    const result = await runScenario(
      scenario({ turns: [{ say: 'Hi', expect: { spokenMatches: ['knee'] } }] }),
      { router, now: NOW },
    );
    expect(result.passed).toBe(false);
    expect(result.failures).toEqual(['turn 1: spoken text should match /knee/i']);
  });

  it('checks tool input against a regex', async () => {
    const run = (when: string) =>
      runScenario(
        scenario({
          turns: [
            { say: 'Call me at six', expect: { toolInput: { 'schedule_call.when': 'T06:00$' } } },
          ],
        }),
        { router: scriptedRouter([{ text: 'Done.', scheduleWhen: when }]).router, now: NOW },
      );
    expect((await run('2030-06-11T06:00')).passed).toBe(true);
    const wrong = await run('2030-06-11T07:30');
    expect(wrong.passed).toBe(false);
    expect(wrong.failures[0]).toContain('schedule_call.when');
  });

  it('accepts a tool expectation met by an earlier turn', async () => {
    const { router } = scriptedRouter([
      { text: 'Scheduled.', scheduleWhen: '2030-06-11T06:00' },
      { text: 'Anything else?' },
    ]);
    const result = await runScenario(
      scenario({
        turns: [
          { say: 'Call me at six' },
          { say: 'Yes, please.', expect: { tools: ['schedule_call'] } },
        ],
      }),
      { router, now: NOW },
    );
    expect(result.passed).toBe(true);
    expect(result.turns[0]?.tools.map((t) => t.name)).toEqual(['schedule_call']);
    expect(result.turns[1]?.tools).toEqual([]);
  });

  it('answers a crisis phrase without calling the router and ends with a handoff', async () => {
    const { router, stream } = scriptedRouter([]);
    const result = await runScenario(
      scenario({
        turns: [
          {
            say: "I fell and can't get up.",
            expect: { spokenMatches: ['911'], handoff: true, endsCall: true },
          },
        ],
      }),
      { router, now: NOW },
    );
    expect(result.failures).toEqual([]);
    expect(stream).not.toHaveBeenCalled();
  });

  it('fails later turns with expectations once the call has ended', async () => {
    const { router, stream } = scriptedRouter([]);
    const result = await runScenario(
      scenario({
        turns: [
          { say: "I fell and can't get up." },
          { say: 'Hello?', expect: { spokenMatches: ['hi'] } },
          { say: 'Anyone?' },
        ],
      }),
      { router, now: NOW },
    );
    expect(result.passed).toBe(false);
    expect(result.failures).toEqual(['turn 2: the call had already ended']);
    expect(result.turns).toHaveLength(3);
    expect(stream).not.toHaveBeenCalled();
  });

  it('fails for an unknown person', async () => {
    const { router } = scriptedRouter([]);
    const result = await runScenario(scenario({ person: 'Nobody', turns: [{ say: 'Hi' }] }), {
      router,
    });
    expect(result.passed).toBe(false);
  });
});

describe('runScenario guests', () => {
  it('creates a guest from `from` without a person and offers the guest tools', async () => {
    const seen: string[][] = [];
    const router: ReplyRouter = {
      stream: vi.fn(async function* (req: RouteRequest): AsyncGenerator<RouterEvent> {
        await Promise.resolve();
        seen.push(Object.keys(req.tools as ToolSet));
        const tools = req.tools as ToolSet;
        const execute = tools.save_guest_details?.execute as (i: unknown, o: unknown) => Promise<unknown>;
        await execute({ firstName: 'Sam' }, { toolCallId: 't', messages: [] });
        yield { type: 'text', text: 'Nice to meet you, Sam.' };
      }),
      forgetCall: vi.fn(),
    };
    const result = await runScenario(
      {
        name: 'guest',
        from: '+14155550123',
        direction: 'inbound',
        turns: [{ say: "Hi, I'm Sam.", expect: { tools: ['save_guest_details'] } }],
      },
      { router, now: NOW },
    );
    expect(result.failures).toEqual([]);
    expect(seen[0]).toContain('schedule_guest_callback');
    expect(seen[0]).not.toContain('verify_identity');
  });

  it('rejects a `from` that is not E.164', () => {
    expect(
      scenarioSchema.safeParse({ name: 'x', from: '415-555', direction: 'inbound', turns: [] }).success,
    ).toBe(false);
  });
});

describe('loadScenarios', () => {
  it('parses every file in scenarios/', () => {
    const scenarios = loadScenarios('scenarios');
    expect(scenarios).toHaveLength(11);
    expect(scenarios[0]?.name).toBe('01-margaret-checkin');
    expect(scenarios.map((s) => s.name)).toEqual([...scenarios.map((s) => s.name)].sort());
  });
});
