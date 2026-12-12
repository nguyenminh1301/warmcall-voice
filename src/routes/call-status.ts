import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { insertAlert } from '../db/calls.js';
import type { Database } from '../db/database.js';
import {
  getScheduledCall,
  markResult,
  recordLastStatus,
  rescheduleRetry,
  findScheduledCallBySid,
} from '../db/schedule.js';
import { verifyTwilioWebhook } from '../twilio/signature.js';

export interface CallStatusDeps {
  config: Config;
  db: Database;
  clock?: () => Date;
}

const RETRYABLE = new Set(['no-answer', 'busy', 'failed', 'voicemail']);
const FINISHED = new Set(['completed', 'no-answer', 'busy', 'failed', 'canceled']);

/**
 * `POST /twilio/status?scheduledCallId=N`: Twilio call progress callbacks for
 * outbound calls. Updates the scheduled call, retries unanswered calls and
 * raises one "unreachable" alert when the retries run out.
 */
export function registerCallStatusRoute(app: FastifyInstance, deps: CallStatusDeps): void {
  const { config, db } = deps;
  const clock = deps.clock ?? (() => new Date());

  app.post(
    '/twilio/status',
    { preHandler: verifyTwilioWebhook(config) },
    async (request, reply) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      const query = (request.query ?? {}) as Record<string, unknown>;
      const callSid = typeof body.CallSid === 'string' ? body.CallSid : undefined;
      const callStatus = typeof body.CallStatus === 'string' ? body.CallStatus : undefined;
      const idParam = typeof query.scheduledCallId === 'string' ? Number(query.scheduledCallId) : NaN;

      const scheduled = Number.isInteger(idParam)
        ? getScheduledCall(db, idParam)
        : callSid
          ? findScheduledCallBySid(db, callSid)
          : undefined;
      if (!scheduled || !callStatus) {
        return reply.code(204).send();
      }
      // A callback from an earlier attempt must not change a newer attempt.
      if (scheduled.twilioSid !== null && callSid !== scheduled.twilioSid) {
        return reply.code(204).send();
      }

      const now = clock();
      // The call connected but only to an answering machine: it counts as unanswered.
      const reachedVoicemail = scheduled.lastStatus === 'voicemail';
      const outcome = reachedVoicemail && callStatus === 'completed' ? 'voicemail' : callStatus;
      if (callSid && FINISHED.has(callStatus)) {
        const duration = Number(body.CallDuration);
        db.prepare('UPDATE calls SET status = ?, duration_s = COALESCE(?, duration_s) WHERE twilio_sid = ?').run(
          callStatus,
          Number.isFinite(duration) && body.CallDuration !== undefined ? duration : null,
          callSid,
        );
      }

      if (scheduled.status !== 'placed') {
        return reply.code(204).send();
      }

      if (RETRYABLE.has(outcome)) {
        if (scheduled.attempts <= config.OUTBOUND_MAX_RETRIES) {
          const dueAt = new Date(now.getTime() + config.OUTBOUND_RETRY_DELAY_S * 1000);
          rescheduleRetry(db, scheduled.id, dueAt, outcome);
          request.log.info(
            { scheduledCallId: scheduled.id, attempts: scheduled.attempts, callStatus: outcome },
            'call.retry_scheduled',
          );
        } else {
          markResult(db, scheduled.id, 'failed', outcome);
          insertAlert(db, {
            personId: scheduled.personId,
            level: 'attention',
            reason: `Unreachable after ${scheduled.attempts} attempts`,
            quote: '',
            createdAt: now,
          });
          request.log.warn(
            { scheduledCallId: scheduled.id, attempts: scheduled.attempts },
            'call.unreachable',
          );
        }
      } else if (callStatus === 'completed') {
        markResult(db, scheduled.id, 'done', 'completed');
      } else if (callStatus === 'canceled') {
        markResult(db, scheduled.id, 'cancelled', 'canceled');
      } else if (!reachedVoicemail) {
        recordLastStatus(db, scheduled.id, callStatus);
      }
      return reply.code(204).send();
    },
  );
}
