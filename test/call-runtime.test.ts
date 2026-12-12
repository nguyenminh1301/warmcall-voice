import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import type { ReplyRouter } from '../src/llm/router/router.js';
import { startCallRuntime } from '../src/relay/call-runtime.js';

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
