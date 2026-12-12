import { describe, expect, it, vi } from 'vitest';
import { createCall, endCall, insertToolEvent, insertTurn } from '../src/db/calls.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import type { RouteRequest, RouterEvent } from '../src/llm/router/types.js';
import {
  enqueuePostCall,
  recoverStaleJobs,
  runDueJobs,
  startJobWorker,
} from '../src/postcall/jobs.js';
import { buildTranscript } from '../src/postcall/transcript.js';
import { VALID } from './postcall-fixtures.js';

const T0 = new Date('2030-06-10T15:00:00Z');
const minutes = (n: number): Date => new Date(T0.getTime() + n * 60_000);

function setup(direction: 'text' | 'outbound' = 'text', channel: 'voice' | 'text' = 'voice') {
  const db = openDatabase(':memory:');
  seedIfEmpty(db, { now: T0 });
  const callId = createCall(db, { personId: 1, direction, channel, startedAt: T0 });
  insertTurn(db, { callId, idx: 0, role: 'assistant', text: 'Hello Margaret.', createdAt: T0 });
  insertTurn(db, { callId, idx: 1, role: 'user', text: 'Hi there', createdAt: minutes(0) });
  endCall(db, callId, { endedAt: T0, status: 'completed' });
  return { db, callId };
}

function router(replies: (string | Error)[]) {
  const requests: RouteRequest[] = [];
  const forgetCall = vi.fn();
  const stream = vi.fn(async function* (req: RouteRequest): AsyncGenerator<RouterEvent> {
    await Promise.resolve();
    requests.push(req);
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    yield { type: 'text', text: reply ?? '' };
  });
  const r: ReplyRouter = { stream, forgetCall };
  return { router: r, requests, forgetCall };
}

const job = (db: Database, callId: number) =>
  db
    .prepare<[number], { status: string; attempts: number; run_after: string; last_error: string | null }>(
      'SELECT status, attempts, run_after, last_error FROM jobs WHERE call_id = ?',
    )
    .get(callId);

describe('enqueuePostCall', () => {
  it('creates one job per call', () => {
    const { db, callId } = setup();
    expect(enqueuePostCall(db, callId, T0)).toBe(true);
    expect(enqueuePostCall(db, callId, T0)).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 1 });
  });

  it('makes the job due 90 seconds after the call ended', () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0);
    expect(job(db, callId)?.run_after).toBe(new Date(T0.getTime() + 90_000).toISOString());
  });

  it('pushes a waiting job back when the same call ends again', () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0);
    const later = new Date(T0.getTime() + 60_000);
    expect(enqueuePostCall(db, callId, later)).toBe(false);
    expect(job(db, callId)?.run_after).toBe(new Date(later.getTime() + 90_000).toISOString());
    expect(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 1 });
  });

  it('does not touch a job that already ran', () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0, 0);
    db.prepare("UPDATE jobs SET status = 'done'").run();
    enqueuePostCall(db, callId, minutes(5));
    expect(job(db, callId)?.run_after).toBe(T0.toISOString());
  });

  it('creates no job for a call without caller turns', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: T0 });
    const callId = createCall(db, { personId: 1, direction: 'outbound', startedAt: T0 });
    insertTurn(db, { callId, idx: 0, role: 'assistant', text: 'Hello?' });
    expect(enqueuePostCall(db, callId, T0)).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 0 });
  });
});

