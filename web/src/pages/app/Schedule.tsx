import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api/client';
import type { ScheduleItem } from '@shared/api-types';
import { EmptyState, Icon, SegmentedControl, StatusPill } from '../../components';
import { PageHeader, Panel, QueryState } from '../../components/app';
import { SkeletonFilters, SkeletonPanel } from '../../components/app/QueryState';
import { formatTime, scheduleReason } from './shared/format';

type Range = 'day' | 'week';

function dayKey(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`;
}

function ItemCard({ item }: { item: ScheduleItem }) {
  const asked = !item.simulated && item.source !== 'schedule' && item.source !== 'default';
  const background = item.simulated ? 'var(--surface-subtle)' : asked ? 'var(--info-soft)' : 'var(--surface-muted)';
  const color = item.simulated ? 'var(--ink-muted)' : asked ? 'var(--info)' : 'var(--ink-soft)';
  return (
    <Link
      to={`/app/residents/${String(item.personId)}`}
      style={{
        display: 'block',
        textDecoration: 'none',
        background,
        color,
        border: item.simulated ? '1px dashed var(--line-strong)' : '1px solid transparent',
        borderRadius: 8,
        padding: '6px 8px',
        fontSize: 12,
        lineHeight: '16px',
      }}
    >
      <strong style={{ fontWeight: 500 }}>
        {formatTime(item.dueAt)} · {item.personName}
      </strong>
      <br />
      {item.simulated ? 'Usual daily call' : scheduleReason(item)}
      {item.status !== 'pending' && !item.simulated && ` · ${item.status}`}
    </Link>
  );
}

function Agenda({ items, range }: { items: ScheduleItem[]; range: Range }) {
  const today = new Date();
  const count = range === 'day' ? 1 : 7;
  const days = Array.from({ length: count }, (_, offset) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    return { date, key: dayKey(date) };
  });
  const byDay = new Map<string, ScheduleItem[]>();
  for (const item of [...items].sort((a, b) => a.dueAt.localeCompare(b.dueAt))) {
    const key = dayKey(new Date(item.dueAt));
    byDay.set(key, [...(byDay.get(key) ?? []), item]);
  }
  const shown = days.reduce((sum, day) => sum + (byDay.get(day.key)?.length ?? 0), 0);

  if (shown === 0) {
    return <EmptyState title="Nothing scheduled">No calls are due in this range.</EmptyState>;
  }
  return (
    <section className="ap-panel ap-scroll-x" aria-label="Scheduled calls" style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${String(count)}, minmax(150px, 1fr))`, minWidth: count === 1 ? 0 : 1050 }}>
        {days.map((day, index) => {
          const list = byDay.get(day.key) ?? [];
          return (
            <div key={day.key} style={{ borderLeft: index === 0 ? 'none' : '1px solid #F1ECE6', minWidth: 0 }}>
              <h2 style={{ margin: 0, padding: '10px 8px', fontSize: 13, fontWeight: index === 0 ? 500 : 400, color: index === 0 ? 'var(--ink)' : 'var(--ink-muted)', borderBottom: '1px solid #F1ECE6' }}>
                {day.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                <span className="ap-small"> · {list.length} {list.length === 1 ? 'call' : 'calls'}</span>
              </h2>
              <div style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 6, background: index === 0 ? '#FFFCF8' : undefined, minHeight: 120 }}>
                {list.map((item) => (
                  <ItemCard key={`${String(item.id)}-${String(item.personId)}-${item.dueAt}`} item={item} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function SchedulePage() {
  const [range, setRange] = useState<Range>('week');
  const query = useApi<ScheduleItem[]>(`/api/schedule?days=${range === 'day' ? '1' : '7'}`);
  return (
    <>
      <PageHeader
        title="Schedule"
        subtitle="Calls due in your local time. Dashed cards are usual daily calls for residents without a phone number."
        actions={
          <>
            <SegmentedControl
              label="Range"
              value={range}
              onChange={setRange}
              options={[
                { value: 'day', label: 'Today' },
                { value: 'week', label: 'Next 7 days' },
              ]}
            />
            <Link to="/app/residents" className="wc-btn wc-btn-primary">
              <Icon name="plus" size={16} />
              Schedule a call
            </Link>
          </>
        }
      />
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: 'var(--ink-soft)' }}>
        <StatusPill tone="neutral">Usual daily call</StatusPill>
        <StatusPill tone="info">Moved or asked for</StatusPill>
        <span className="ap-muted" style={{ marginLeft: 'auto' }}>Quiet hours apply unless a resident asks.</span>
      </div>
      <QueryState
        query={query}
        what="the schedule"
        skeleton={
          <div className="ap-skel">
            <SkeletonFilters count={2} />
            <SkeletonPanel rows={5} />
          </div>
        }
      >
        {(items) => (
          <>
            <Agenda items={items} range={range} />
            <Panel title="Summary" padded>
              <p className="ap-p">
                {items.filter((item) => !item.simulated).length} real scheduled {items.filter((item) => !item.simulated).length === 1 ? 'call' : 'calls'} and{' '}
                {items.filter((item) => item.simulated).length} simulated daily {items.filter((item) => item.simulated).length === 1 ? 'default' : 'defaults'} in this range.
              </p>
            </Panel>
          </>
        )}
      </QueryState>
    </>
  );
}
