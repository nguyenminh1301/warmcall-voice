import type { ReactNode } from 'react';
import { cx } from './cx';

interface TranscriptTurnProps {
  speaker: string;
  /** `agent` renders the dark bubble on the right, `caller` the light bubble on the left. */
  role: 'agent' | 'caller';
  time?: string;
  interrupted?: boolean;
  children: ReactNode;
  /** Slot under the bubble, for example a LatencyBar. */
  footer?: ReactNode;
}

export function TranscriptTurn({ speaker, role, time, interrupted, children, footer }: TranscriptTurnProps) {
  const self = role === 'agent';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: self ? 'flex-end' : 'flex-start' }}>
      <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
        {speaker}
        {time !== undefined && ` · ${time}`}
        {interrupted === true && ' · interrupted'}
      </span>
      <div className={cx('wc-bubble', self ? 'wc-bubble-self' : 'wc-bubble-caller')}>{children}</div>
      {footer}
    </div>
  );
}
