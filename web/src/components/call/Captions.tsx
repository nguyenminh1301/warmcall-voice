import { useEffect, useRef } from 'react';
import type { TurnItem } from '@shared/api-types';
import { splitHeard } from '../../pages/live/format';
import './call.css';

interface CaptionsProps {
  turns: TurnItem[];
  /** Label for the agent's lines. */
  agentLabel?: string;
  /** Keep the newest line in view while the call is live. */
  follow: boolean;
  /** Shown while there are no lines yet. */
  empty: string;
  /** Hidden panel when the caller turned captions off; the log stays for screen readers. */
  visible: boolean;
}

/** Live captions: Wren on the left, the caller on the right. The newest line slides up but is never invisible. */
export function Captions({ turns, agentLabel = 'Wren', follow, empty, visible }: CaptionsProps) {
  const end = useRef<HTMLDivElement | null>(null);
  const lines = turns
    .map((turn) => {
      const agent = turn.role === 'agent';
      const { heard } = splitHeard(turn);
      return { turn, agent, text: agent ? heard : turn.text };
    })
    .filter((line) => line.text.trim() !== '');

  useEffect(() => {
    if (follow && visible) end.current?.scrollIntoView({ block: 'nearest' });
  }, [follow, visible, lines.length]);

  if (!visible) return <p className="m-0 text-center text-sm text-muted">Captions are off.</p>;

  return (
    <div className="rounded-[20px] border border-line bg-white p-4 md:p-5">
      {lines.length === 0 ? (
        <p className="m-0 text-muted">{empty}</p>
      ) : (
        <div role="log" aria-live="polite" aria-label="Live captions" className="call-captions-list flex flex-col gap-3">
          {lines.map((line) => (
            <div
              key={`${String(line.turn.idx)}-${line.turn.role}`}
              className={`call-line max-w-[85%] px-4 py-3 text-base leading-[25px] md:max-w-[78%] ${
                line.agent
                  ? 'rounded-[4px_16px_16px_16px] bg-cream text-ink'
                  : 'ml-auto rounded-[16px_4px_16px_16px] bg-ink text-white'
              }`}
            >
              <span className="mb-0.5 block text-xs opacity-80">{line.agent ? agentLabel : 'You'}</span>
              {line.text}
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
    </div>
  );
}
