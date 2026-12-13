import type { ReactNode } from 'react';
import { cx } from '../cx';
import './app-pages.css';

interface PanelProps {
  title: string;
  /** Small grey count beside the title. */
  count?: ReactNode;
  /** Link or control at the right of the heading row. */
  action?: ReactNode;
  /** Pads the body. Leave off for tables and row lists that run edge to edge. */
  padded?: boolean;
  className?: string;
  children: ReactNode;
}

/** A bordered section with a heading row, as used throughout the care app. */
export function Panel({ title, count, action, padded = false, className, children }: PanelProps) {
  return (
    <section className={cx('ap-panel', className)} aria-label={title}>
      <div className="ap-panel-head" style={padded ? { padding: '20px 20px 0' } : undefined}>
        <h2>{title}</h2>
        {count !== undefined && <span className="ap-count">{count}</span>}
        {action !== undefined && <span className="ap-panel-action" style={{ marginLeft: 'auto', fontSize: 13 }}>{action}</span>}
      </div>
      {padded ? <div style={{ padding: '12px 20px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div> : children}
    </section>
  );
}
