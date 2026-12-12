import type { ReactNode } from 'react';

export type BannerTone = 'info' | 'warning' | 'danger' | 'success';

const TONES: Record<BannerTone, { background: string; color: string }> = {
  info: { background: 'var(--info-soft)', color: 'var(--info)' },
  warning: { background: 'var(--warning-soft)', color: 'var(--warning)' },
  danger: { background: 'var(--danger-soft)', color: 'var(--danger)' },
  success: { background: 'var(--success-soft)', color: 'var(--success)' },
};

interface BannerProps {
  tone?: BannerTone;
  children: ReactNode;
}

export function Banner({ tone = 'info', children }: BannerProps) {
  return (
    <div className="wc-banner" role={tone === 'danger' ? 'alert' : 'status'} style={TONES[tone]}>
      <div>{children}</div>
    </div>
  );
}
