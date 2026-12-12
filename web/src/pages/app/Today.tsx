import { useState } from 'react';
import { Link } from 'react-router';
import { useApi, useEventStream } from '../../api/client';
import type { AlertItem, CallSummary, OverviewResponse } from '@shared/api-types';
import { EmptyState, FilterChip, LiveIndicator, StatCard, StatusPill, Table, type TableColumn } from '../../components';
import { AdminNote, CallNowButton, PageHeader, Panel, PersonCell, QueryState } from '../../components/app';
import { TodaySkeleton } from '../../components/app/QueryState';
import { alertLabel, callStatusLabel, formatDuration, formatLongDate, formatTime, needsAPerson, percent, photoFor, scheduleReason, wellbeingLabel } from './shared/format';
import { useAdmin } from './shared/useAdmin';

function greeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  return hour < 18 ? 'Good afternoon' : 'Good evening';
}

function residentLink(personId: number | null, type: string): string | undefined {
  return personId !== null && type === 'resident' ? `/app/residents/${String(personId)}` : undefined;
}

function AlertRow({ alert }: { alert: AlertItem }) {
  const level = alertLabel(alert.level);
  const color = { danger: 'var(--danger)', warning: 'var(--warning)', info: 'var(--info)', neutral: 'var(--ink-soft)' } as const;
  const soft = { danger: 'var(--danger-soft)', warning: 'var(--warning-soft)', info: 'var(--info-soft)', neutral: 'var(--surface-muted)' } as const;
  const tone = level.tone === 'danger' || level.tone === 'warning' || level.tone === 'info' ? level.tone : 'neutral';
  return (
    <Link to="/app/alerts" className="wc-list-row ap-row-link" style={{ alignItems: 'flex-start' }}>
      <span className="wc-tile" style={{ background: soft[tone], color: color[tone] }} aria-hidden="true">
        !
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'flex', gap: 8 }}>
          <span style={{ fontSize: 14 }}>{alert.person.preferredName}</span>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-faint)', whiteSpace: 'nowrap' }}>{formatTime(alert.createdAt)}</span>
        </span>
        <span style={{ display: 'block', fontSize: 13, lineHeight: '20px', color: 'var(--ink-muted)' }}>{alert.reason}</span>
        <span style={{ display: 'inline-flex', marginTop: 6, gap: 6 }}>
          <StatusPill tone={level.tone}>{level.label}</StatusPill>
          <StatusPill tone={alert.owner === null ? 'warning' : 'neutral'} dot={false}>
            {alert.owner === null ? 'Unassigned' : alert.owner}
          </StatusPill>
        </span>
      </span>
    </Link>
  );
}

/** A promise to call someone back, from a transfer nobody answered. */
function CallbackRow({ alert }: { alert: AlertItem }) {
  return (
    <Link to="/app/alerts" className="wc-list-row ap-row-link" style={{ alignItems: 'flex-start' }}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'flex', gap: 8 }}>
          <span style={{ fontSize: 14 }}>{alert.reason}</span>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-faint)', whiteSpace: 'nowrap' }}>{formatTime(alert.createdAt)}</span>
        </span>
        <span style={{ display: 'inline-flex', marginTop: 6, gap: 6 }}>
          <StatusPill tone={alert.level === 'urgent' ? 'danger' : 'warning'}>{alert.level === 'urgent' ? 'Urgent' : 'Promised'}</StatusPill>
          <StatusPill tone={alert.owner === null ? 'warning' : 'neutral'} dot={false}>
            {alert.owner === null ? 'Unassigned' : alert.owner}
          </StatusPill>
        </span>
      </span>
    </Link>
  );
}

