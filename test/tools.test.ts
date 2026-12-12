import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCallContext, type CallContext } from '../src/agent/call-context.js';
import { buildTools } from '../src/agent/tools.js';
import { createCall } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { findPersonByPhone } from '../src/db/people.js';
import { seedIfEmpty } from '../src/db/seed.js';

const PHONE = '+15555550123';
const NOW = new Date('2026-12-12T15:05:00Z');

describe('call tools', () => {
  let db: Database;
  let ctx: CallContext;
  let now: Date;
  let tools: ReturnType<typeof buildTools>;

  async function run(name: string, input: unknown): Promise<Record<string, unknown>> {
    const tool = tools[name];
    if (!tool?.execute) {
      throw new Error(`missing tool ${name}`);
    }
    return (await tool.execute(input as never, { toolCallId: 'x', messages: [] } as never)) as Record<
      string,
      unknown
    >;
  }

  const count = (sql: string): number =>
    (db.prepare(sql).get() as { n: number }).n;

  function setup(direction: 'outbound' | 'inbound', withPerson = true): void {
    const person = findPersonByPhone(db, PHONE);
    const callId = createCall(db, { personId: person?.id, direction, startedAt: NOW });
    ctx = createCallContext(db, {
      callId,
      personId: withPerson ? person?.id : undefined,
      direction,
      purpose: 'checkin',
    });
    tools = buildTools(db, ctx, () => now);
  }

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { demoResidentPhone: PHONE, now: NOW });
    now = NOW;
    setup('outbound');
  });

  afterEach(() => {
    db.close();
  });

  const due = (): string =>
    (db.prepare('SELECT due_at FROM scheduled_calls WHERE source = ?').get('agent') as {
      due_at: string;
    }).due_at;

  describe('schedule_call', () => {
    it('converts winter local time to UTC and speaks it', async () => {
      const out = await run('schedule_call', {
        when: '2026-12-13T06:00',
        reason: 'early call',
        explicitRequest: true,
      });
      expect(out).toEqual({ ok: true, spoken: 'Sunday at 6:00 AM' });
      expect(due()).toBe('2026-12-13T11:00:00.000Z');
      expect(
        (db.prepare('SELECT status FROM scheduled_calls WHERE source = ?').get('agent') as {
          status: string;
        }).status,
      ).toBe('pending');
    });

    it('uses the summer offset in July', async () => {
      now = new Date('2027-07-01T12:00:00Z');
      const out = await run('schedule_call', {
        when: '2027-07-03T09:30',
        reason: 'summer',
        explicitRequest: false,
      });
      expect(out.ok).toBe(true);
      expect(due()).toBe('2027-07-03T13:30:00.000Z');
    });

    it('rejects night hours without an explicit request', async () => {
      const out = await run('schedule_call', {
        when: '2026-12-13T05:30',
        reason: 'early',
        explicitRequest: false,
      });
      expect(out.ok).toBe(false);
      expect(count('SELECT COUNT(*) AS n FROM scheduled_calls WHERE source = \'agent\'')).toBe(0);
    });

    it('rejects past, far-future and unparseable times', async () => {
      for (const when of ['2026-12-12T09:00', '2027-01-30T09:00', 'tomorrow morning', '2026-02-30T09:00']) {
        const out = await run('schedule_call', { when, reason: 'x', explicitRequest: true });
        expect(out.ok).toBe(false);
      }
      expect(count('SELECT COUNT(*) AS n FROM scheduled_calls WHERE source = \'agent\'')).toBe(0);
    });

    it('rejects when there is no person, and still logs it', async () => {
      setup('outbound', false);
      const out = await run('schedule_call', {
        when: '2026-12-13T09:00',
        reason: 'x',
        explicitRequest: true,
      });
      expect(out).toEqual({ ok: false, error: 'no person on this call' });
      expect(count('SELECT COUNT(*) AS n FROM tool_events')).toBe(1);
    });
  });

  it('add_note and flag_concern write rows', async () => {
    expect(await run('add_note', { text: 'Likes dahlias' })).toEqual({ ok: true });
    expect(
      await run('flag_concern', { level: 'urgent', reason: 'fall', quote: 'I fell yesterday' }),
    ).toEqual({ ok: true });
    const note = db.prepare('SELECT call_id, text FROM notes WHERE text = ?').get('Likes dahlias') as {
      call_id: number;
    };
    expect(note.call_id).toBe(ctx.callId);
    const alert = db.prepare('SELECT level, quote FROM alerts WHERE call_id = ?').get(ctx.callId) as {
      level: string;
      quote: string;
    };
    expect(alert).toEqual({ level: 'urgent', quote: 'I fell yesterday' });
  });

  it('transfer_to_human and end_call set the pending action', async () => {
    const out = await run('transfer_to_human', { reason: 'asked', summary: 'wants a person' });
    expect(out.ok).toBe(true);
    expect(ctx.pendingAction).toEqual({ type: 'handoff', reason: 'asked', summary: 'wants a person' });
    await run('end_call', { reason: 'goodbye' });
    expect(ctx.pendingAction).toEqual({ type: 'end', reason: 'goodbye' });
  });

  describe('verify_identity', () => {
    beforeEach(() => {
      setup('inbound');
    });

    it('verifies on the right answer', async () => {
      expect(await run('verify_identity', { answer: '19 45' })).toEqual({ verified: true });
      expect(ctx.verified).toBe(true);
      expect(await run('verify_identity', { answer: 'anything' })).toEqual({ verified: true });
    });

    it('allows one retry then locks out and writes a note', async () => {
      const first = await run('verify_identity', { answer: '1950' });
      expect(first).toEqual({ verified: false, attemptsLeft: 1 });
      const second = await run('verify_identity', { answer: '1951' });
      expect(second).toEqual({ verified: false, locked: true });
      expect(ctx.verifyFailures).toBe(2);
      const third = await run('verify_identity', { answer: '1945' });
      expect(third).toEqual({ verified: false, locked: true });
      expect(ctx.verified).toBe(false);
      expect(
        count("SELECT COUNT(*) AS n FROM notes WHERE text = 'Identity check failed twice on this call.'"),
      ).toBe(1);
    });

    it('never leaks the stored answer into outputs or the log', async () => {
      const outputs = [
        await run('verify_identity', { answer: '1950' }),
        await run('verify_identity', { answer: '1945' }),
      ];
      expect(JSON.stringify(outputs)).not.toContain('1945');
      const logged = db.prepare('SELECT input_json, output_json FROM tool_events').all();
      expect(JSON.stringify(logged)).not.toContain('1945');
    });
  });

  it('writes one tool_events row per execution', async () => {
    await run('add_note', { text: 'a' });
    await run('end_call', { reason: 'done' });
    await run('schedule_call', { when: 'nonsense', reason: 'x', explicitRequest: false });
    const rows = db.prepare('SELECT name, input_json, output_json FROM tool_events ORDER BY id').all() as {
      name: string;
      input_json: string;
      output_json: string;
    }[];
    expect(rows.map((r) => r.name)).toEqual(['add_note', 'end_call', 'schedule_call']);
    expect(JSON.parse(rows[0]!.input_json)).toEqual({ text: 'a' });
    expect((JSON.parse(rows[2]!.output_json) as { ok: boolean }).ok).toBe(false);
  });
});
