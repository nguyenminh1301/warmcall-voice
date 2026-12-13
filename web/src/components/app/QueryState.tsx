import type { CSSProperties, ReactNode } from 'react';
import type { UseApiResult } from '../../api/client';
import { Banner } from '../Banner';
import { Button } from '../Button';
import { cx } from '../cx';
import { Skeleton } from '../Skeleton';
import './app-pages.css';

interface QueryStateProps<T> {
  query: UseApiResult<T>;
  /** What is being loaded, for the loading and error messages: "residents". */
  what: string;
  /** Placeholder shaped like the finished page. A generic header and three rows are used when omitted. */
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}

/** Announces a loading state to assistive technology and shows the placeholder to everyone else. */
export function LoadingRegion({ what, children }: { what: string; children?: ReactNode }) {
  return (
    <div className="ap-state-loading" role="status" aria-busy="true">
      <span className="sr-only">Loading {what}…</span>
      <div aria-hidden="true">{children ?? <GenericSkeleton />}</div>
    </div>
  );
}

/** Shows a skeleton, an error banner with a retry button, or the page body once data has arrived. */
export function QueryState<T>({ query, what, skeleton, children }: QueryStateProps<T>) {
  const { data, error, reload } = query;
  if (data !== undefined) return <>{children(data)}</>;
  if (error !== undefined) {
    return (
      <div className="ap-state" style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
        <Banner tone="danger">Could not load {what}. {error.message}</Banner>
        <Button
          onClick={() => {
            reload();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  return <LoadingRegion what={what}>{skeleton}</LoadingRegion>;
}

/* ---------- Skeleton building blocks, shaped like the care-app pages ---------- */

function Bar({ width, height = 14, className, style }: { width?: number | string; height?: number; className?: string; style?: CSSProperties }) {
  return <Skeleton className={className} style={{ width: width ?? '100%', height, ...style }} />;
}

/** A title line and a subtitle line, like PageHeader. */
export function SkeletonHeader() {
  return (
    <div className="ap-skel-stack">
      <Bar width="min(260px, 60%)" height={30} />
      <Bar width="min(420px, 85%)" height={14} />
    </div>
  );
}

/** Stat tiles in the same grid as the real ones. */
export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <div className="ap-stats">
      {Array.from({ length: count }, (_, index) => (
        <div className="ap-skel-tile" key={index}>
          <Bar width="50%" height={12} />
          <Bar width="70%" height={28} />
          <Bar width="90%" height={12} />
        </div>
      ))}
    </div>
  );
}

/** A row with a round avatar and two text lines. */
export function SkeletonPersonRow() {
  return (
    <div className="ap-skel-row">
      <Bar width={32} height={32} style={{ borderRadius: 999 }} />
      <div className="ap-skel-stack ap-skel-grow" style={{ gap: 6 }}>
        <Bar width="55%" height={14} />
        <Bar width="35%" height={12} />
      </div>
      <Bar width={64} height={22} style={{ borderRadius: 999 }} />
    </div>
  );
}

/** A bordered card with a heading bar and a few rows. */
export function SkeletonPanel({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx('ap-panel', className)}>
      <div className="ap-panel-head">
        <Bar width={120} height={16} />
      </div>
      <div className="ap-skel-panel-body">
        {Array.from({ length: rows }, (_, index) => (
          <SkeletonPersonRow key={index} />
        ))}
      </div>
    </div>
  );
}

/** A row of chip placeholders. */
export function SkeletonFilters({ count = 3 }: { count?: number }) {
  return (
    <div className="ap-skel-chips">
      {Array.from({ length: count }, (_, index) => (
        <Bar key={index} width={index === 0 ? 64 : 112} height={40} style={{ borderRadius: 999, flex: 'none' }} />
      ))}
    </div>
  );
}

/** A card holding table-like rows. */
export function SkeletonTable({ rows = 6 }: { rows?: number }) {
  return (
    <div className="ap-panel">
      <div className="ap-panel-head">
        <Bar width={140} height={16} />
      </div>
      <div className="ap-skel-panel-body">
        {Array.from({ length: rows }, (_, index) => (
          <SkeletonPersonRow key={index} />
        ))}
      </div>
    </div>
  );
}

/** Header, filter chips and a table of rows, for list pages. */
export function ListSkeleton({ rows = 6, filters = 3 }: { rows?: number; filters?: number }) {
  return (
    <div className="ap-skel">
      <SkeletonHeader />
      <SkeletonFilters count={filters} />
      <SkeletonTable rows={rows} />
    </div>
  );
}

/** Header and two panels, for detail pages. */
export function DetailSkeleton() {
  return (
    <div className="ap-skel">
      <SkeletonHeader />
      <div className="ap-flex" style={{ alignItems: 'flex-start' }}>
        <SkeletonPanel rows={4} className="ap-col-3" />
        <SkeletonPanel rows={3} className="ap-col-2" />
      </div>
    </div>
  );
}

/** Five stat tiles, three cards and table rows, like the Today page. */
export function TodaySkeleton() {
  return (
    <div className="ap-skel">
      <SkeletonHeader />
      <SkeletonStats count={5} />
      <div className="ap-flex">
        <SkeletonPanel rows={2} className="ap-col-3" />
        <SkeletonPanel rows={2} className="ap-col-2" />
        <SkeletonPanel rows={2} className="ap-col-2" />
      </div>
      <SkeletonTable rows={5} />
    </div>
  );
}

/** A header line and three row bars, for pages without a specific shape. */
export function GenericSkeleton() {
  return (
    <div className="ap-skel-stack" style={{ gap: 14, padding: '8px 0' }}>
      <Bar width="min(260px, 60%)" height={28} />
      <Bar height={48} />
      <Bar height={48} />
      <Bar height={48} />
    </div>
  );
}
