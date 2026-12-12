import { useApi } from '../../api/client';
import type { HourlyTtft, ModelsResponse, OverviewResponse, ProviderSnapshot, RecentLlmRequest } from '@shared/api-types';
import { Banner, EmptyState, StatCard, StatusPill, Table, type TableColumn } from '../../components';
import { PageHeader, Panel, QueryState } from '../../components/app';
import { SkeletonPanel, SkeletonStats } from '../../components/app/QueryState';
import { formatMs, formatTime, formatUsd, pauseReasonLabel } from './shared/format';

const SLOW_MS = 1000;

function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null;
}

interface HourBar {
  label: string;
  ms: number;
  count: number;
}

function hourBars(hourly: HourlyTtft[]): HourBar[] {
  const byHour = new Map<string, { weighted: number; count: number }>();
  for (const row of hourly) {
    if (row.medianTtftMs === null || row.count === 0) continue;
    const current = byHour.get(row.hour) ?? { weighted: 0, count: 0 };
    byHour.set(row.hour, { weighted: current.weighted + row.medianTtftMs * row.count, count: current.count + row.count });
  }
  return [...byHour.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hour, value]) => {
      const date = new Date(hour);
      const label = Number.isNaN(date.getTime()) ? hour : date.toLocaleTimeString('en-US', { hour: 'numeric' }).replace(' ', '').toLowerCase();
      return { label, ms: Math.round(value.weighted / value.count), count: value.count };
    });
}

function HourlyChart({ bars }: { bars: HourBar[] }) {
  const width = 560;
  const height = 170;
  const top = 12;
  const bottom = 26;
  const max = Math.max(SLOW_MS * 1.2, ...bars.map((bar) => bar.ms));
  const slot = width / bars.length;
  const barW = Math.min(28, slot * 0.7);
  const summary = bars.map((bar) => `${bar.label} ${formatMs(bar.ms)}`).join(', ');
  const limitY = top + (height - top - bottom) * (1 - SLOW_MS / max);
  return (
    <figure style={{ margin: 0 }}>
      <div className="ap-chart-scroll">
      <svg viewBox={`0 0 ${String(width)} ${String(height)}`} width="100%" role="img" aria-label={`Median first word by hour: ${summary}`}>
        <line x1={0} x2={width} y1={limitY} y2={limitY} stroke="var(--line-strong)" strokeDasharray="4 4" />
        <text x={width - 2} y={limitY - 4} textAnchor="end" fontSize={11} fill="var(--ink-faint)">1 s</text>
        {bars.map((bar, index) => {
          const h = Math.max(2, (bar.ms / max) * (height - top - bottom));
          const x = index * slot + (slot - barW) / 2;
          return (
            <g key={`${bar.label}-${String(index)}`}>
              <rect x={x} y={height - bottom - h} width={barW} height={h} rx={4} fill={bar.ms > SLOW_MS ? 'var(--ember)' : 'var(--ink)'} />
              <text x={x + barW / 2} y={height - 8} textAnchor="middle" fontSize={11} fill="var(--ink-muted)">{bar.label}</text>
            </g>
          );
        })}
      </svg>
      </div>
      <figcaption className="ap-small">Median time from the caller stopping to Wren's first word, by hour. Orange bars are above 1 s.</figcaption>
    </figure>
  );
}

