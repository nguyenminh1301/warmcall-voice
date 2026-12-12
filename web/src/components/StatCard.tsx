import type { ReactNode } from 'react';

interface StatCardProps {
  label: string;
  value: ReactNode;
  /** One-line caption saying what the number measures. */
  caption: string;
}

export function StatCard({ label, value, caption }: StatCardProps) {
  return (
    <div className="wc-stat">
      <span className="wc-stat-l">{label}</span>
      <span className="wc-stat-v">{value}</span>
      <span className="wc-stat-s">{caption}</span>
    </div>
  );
}
