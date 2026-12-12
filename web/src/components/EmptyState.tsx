import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className="wc-empty">
      <strong style={{ fontWeight: 500, color: 'var(--ink)' }}>{title}</strong>
      {children !== undefined && <span>{children}</span>}
      {action}
    </div>
  );
}
