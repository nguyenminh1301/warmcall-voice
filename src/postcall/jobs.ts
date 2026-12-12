import type { Database } from '../db/database.js';
import { getMemory, getPerson } from '../db/people.js';
import type { ReplyRouter } from '../llm/router/router.js';
import type { TaskClass } from '../llm/router/types.js';
import { applyPostCall } from './apply.js';
import { extractPostCall } from './extraction.js';
import { buildTranscript } from './transcript.js';

export const MAX_ATTEMPTS = 4;
/** Wait before the next attempt, indexed by the number of attempts already made minus one. */
export const BACKOFF_MINUTES = [1, 5, 15] as const;
export const STALE_RUNNING_MS = 10 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/**
 * How long after a call ends its post-call job waits. A call that reconnects within this
 * time (for example back to the agent after an unanswered handoff) is processed once, as a whole.
 */
export const POSTCALL_DELAY_MS = 90 * 1000;

export interface JobDeps {
  db: Database;
  router: ReplyRouter;
  now: () => Date;
  log: (event: string, data?: Record<string, unknown>) => void;
  /** Forces the task class for every job; scenarios use `dev` to stay on free models. */
  taskClass?: TaskClass;
}

/**
 * Queues the post-call job for a call, due `delayMs` (default `POSTCALL_DELAY_MS`) after `now`. Does nothing when
 * the caller never spoke (the call rang out or ended at the greeting). When the job is still
 * waiting (the call ended before and came back) it is pushed back to the new due time instead.
 * Returns true only when a job was created.
 */
export function enqueuePostCall(
  db: Database,
  callId: number,
  now: Date,
  delayMs: number = POSTCALL_DELAY_MS,
): boolean {
  const spoke = db
    .prepare<[number], { n: number }>(
      "SELECT COUNT(*) AS n FROM turns WHERE call_id = ? AND role = 'user'",
    )
    .get(callId);
  if (!spoke || spoke.n === 0) return false;
  const stamp = now.toISOString();
  const dueAt = new Date(now.getTime() + delayMs).toISOString();
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO jobs (type, call_id, status, attempts, run_after, created_at, updated_at)
       VALUES ('postcall', ?, 'pending', 0, ?, ?, ?)`,
    )
    .run(callId, dueAt, stamp, stamp);
  if (result.changes === 0) rearmPostCall(db, callId, now, delayMs);
  return result.changes > 0;
}

/** Pushes a waiting post-call job back by the delay; a job that already started is left alone. */
export function rearmPostCall(
  db: Database,
  callId: number,
  now: Date,
  delayMs: number = POSTCALL_DELAY_MS,
): void {
  db.prepare(
    "UPDATE jobs SET run_after = ?, updated_at = ? WHERE call_id = ? AND type = 'postcall' AND status = 'pending' AND attempts = 0",
  ).run(new Date(now.getTime() + delayMs).toISOString(), now.toISOString(), callId);
}

/** Puts jobs that were left `running` by a crashed process back in the queue. */
export function recoverStaleJobs(db: Database, now: Date): number {
  const cutoff = new Date(now.getTime() - STALE_RUNNING_MS).toISOString();
  return db
    .prepare(
      "UPDATE jobs SET status = 'pending', updated_at = ? WHERE status = 'running' AND updated_at < ?",
    )
    .run(now.toISOString(), cutoff).changes;
}

interface JobRow {
  id: number;
  call_id: number;
  attempts: number;
}

async function runJob(deps: JobDeps, job: JobRow): Promise<void> {
  const { db, router } = deps;
  const call = db
    .prepare<[number], { person_id: number | null; direction: string; channel: string }>(
      'SELECT person_id, direction, channel FROM calls WHERE id = ?',
    )
    .get(job.call_id);
  if (!call) throw new Error('call not found');
  const transcript = buildTranscript(db, job.call_id);
  const person = call.person_id === null ? undefined : getPerson(db, call.person_id);
  const memory = person ? getMemory(db, person.id) : undefined;
  // Free models for the text fake (scenarios, development); real calls use the post-call class.
  const taskClass: TaskClass =
    deps.taskClass ?? (call.channel === 'text' || call.direction === 'text' ? 'dev' : 'postcall');
  try {
    const result = await extractPostCall(
      { router, taskClass, callId: job.call_id },
      {
        transcript: transcript.lines,
        ...(person ? { person: { preferredName: person.preferredName, type: person.type } } : {}),
        memory,
      },
    );
    applyPostCall(db, job.call_id, result, deps.now());
  } finally {
    router.forgetCall(String(job.call_id));
  }
}

/** Runs up to `limit` due jobs one after another. Returns how many were processed. */
export async function runDueJobs(deps: JobDeps, limit = 3): Promise<number> {
  const { db } = deps;
  const due = db
    .prepare<[string, number], JobRow>(
      `SELECT id, call_id, attempts FROM jobs
       WHERE status = 'pending' AND run_after <= ? ORDER BY run_after, id LIMIT ?`,
    )
    .all(deps.now().toISOString(), limit);
  let processed = 0;
  for (const job of due) {
    const claimed = db
      .prepare("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'pending'")
      .run(deps.now().toISOString(), job.id);
    if (claimed.changes === 0) continue;
    processed += 1;
    try {
      await runJob(deps, job);
      db.prepare("UPDATE jobs SET status = 'done', last_error = NULL, updated_at = ? WHERE id = ?").run(
        deps.now().toISOString(),
        job.id,
      );
      deps.log('postcall.done', { jobId: job.id, callId: job.call_id });
    } catch (error) {
      const attempts = job.attempts + 1;
      const now = deps.now();
      const failed = attempts >= MAX_ATTEMPTS;
      const wait = BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1] ?? 15;
      db.prepare(
        'UPDATE jobs SET status = ?, attempts = ?, last_error = ?, run_after = ?, updated_at = ? WHERE id = ?',
      ).run(
        failed ? 'failed' : 'pending',
        attempts,
        (error instanceof Error ? error.message : String(error)).slice(0, 500),
        new Date(now.getTime() + wait * MINUTE_MS).toISOString(),
        now.toISOString(),
        job.id,
      );
      deps.log(failed ? 'postcall.failed' : 'postcall.retry', {
        jobId: job.id,
        callId: job.call_id,
        attempts,
      });
    }
  }
  return processed;
}

/** Polls for due jobs; runs never overlap. Returns a function that stops the worker. */
export function startJobWorker(deps: JobDeps, intervalMs = 5000): () => void {
  recoverStaleJobs(deps.db, deps.now());
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    runDueJobs(deps)
      .catch((error: unknown) => {
        deps.log('postcall.worker_error', {
          message: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        running = false;
      });
  };
  const handle = setInterval(tick, intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}
