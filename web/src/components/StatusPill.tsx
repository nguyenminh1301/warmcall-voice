import type { ReactNode } from 'react';
import { cx } from './cx';

export type PillTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'live';

interface StatusPillProps {
  tone?: PillTone;
  /** Shows the leading dot. */
  dot?: boolean;
  children: ReactNode;
}

export function StatusPill({ tone = 'neutral', dot = true, children }: StatusPillProps) {
  return (
    <span className={cx('wc-pill', dot && 'wc-pill-dot', tone !== 'neutral' && `wc-pill-${tone}`)}>
      {children}
    </span>
  );
}
