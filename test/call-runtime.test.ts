import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import { CANNED } from '../src/agent/canned.js';
import type { OutgoingMessage } from '../src/relay/protocol.js';
import { insertTurn } from '../src/db/calls.js';
import { startCallRuntime, type CallRuntimeDeps } from '../src/relay/call-runtime.js';

describe('startCallRuntime', () => {
  it('creates the call row and finish() ends it and forgets the call', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const forgetCall = vi.fn<ReplyRouter['forgetCall']>();
    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall };
    let now = new Date('2030-01-01T10:00:00Z');
    const runtime = startCallRuntime(
      {
        db,
        router,
        clock: () => now,
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } },
    );

    const row = db
      .prepare<[number], { direction: string; person_id: number; ended_at: string | null }>(
        'SELECT direction, person_id, ended_at FROM calls WHERE id = ?',
      )
      .get(runtime.ctx.callId);
    expect(row).toEqual({ direction: 'outbound', person_id: 1, ended_at: null });
    expect(runtime.ctx.verified).toBe(true);

    now = new Date('2030-01-01T10:00:42Z');
    runtime.finish();
    const ended = db
      .prepare<[number], { status: string; duration_s: number }>(
        'SELECT status, duration_s FROM calls WHERE id = ?',
      )
      .get(runtime.ctx.callId);
    expect(ended).toEqual({ status: 'completed', duration_s: 42 });
    expect(forgetCall).toHaveBeenCalledWith(runtime.callKey);
  });
});

describe('startCallRuntime channel', () => {
  it.each([
    [{ direction: 'outbound', personId: '1', channel: 'text' }, 'text'],
    [{ direction: 'text' }, 'text'],
    [{ direction: 'inbound' }, 'voice'],
  ])('stores %j as the %s channel', (customParameters, channel) => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() };
    const runtime = startCallRuntime(
      {
        db,
        router,
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CA9', customParameters },
    );
    expect(db.prepare('SELECT channel FROM calls WHERE id = ?').get(runtime.ctx.callId)).toEqual({
      channel,
    });
    runtime.finish();
  });
});

