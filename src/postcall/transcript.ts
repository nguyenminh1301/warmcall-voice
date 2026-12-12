import type { Database } from '../db/database.js';

export const WITHHELD_ANSWER = '(identity answer withheld)';

export interface Transcript {
  lines: string[];
  userTurns: number;
}

interface TurnRow {
  idx: number;
  role: 'user' | 'assistant';
  text: string;
  spoken_text: string | null;
  interrupted: number;
  created_at: string;
}

/**
 * Builds the "Caller: ..." / "Wren: ..." lines of a call from its stored turns.
 * An interrupted reply is shown as far as the caller heard it. The caller's
 * answer to the identity question is replaced by a placeholder: the user turn
 * that was the latest one when `verify_identity` ran.
 */
export function buildTranscript(db: Database, callId: number): Transcript {
  const turns = db
    .prepare<[number], TurnRow>(
      'SELECT idx, role, text, spoken_text, interrupted, created_at FROM turns WHERE call_id = ? ORDER BY idx',
    )
    .all(callId);
  const verifyTimes = db
    .prepare<[number], { created_at: string }>(
      "SELECT created_at FROM tool_events WHERE call_id = ? AND name = 'verify_identity'",
    )
    .all(callId)
    .map((row) => row.created_at);

  const withheld = new Set<number>();
  for (const at of verifyTimes) {
    let latest: TurnRow | undefined;
    for (const turn of turns) {
      if (turn.role === 'user' && turn.created_at <= at) latest = turn;
    }
    if (latest) withheld.add(latest.idx);
  }

  let userTurns = 0;
  const lines = turns.map((turn) => {
    if (turn.role === 'user') {
      userTurns += 1;
      return `Caller: ${withheld.has(turn.idx) ? WITHHELD_ANSWER : turn.text}`;
    }
    const heard = turn.interrupted === 1 && turn.spoken_text !== null ? turn.spoken_text : turn.text;
    return `Wren: ${heard}`;
  });
  return { lines, userTurns };
}
