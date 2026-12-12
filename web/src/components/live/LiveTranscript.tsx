import { useEffect, useRef } from 'react';
import type { ToolItem, TurnItem } from '@shared/api-types';
import { LatencyBar } from '../LatencyBar';
import { StatusPill } from '../StatusPill';
import { ToolEvent } from '../ToolEvent';
import { TranscriptTurn } from '../TranscriptTurn';
import { buildTimeline, describeTool, formatTimeOfDay, splitHeard } from '../../pages/live/format';
import './live.css';

interface LiveTranscriptProps {
  turns: TurnItem[];
  tools: ToolItem[];
  /** Label for the person on the line, for example "Margaret" or "You". */
  callerLabel: string;
  /** Keep the newest line in view while the call is live. */
  follow?: boolean;
  /** Show per-reply latency, provider and hedge or fallback badges. */
  showLatency?: boolean;
  /** Show one plain-language line per tool; the public guest view turns it off. */
  showTools?: boolean;
}

/** Latency under the agent bubble: time to first word, the rest of the reply, provider and badges. */
export function ReplyLatency({ turn }: { turn: TurnItem }) {
  const ttft = turn.ttftMs;
  if (ttft === null) return null;
  const total = turn.totalMs ?? ttft;
  const rest = Math.max(0, total - ttft);
  const source = [turn.provider, turn.model].filter((part): part is string => part !== null && part !== '').join(' · ');
  return (
    <div className="live-latency">
      <LatencyBar
        segments={[
          { label: 'First word', ms: ttft, color: 'var(--ink)' },
          ...(rest > 0 ? [{ label: 'Rest of reply', ms: rest, color: 'var(--chart-track)' }] : []),
        ]}
      />
      <span className="live-latency-text">
        {ttft} ms to first word{source !== '' && ` · ${source}`}
      </span>
      {turn.hedged && <StatusPill tone="info" dot={false}>Hedged</StatusPill>}
      {turn.fallback && <StatusPill tone="warning" dot={false}>Fallback</StatusPill>}
    </div>
  );
}

export function LiveTranscript({ turns, tools, callerLabel, follow = false, showLatency = true, showTools = true }: LiveTranscriptProps) {
  const end = useRef<HTMLDivElement | null>(null);
  const timeline = buildTimeline(turns, showTools ? tools : []).filter(
    (entry) => entry.kind === 'tool' || entry.turn.text.trim() !== '',
  );
  const count = timeline.length;

  useEffect(() => {
    if (follow && count > 0) end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [follow, count]);

  if (timeline.length === 0) {
    return <p className="live-transcript-empty">Nothing has been said yet. Lines appear here as they happen.</p>;
  }

  return (
    <div className="live-transcript" role="log" aria-live="polite" aria-label="Call transcript">
      {timeline.map((entry) => {
        if (entry.kind === 'tool') {
          return (
            <div key={`tool-${String(entry.index)}`} className="live-tool">
              <ToolEvent time={formatTimeOfDay(entry.tool.at)}>{describeTool(entry.tool)}</ToolEvent>
            </div>
          );
        }
        const turn = entry.turn;
        const agent = turn.role === 'agent';
        const { heard, unheard } = splitHeard(turn);
        return (
          <TranscriptTurn
            key={`turn-${String(turn.idx)}-${turn.role}`}
            role={turn.role}
            speaker={agent ? 'Wren' : callerLabel}
            time={formatTimeOfDay(turn.at)}
            interrupted={turn.interrupted}
            footer={agent && showLatency ? <ReplyLatency turn={turn} /> : undefined}
          >
            {heard}
            {unheard !== '' && (
              <s className="live-unheard" aria-label="not heard, interrupted">
                {unheard}
              </s>
            )}
          </TranscriptTurn>
        );
      })}
      <div ref={end} />
    </div>
  );
}
