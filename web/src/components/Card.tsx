import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  /** Right-aligned content in the heading row. */
  action?: ReactNode;
}

export function Card({ title, action, className, children, ...rest }: CardProps) {
  return (
    <section className={cx('wc-card', className)} {...rest}>
      {(title !== undefined || action !== undefined) && (
        <h2 className="wc-card-h" style={{ margin: '0 0 12px' }}>
          {title}
          {action !== undefined && <span style={{ marginLeft: 'auto', fontWeight: 400 }}>{action}</span>}
        </h2>
      )}
      {children}
    </section>
  );
}