function Health({ data }: { data: ModelsResponse }) {
  const ttfts = data.recent.map((row) => row.ttftMs).filter((value): value is number => value !== null);
  const median = quantile(ttfts, 0.5);
  const slowest = quantile(ttfts, 0.95);
  const backups = data.recent.filter((row) => row.hedged || row.fallback).length;
  const spend = data.providers.reduce((sum, provider) => sum + provider.spentTodayUsd, 0);
  const totalRequests = data.providers.reduce((sum, provider) => sum + provider.requestsToday, 0);
  const bars = hourBars(data.hourly);

  const providerColumns: TableColumn<ProviderSnapshot>[] = [
    {
      key: 'model',
      header: 'Model',
      render: (provider) => (
        <>
          <div>{provider.model}</div>
          <div className="ap-small">{provider.id} · {provider.classes.join(', ')}</div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (provider) =>
        provider.available ? (
          <StatusPill tone="success">Healthy</StatusPill>
        ) : (
          <StatusPill tone="warning">{provider.cooldownUntil === null ? 'Unavailable' : `Cooling down until ${formatTime(provider.cooldownUntil)}`}</StatusPill>
        ),
    },
    { key: 'ttft', header: 'First word', render: (provider) => formatMs(provider.medianTtftMs) },
    {
      key: 'share',
      header: 'Share of replies',
      render: (provider) => {
        const share = totalRequests === 0 ? 0 : Math.round((provider.requestsToday / totalRequests) * 100);
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, minWidth: 60, height: 8, borderRadius: 999, background: 'var(--chart-track)' }} role="img" aria-label={`${String(share)}% of today's replies`}>
              <span style={{ display: 'block', height: '100%', width: `${String(share)}%`, borderRadius: 999, background: 'var(--ember)' }} />
            </span>
            <span className="ap-small" style={{ width: 36 }}>{share}%</span>
          </div>
        );
      },
    },
    {
      key: 'quota',
      header: 'Quota today',
      render: (provider) => (provider.rpd === null ? `${String(provider.requestsToday)} requests` : `${String(provider.requestsToday)} of ${String(provider.rpd)}`),
    },
    { key: 'spend', header: 'Spent today', render: (provider) => formatUsd(provider.spentTodayUsd, 3) },
  ];

  const recentColumns: TableColumn<RecentLlmRequest>[] = [
    { key: 'at', header: 'Time', render: (row) => formatTime(row.at) },
    { key: 'model', header: 'Model', render: (row) => `${row.provider} · ${row.model}` },
    { key: 'class', header: 'Used for', render: (row) => row.taskClass },
    { key: 'ttft', header: 'First word', align: 'right', render: (row) => formatMs(row.ttftMs) },
    { key: 'total', header: 'Full reply', align: 'right', render: (row) => formatMs(row.totalMs) },
    {
      key: 'note',
      header: 'Note',
      render: (row) => (row.error !== null ? <StatusPill tone="danger">{row.error}</StatusPill> : row.fallback ? 'Fell back' : row.hedged ? 'Backup started' : ''),
    },
  ];

  return (
    <>
      <section aria-label="Summary" className="ap-stats">
        <StatCard label="Median first word" value={formatMs(median)} caption={`Last ${String(ttfts.length)} replies · target under 1 s`} />
        <StatCard label="Slowest 5%" value={formatMs(slowest)} caption="Reply time that 95% of replies beat" />
        <StatCard label="Backups used" value={backups} caption={`Of the last ${String(data.recent.length)} requests`} />
        <div className="wc-gradient" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 16 }}>
          <span style={{ fontSize: 13 }}>Paid model spend today</span>
          <span style={{ fontSize: 28, lineHeight: '34px' }}>{formatUsd(spend)}</span>
          <span style={{ fontSize: 12 }}>Across all models, today</span>
        </div>
      </section>
      <div className="ap-flex" style={{ alignItems: 'stretch' }}>
        <Panel title="Median first word, by hour" padded className="ap-col-3">
          {bars.length === 0 ? <EmptyState title="No data yet">Reply times appear after the first calls of the day.</EmptyState> : <HourlyChart bars={bars} />}
        </Panel>
        <Panel title="How Wren picks a model" padded className="ap-col-2">
          <ol style={{ margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: '22px', color: 'var(--ink-soft)' }}>
            <li>Stays with the model that started the call.</li>
            <li>Skips models cooling down after a rate limit.</li>
            <li>Prefers the fastest first word over the last hour.</li>
            <li>Starts a backup if nothing is heard in time.</li>
            <li>Uses the paid model only under its daily cap.</li>
          </ol>
        </Panel>
      </div>
      <Panel title="Providers" count={data.providers.length}>
        {data.providers.length === 0 ? (
          <div style={{ padding: '0 16px 16px' }}><EmptyState title="No providers configured">Add a model key to start answering calls.</EmptyState></div>
        ) : (
          <Table caption="Model providers" columns={providerColumns} rows={data.providers} rowKey={(provider) => `${provider.id}-${provider.model}`} />
        )}
      </Panel>
      <Panel title="Recent requests" count={data.recent.length}>
        {data.recent.length === 0 ? (
          <div style={{ padding: '0 16px 16px' }}><EmptyState title="No requests yet">The latest model requests are listed here.</EmptyState></div>
        ) : (
          <Table caption="Recent model requests" columns={recentColumns} rows={data.recent.slice(0, 20)} rowKey={(row) => `${row.at}-${row.provider}-${String(row.ttftMs)}-${row.taskClass}`} />
        )}
      </Panel>
    </>
  );
}

export function ModelsPage() {
  const query = useApi<ModelsResponse>('/api/models');
  const overview = useApi<OverviewResponse>('/api/overview');
  const pausedReason = overview.data?.spend.outboundPausedReason ?? null;
  return (
    <>
      <PageHeader title="Call quality" subtitle="How fast Wren answers and which model answered" />
      {pausedReason !== null && pausedReason !== 'outbound_disabled' && (
        <Banner tone="warning">Outbound calls are paused. {pauseReasonLabel(pausedReason)}. Inbound calls still work.</Banner>
      )}
      <QueryState
        query={query}
        what="model health"
        skeleton={
          <div className="ap-skel">
            <SkeletonStats count={4} />
            <SkeletonPanel rows={4} />
            <SkeletonPanel rows={4} />
          </div>
        }
      >
        {(data) => <Health data={data} />}
      </QueryState>
    </>
  );
}
