import type { ReactNode } from 'react';
import './app-pages.css';

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  /** Right-aligned buttons or controls. */
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="ap-head">
      <div className="ap-head-text">
        <h1 className="ap-title">{title}</h1>
        {subtitle !== undefined && <p className="ap-sub">{subtitle}</p>}
      </div>
      {actions !== undefined && <div className="ap-actions">{actions}</div>}
    </div>
  );
}