describe('runDueJobs', () => {
  it('extracts, applies and marks the job done using the dev class for text calls', async () => {
    const { db, callId } = setup('text');
    enqueuePostCall(db, callId, T0, 0);
    const { router: r, requests, forgetCall } = router([JSON.stringify(VALID)]);
    const processed = await runDueJobs({ db, router: r, now: () => T0, log: () => undefined });
    expect(processed).toBe(1);
    expect(job(db, callId)?.status).toBe('done');
    expect(requests[0]?.taskClass).toBe('dev');
    expect(forgetCall).toHaveBeenCalledWith(String(callId));
    expect(db.prepare('SELECT summary FROM calls WHERE id = ?').get(callId)).toEqual({
      summary: VALID.coordinatorSummary,
    });
  });

  it('uses the postcall class for real calls', async () => {
    const { db, callId } = setup('outbound');
    enqueuePostCall(db, callId, T0, 0);
    const { router: r, requests } = router([JSON.stringify(VALID)]);
    await runDueJobs({ db, router: r, now: () => T0, log: () => undefined });
    expect(requests[0]?.taskClass).toBe('postcall');
  });

  it('keeps a text session that simulates an outbound call on free models', async () => {
    const { db, callId } = setup('outbound', 'text');
    enqueuePostCall(db, callId, T0, 0);
    const { router: r, requests } = router([JSON.stringify(VALID)]);
    await runDueJobs({ db, router: r, now: () => T0, log: () => undefined });
    expect(requests[0]?.taskClass).toBe('dev');
  });

  it('retries with backoff of 1, 5 and 15 minutes, then fails after 4 attempts', async () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0, 0);
    const { router: r } = router(['not json at all']);
    let now = T0;
    const deps = { db, router: r, now: () => now, log: () => undefined };
    for (const [attempts, wait] of [
      [1, 1],
      [2, 5],
      [3, 15],
    ] as const) {
      await runDueJobs(deps);
      const row = job(db, callId);
      expect(row?.status).toBe('pending');
      expect(row?.attempts).toBe(attempts);
      expect(row?.run_after).toBe(new Date(now.getTime() + wait * 60_000).toISOString());
      // Not due yet: nothing runs.
      expect(await runDueJobs(deps)).toBe(0);
      now = new Date(now.getTime() + wait * 60_000);
    }
    await runDueJobs(deps);
    const last = job(db, callId);
    expect(last?.status).toBe('failed');
    expect(last?.attempts).toBe(4);
    expect(last?.last_error).toContain('invalid');
    expect(await runDueJobs(deps)).toBe(0);
  });

  it('survives a router failure and records only the message', async () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0, 0);
    const { router: r } = router([new Error('provider down')]);
    await runDueJobs({ db, router: r, now: () => T0, log: () => undefined });
    expect(job(db, callId)).toMatchObject({ status: 'pending', attempts: 1, last_error: 'provider down' });
  });
});

describe('recoverStaleJobs', () => {
  it('resets jobs running for over 10 minutes', () => {
    const { db, callId } = setup();
    enqueuePostCall(db, callId, T0, 0);
    db.prepare("UPDATE jobs SET status = 'running', updated_at = ?").run(T0.toISOString());
    expect(recoverStaleJobs(db, minutes(5))).toBe(0);
    expect(job(db, callId)?.status).toBe('running');
    expect(recoverStaleJobs(db, minutes(11))).toBe(1);
    expect(job(db, callId)?.status).toBe('pending');
  });
});

describe('startJobWorker', () => {
  it('does not start a run while the previous one is still going', async () => {
    vi.useFakeTimers();
    try {
      const { db, callId } = setup();
      enqueuePostCall(db, callId, T0, 0);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const stream = vi.fn(async function* (): AsyncGenerator<RouterEvent> {
        await gate;
        yield { type: 'text', text: JSON.stringify(VALID) };
      });
      const r: ReplyRouter = { stream, forgetCall: vi.fn() };
      const stop = startJobWorker({ db, router: r, now: () => T0, log: () => undefined }, 1000);
      await vi.advanceTimersByTimeAsync(5000);
      expect(stream).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(1000);
      stop();
      expect(job(db, callId)?.status).toBe('done');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('buildTranscript', () => {
  it('uses heard text for interrupted turns and counts caller turns', () => {
    const { db, callId } = setup();
    insertTurn(db, {
      callId,
      idx: 2,
      role: 'assistant',
      text: 'A very long answer about everything',
      spokenText: 'A very long',
      interrupted: true,
    });
    const t = buildTranscript(db, callId);
    expect(t.lines).toEqual(['Wren: Hello Margaret.', 'Caller: Hi there', 'Wren: A very long']);
    expect(t.userTurns).toBe(1);
  });

  it('withholds the caller answer given right before verify_identity', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: T0 });
    const callId = createCall(db, { personId: 1, direction: 'inbound', startedAt: T0 });
    insertTurn(db, { callId, idx: 0, role: 'user', text: "It's Margaret", createdAt: minutes(0) });
    insertTurn(db, { callId, idx: 1, role: 'assistant', text: 'What year were you born?', createdAt: minutes(1) });
    insertTurn(db, { callId, idx: 2, role: 'user', text: 'I was born in 1945', createdAt: minutes(2) });
    insertToolEvent(db, {
      callId,
      name: 'verify_identity',
      input: { answer: '[redacted]' },
      output: { verified: true },
      createdAt: minutes(2),
    });
    insertTurn(db, { callId, idx: 3, role: 'assistant', text: 'Thank you.', createdAt: minutes(3) });
    insertTurn(db, { callId, idx: 4, role: 'user', text: 'My knee hurts', createdAt: minutes(4) });
    const t = buildTranscript(db, callId);
    expect(t.lines).toEqual([
      "Caller: It's Margaret",
      'Wren: What year were you born?',
      'Caller: (identity answer withheld)',
      'Wren: Thank you.',
      'Caller: My knee hurts',
    ]);
  });
});