describe('startCallRuntime guests and purposes', () => {
  const stubRouter = (): ReplyRouter => ({ stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() });

  function start(setup: Parameters<typeof startCallRuntime>[1], extra: Partial<CallRuntimeDeps> = {}) {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const sent: OutgoingMessage[] = [];
    const runtime = startCallRuntime(
      {
        db,
        router: stubRouter(),
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: (m) => sent.push(m),
        log: () => undefined,
        logError: () => undefined,
        ...extra,
      },
      setup,
    );
    return { db, sent, runtime };
  }

  const people = (db: ReturnType<typeof openDatabase>) =>
    db.prepare("SELECT id, type, phone_e164 FROM people WHERE type = 'guest'").all();

  it('turns an unknown caller number into one guest record and reuses it', () => {
    const { db, runtime } = start({
      callSid: 'CA1',
      from: '+14155550123',
      customParameters: { direction: 'inbound' },
    });
    expect(runtime.ctx.purpose).toBe('guest');
    expect(runtime.ctx.verified).toBe(true);
    expect(people(db)).toHaveLength(1);
    const first = runtime.ctx.person?.id;

    const again = startCallRuntime(
      {
        db,
        router: stubRouter(),
        clock: () => new Date('2030-01-01T11:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CA2', from: '+14155550123', customParameters: { direction: 'inbound' } },
    );
    expect(again.ctx.person?.id).toBe(first);
    expect(people(db)).toHaveLength(1);
  });

  it('recognizes a known guest by first name but never as a resident', () => {
    const { db, runtime } = start({ callSid: 'CA1', from: '+14155550123', customParameters: {} });
    db.prepare("UPDATE people SET preferred_name = 'Sam' WHERE id = ?").run(runtime.ctx.person?.id);
    const again = startCallRuntime(
      {
        db,
        router: stubRouter(),
        clock: () => new Date('2030-01-01T11:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CA2', from: '+14155550123', customParameters: { purpose: 'inbound' } },
    );
    expect(again.ctx.person?.preferredName).toBe('Sam');
    expect(again.ctx.person?.type).toBe('guest');
    expect(again.ctx.purpose).toBe('guest');
  });

  it('creates a guest without a phone for a browser call with no person', () => {
    const { db, runtime } = start({
      callSid: 'CA1',
      from: 'client:guest-abc',
      customParameters: { direction: 'browser', purpose: 'guest' },
    });
    expect(runtime.ctx.person?.type).toBe('guest');
    expect(runtime.ctx.person?.phoneE164).toBeNull();
    expect(people(db)).toHaveLength(1);
  });

  it('creates no guest for a text call without a person', () => {
    const { db, runtime } = start({ callSid: 'CA1', customParameters: { direction: 'text' } });
    expect(runtime.ctx.person).toBeUndefined();
    expect(people(db)).toHaveLength(0);
  });

  it('keeps a resident as a resident even when the purpose says guest', () => {
    const { runtime } = start({
      callSid: 'CA1',
      customParameters: { direction: 'inbound', personId: '1', purpose: 'inbound' },
    });
    expect(runtime.ctx.person?.type).toBe('resident');
    expect(runtime.ctx.purpose).toBe('inbound');
  });

  it('forces the guest purpose for a guest person but keeps no_one_available', () => {
    const { db, runtime } = start({ callSid: 'CA1', from: '+14155550123', customParameters: {} });
    const id = String(runtime.ctx.person?.id);
    const next = (purpose: string) =>
      startCallRuntime(
        {
          db,
          router: stubRouter(),
          clock: () => new Date(),
          send: () => undefined,
          log: () => undefined,
          logError: () => undefined,
        },
        {
          callSid: `CA-${purpose}`,
          customParameters: { personId: id, purpose, handoffReason: 'wants a nurse' },
        },
      );
    expect(next('checkin').ctx.purpose).toBe('guest');
    const closing = next('no_one_available');
    expect(closing.ctx.purpose).toBe('no_one_available');
    expect(closing.ctx.handoffReason).toBe('wants a nurse');
  });

  it('stores a known scheduled call id on the call row and ignores an unknown one', () => {
    const { db } = start({ callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } });
    const scheduled = Number(
      db
        .prepare(
          "INSERT INTO scheduled_calls (person_id, due_at, reason, source, created_at) VALUES (1, 'x', 'r', 'default', 'x')",
        )
        .run().lastInsertRowid,
    );
    const known = startCallRuntime(
      {
        db,
        router: stubRouter(),
        clock: () => new Date(),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      {
        callSid: 'CA2',
        customParameters: { direction: 'outbound', personId: '1', scheduledCallId: String(scheduled) },
      },
    );
    const unknown = startCallRuntime(
      {
        db,
        router: stubRouter(),
        clock: () => new Date(),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      {
        callSid: 'CA3',
        customParameters: { direction: 'outbound', personId: '1', scheduledCallId: '9999' },
      },
    );
    const link = (id: number) =>
      db.prepare('SELECT scheduled_call_id AS s FROM calls WHERE id = ?').get(id);
    expect(link(known.ctx.callId)).toEqual({ s: scheduled });
    expect(link(unknown.ctx.callId)).toEqual({ s: null });
  });

  describe('time limits', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const limits = { wrapUpS: 10, maxS: 20, guestWrapUpS: 3, guestMaxS: 6 };

    it('sets the wrap-up flag, then ends a hanging reply with the closing line', async () => {
      vi.useFakeTimers();
      const stream = vi.fn<ReplyRouter['stream']>(async function* (req) {
        yield { type: 'meta', provider: 'p', model: 'm', hedged: false, continued: false };
        await new Promise<void>((resolve) =>
          req.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      });
      const { sent, runtime } = start(
        { callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } },
        { router: { stream, forgetCall: vi.fn() }, limits, endDelayMs: () => 100 },
      );
      void runtime.session.handle(
        JSON.stringify({ type: 'prompt', voicePrompt: 'hello', last: true }),
      );

      await vi.advanceTimersByTimeAsync(9_999);
      expect(runtime.ctx.wrappingUp).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(runtime.ctx.wrappingUp).toBe(true);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent).toEqual([
        { type: 'text', token: CANNED.timeUp, last: false },
        { type: 'text', token: '', last: true },
      ]);
      await vi.advanceTimersByTimeAsync(100);
      expect(sent.at(-1)).toEqual({ type: 'end' });
    });

    it('uses the shorter guest limits for guests', async () => {
      vi.useFakeTimers();
      const { sent, runtime } = start(
        { callSid: 'CA1', from: '+14155550123', customParameters: {} },
        { limits, endDelayMs: () => 0 },
      );
      await vi.advanceTimersByTimeAsync(3_000);
      expect(runtime.ctx.wrappingUp).toBe(true);
      expect(sent).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(sent.at(-1)).toEqual({ type: 'end' });
    });

    it('clears the timers when the call finishes', async () => {
      vi.useFakeTimers();
      const { sent, runtime } = start(
        { callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } },
        { limits, endDelayMs: () => 0 },
      );
      expect(vi.getTimerCount()).toBe(2);
      runtime.finish();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(0);
      expect(runtime.ctx.wrappingUp).toBeUndefined();
    });

    it('turns a limit off with 0', () => {
      vi.useFakeTimers();
      start(
        { callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } },
        { limits: { wrapUpS: 0, maxS: 0, guestWrapUpS: 0, guestMaxS: 0 } },
      );
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe('startCallRuntime post-call job', () => {
  function run(withCallerTurn: boolean) {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const runtime = startCallRuntime(
      {
        db,
        router: { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() },
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CA1', customParameters: { direction: 'outbound', personId: '1' } },
    );
    if (withCallerTurn) {
      insertTurn(db, { callId: runtime.ctx.callId, idx: 0, role: 'user', text: 'Hello' });
    }
    runtime.finish();
    return { db, callId: runtime.ctx.callId };
  }

  it('queues a post-call job when the caller spoke', () => {
    const { db, callId } = run(true);
    expect(db.prepare('SELECT call_id, status FROM jobs').all()).toEqual([
      { call_id: callId, status: 'pending' },
    ]);
  });

  it('queues nothing when the caller never spoke', () => {
    const { db } = run(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 0 });
  });
});

describe('startCallRuntime reconnect', () => {
  it('continues the call row of a Twilio call that connects again, with one post-call job', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() };
    let now = new Date('2030-01-01T10:00:00Z');
    const deps = {
      db,
      router,
      clock: () => now,
      send: () => undefined,
      log: () => undefined,
      logError: () => undefined,
    };
    const first = startCallRuntime(deps, {
      callSid: 'CA-same',
      customParameters: { direction: 'inbound', personId: '1', purpose: 'inbound', viewKey: 'b'.repeat(32) },
    });
    insertTurn(db, { callId: first.ctx.callId, idx: 0, role: 'assistant', text: 'Hi' });
    insertTurn(db, { callId: first.ctx.callId, idx: 1, role: 'user', text: 'I need a person' });
    now = new Date('2030-01-01T10:01:00Z');
    first.finish();
    const jobAfterFirst = db.prepare('SELECT run_after FROM jobs').get() as { run_after: string };
    expect(jobAfterFirst.run_after).toBe('2030-01-01T10:02:30.000Z');

    now = new Date('2030-01-01T10:01:30Z');
    const second = startCallRuntime(deps, {
      callSid: 'CA-same',
      customParameters: { direction: 'inbound', personId: '1', purpose: 'no_one_available' },
    });
    expect(second.ctx.callId).toBe(first.ctx.callId);
    expect(db.prepare("SELECT COUNT(*) AS n FROM calls WHERE twilio_sid = 'CA-same'").get()).toEqual({ n: 1 });
    expect(
      db.prepare("SELECT status, ended_at, view_key, person_id FROM calls WHERE twilio_sid = 'CA-same'").get(),
    ).toEqual({ status: 'in_progress', ended_at: null, view_key: 'b'.repeat(32), person_id: 1 });
    expect((db.prepare('SELECT run_after FROM jobs').get() as { run_after: string }).run_after).toBe(
      '2030-01-01T10:03:00.000Z',
    );

    now = new Date('2030-01-01T10:03:00Z');
    second.finish();
    expect(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT duration_s FROM calls WHERE twilio_sid = 'CA-same'").get()).toEqual({ duration_s: 180 });
  });
});

describe('startCallRuntime greeting', () => {
  it('records the welcome greeting as the first assistant turn and publishes it', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() };
    const runtime = startCallRuntime(
      {
        db,
        router,
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      {
        callSid: 'CAG1',
        customParameters: { direction: 'inbound', personId: '1', greeting: 'Hi, this is Wren.' },
      },
    );

    expect(
      db
        .prepare('SELECT idx, role, text FROM turns WHERE call_id = ? ORDER BY idx')
        .all(runtime.ctx.callId),
    ).toEqual([{ idx: 0, role: 'assistant', text: 'Hi, this is Wren.' }]);
    expect(runtime.session.history).toEqual([{ role: 'assistant', content: 'Hi, this is Wren.' }]);
  });

  it('records nothing without a greeting parameter', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const router: ReplyRouter = { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() };
    const runtime = startCallRuntime(
      {
        db,
        router,
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: () => undefined,
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CAG2', customParameters: { direction: 'inbound', personId: '1' } },
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM turns WHERE call_id = ?').get(runtime.ctx.callId)).toEqual({ n: 0 });
  });
});

describe('startCallRuntime hang-up during a reply', () => {
  it('stores the partial reply as interrupted, ends the call once and queues post-call work', async () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const forgetCall = vi.fn<ReplyRouter['forgetCall']>();
    const router: ReplyRouter = {
      stream: (req) =>
        (async function* () {
          await Promise.resolve();
          yield { type: 'meta' as const, provider: 'google', model: 'm', hedged: false, continued: false };
          yield { type: 'text' as const, text: 'Glad you called, ' };
          await new Promise<void>((resolve) => req.signal?.addEventListener('abort', () => resolve()));
        })(),
      forgetCall,
    };
    const sent: OutgoingMessage[] = [];
    const runtime = startCallRuntime(
      {
        db,
        router,
        clock: () => new Date('2030-01-01T10:00:00Z'),
        send: (message) => sent.push(message),
        log: () => undefined,
        logError: () => undefined,
      },
      { callSid: 'CAhang', customParameters: { direction: 'outbound', personId: '1' } },
    );

    const handled = runtime.session.handle(
      JSON.stringify({ type: 'prompt', voicePrompt: 'Hello', lang: 'en-US', last: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    runtime.finish();
    runtime.finish();
    await handled;

    const turns = db
      .prepare('SELECT role, text, interrupted FROM turns WHERE call_id = ? ORDER BY idx')
      .all(runtime.ctx.callId);
    expect(turns).toEqual([
      { role: 'user', text: 'Hello', interrupted: 0 },
      { role: 'assistant', text: 'Glad you called, ', interrupted: 1 },
    ]);
    expect(
      db.prepare('SELECT status FROM calls WHERE id = ?').get(runtime.ctx.callId),
    ).toEqual({ status: 'completed' });
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'postcall' AND call_id = ?")
        .get(runtime.ctx.callId),
    ).toEqual({ n: 1 });
    expect(forgetCall).toHaveBeenCalledTimes(1);
    expect(sent.some((message) => message.type === 'end')).toBe(false);
  });
});

describe('startCallRuntime silence checks', () => {
  it('asks if the caller is still there after the configured silence on voice calls only', () => {
    const pending: number[] = [];
    const setTimer = (_run: () => void, ms: number) => {
      pending.push(ms);
      return () => undefined;
    };
    const build = (customParameters: Record<string, string>) => {
      const db = openDatabase(':memory:');
      seedIfEmpty(db, { now: new Date() });
      const runtime = startCallRuntime(
        {
          db,
          router: { stream: vi.fn<ReplyRouter['stream']>(), forgetCall: vi.fn() },
          clock: () => new Date('2030-01-01T10:00:00Z'),
          send: () => undefined,
          log: () => undefined,
          logError: () => undefined,
          limits: { wrapUpS: 0, maxS: 0, guestWrapUpS: 0, guestMaxS: 0 },
          silencePromptS: 10,
          setTimer,
        },
        { callSid: 'CAs', customParameters },
      );
      runtime.session.recordGreeting('Hi there.');
    };

    build({ direction: 'inbound', personId: '1' });
    expect(pending).toHaveLength(1);
    expect(pending[0]).toBeGreaterThanOrEqual(10_000);

    pending.length = 0;
    build({ direction: 'text' });
    expect(pending).toEqual([]);
  });
});
