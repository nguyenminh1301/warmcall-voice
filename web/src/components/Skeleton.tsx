import type { CSSProperties } from 'react';
import { cx } from './cx';
import './app/app-pages.css';

/** A pulsing rounded block that stands in for content while it loads. Hidden from assistive technology. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cx('wc-skeleton', className)} style={style} aria-hidden="true" />;
}