function NowPanel({ call }: { call: CallSummary | undefined }) {
  return (
    <Panel title="Now" padded className="ap-col-3" action={call === undefined ? undefined : <LiveIndicator label={`Live · ${formatDuration(call.durationS)}`} />}>
      {call === undefined ? (
        <EmptyState title="No call in progress">Wren is not on a call right now. Live calls show up here as they start.</EmptyState>
      ) : (
        <>
          <PersonCell
            name={call.personName}
            photo={photoFor({ preferredName: call.personName.split(' ')[0] ?? '', type: call.personType })}
            detail={`${call.direction === 'inbound' ? 'Called in' : 'Wren called'} · ${call.channel === 'browser' ? 'from the browser' : call.maskedPhone ?? 'by phone'}`}
            size="lg"
          />
          <p className="ap-small">{call.turns} turns so far</p>
          <div className="ap-actions">
            <Link to={`/app/live/${String(call.id)}`} className="wc-btn wc-btn-primary">
              Open live call
            </Link>
          </div>
        </>
      )}
    </Panel>
  );
}

function Overview({ data, admin, reload }: { data: OverviewResponse; admin: boolean; reload: () => void }) {
  const [filter, setFilter] = useState<'all' | 'follow-up'>('all');
  const now = new Date();
  const next = data.upcoming[0];
  const live = data.liveCalls[0];
  const calls = data.recentCalls.filter((call) => filter === 'all' || needsAPerson(call.wellbeingStatus));
  const { stats } = data;
  const known = data.recentCalls.filter((call) => call.wellbeingStatus !== null && call.wellbeingStatus !== 'unknown');
  const good = known.filter((call) => call.wellbeingStatus === 'ok').length;
  const followUps = known.filter((call) => needsAPerson(call.wellbeingStatus)).length;
  const transferring = data.liveCalls.filter((call) => call.handoffStatus === 'requested' || call.handoffStatus === 'ringing');
  const transferred = data.recentCalls.filter((call) => call.handoffStatus !== undefined && call.handoffStatus !== null).length;
  const callbacks = data.alerts.filter((alert) => alert.kind === 'callback');
  const concerns = data.alerts.filter((alert) => alert.kind !== 'callback');

  const columns: TableColumn<CallSummary>[] = [
    { key: 'time', header: 'Time', render: (call) => formatTime(call.startedAt) },
    {
      key: 'who',
      header: 'Resident',
      primary: true,
      render: (call) => (
        <PersonCell
          name={call.personName}
          photo={photoFor({ preferredName: call.personName.split(' ')[0] ?? '', type: call.personType })}
          to={residentLink(call.personId, call.personType)}
          size="sm"
        />
      ),
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (call) => {
        const status = callStatusLabel(call);
        return <StatusPill tone={status.tone}>{status.label}</StatusPill>;
      },
    },
    { key: 'mood', header: 'Mood', render: (call) => wellbeingLabel(call.wellbeingStatus).label },
    {
      key: 'open',
      header: 'Call',
      align: 'right',
      render: (call) => <Link to={`/app/calls/${String(call.id)}`}>Open summary</Link>,
    },
  ];

  return (
    <>
      <PageHeader
        title={`${greeting(now)}, Dana`}
        subtitle={`${formatLongDate(now)} · ${String(data.liveCalls.length)} live ${data.liveCalls.length === 1 ? 'call' : 'calls'}${next === undefined ? '' : ` · next call at ${formatTime(next.dueAt)}`}`}
        actions={
          <StatusPill tone={stats.openAlerts === 0 ? 'success' : 'warning'}>
            {stats.openAlerts === 0 ? 'Nothing needs a person' : `${String(stats.openAlerts)} to look at`}
          </StatusPill>
        }
      />

      <section aria-label="Summary" className="ap-stats">
        <StatCard label="Calls today" value={stats.callsToday} caption={`${String(percent(stats.answeredRate))}% answered`} />
        {next !== undefined && <StatCard label="Next call" value={formatTime(next.dueAt)} caption={`${next.personName} · ${scheduleReason(next).toLowerCase()}`} />}
        {known.length > 0 && <StatCard label="Wellbeing" value={`${String(good)} of ${String(known.length)} good`} caption={followUps === 0 ? 'No one needs a follow-up' : `${String(followUps)} ${followUps === 1 ? 'call needs' : 'calls need'} a follow-up`} />}
        <StatCard label="Needs a person" value={stats.openAlerts} caption="Open alerts waiting for a coordinator" />
        <StatCard
          label="Transfers"
          value={transferring.length === 0 ? String(transferred) : `${String(transferring.length)} waiting`}
          caption={transferring.length === 0 ? 'Handed to a person in the latest calls' : `${transferring[0]?.personName ?? 'A caller'} asked for a person`}
        />
      </section>

      {callbacks.length > 0 && (
        <Panel title="Callbacks to make" count={callbacks.length} action={<Link to="/app/alerts" className="ap-link">All alerts</Link>}>
          {callbacks.map((alert) => (
            <CallbackRow key={alert.id} alert={alert} />
          ))}
        </Panel>
      )}

      <div className="ap-flex">
        <NowPanel call={live} />
        <Panel title="Up next" padded action={next === undefined ? undefined : formatTime(next.dueAt)} className="ap-col-2">
            {next === undefined ? (
              <EmptyState title="Nothing scheduled">No calls are due. Usual daily calls appear on the schedule.</EmptyState>
            ) : (
              <>
                <PersonCell
                  name={next.personName}
                  photo={photoFor({ preferredName: next.personName.split(' ')[0] ?? '', type: 'resident' })}
                  to={`/app/residents/${String(next.personId)}`}
                  detail={scheduleReason(next)}
                />
                {next.simulated && <p className="ap-small">Usual daily call, no phone number on file for this resident.</p>}
                <div className="ap-actions">
                  <CallNowButton personId={next.personId} personName={next.personName} admin={admin} onQueued={reload} />
                  <AdminNote admin={admin} />
                </div>
              </>
            )}
        </Panel>
        <Panel title="Needs a person" count={concerns.length} action={<Link to="/app/alerts" className="ap-link">All alerts</Link>} className="ap-col-2">
          {concerns.length === 0 ? (
            <div style={{ padding: '0 16px 16px' }}>
              <EmptyState title="No open alerts">Everything Wren heard today is within the usual range.</EmptyState>
            </div>
          ) : (
            concerns.map((alert) => <AlertRow key={alert.id} alert={alert} />)
          )}
        </Panel>
      </div>

      <Panel
        title="Recent calls"
        count={`${String(data.recentCalls.length)} calls`}
        action={
          <span className="ap-filters">
            <FilterChip pressed={filter === 'all'} onClick={() => { setFilter('all'); }}>All</FilterChip>
            <FilterChip pressed={filter === 'follow-up'} onClick={() => { setFilter('follow-up'); }}>Needs follow-up</FilterChip>
          </span>
        }
      >
        {calls.length === 0 ? (
          <div style={{ padding: '0 16px 16px' }}>
            <EmptyState title={filter === 'all' ? 'No calls yet' : 'No calls need a follow-up'}>
              {filter === 'all' ? 'Calls appear here as soon as Wren makes or takes one.' : 'Every recent call ended without a concern.'}
            </EmptyState>
          </div>
        ) : (
          <Table caption="Recent calls" columns={columns} rows={calls} rowKey={(call) => call.id} />
        )}
      </Panel>
      <p className="ap-footnote">Fictional data. WarmCall is not a medical device and is not HIPAA compliant. Wren is an AI.</p>
    </>
  );
}

export function TodayPage() {
  const query = useApi<OverviewResponse>('/api/overview');
  const { admin } = useAdmin();
  const { reload } = query;
  useEventStream((event) => {
    if (event.event === 'call.started' || event.event === 'call.ended' || event.event === 'alert.created') reload();
  });
  return (
    <QueryState query={query} what="today's overview" skeleton={<TodaySkeleton />}>
      {(data) => <Overview data={data} admin={admin} reload={reload} />}
    </QueryState>
  );
}
