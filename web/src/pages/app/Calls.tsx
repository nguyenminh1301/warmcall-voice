import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../../api/client';
import type { CallSummary } from '@shared/api-types';
import { EmptyState, FilterChip, Icon, StatCard, StatusPill, Table, type TableColumn } from '../../components';
import { PageHeader, Panel, PersonCell, QueryState } from '../../components/app';
import { ListSkeleton } from '../../components/app/QueryState';
import { callStatusLabel, directionLabel, formatDate, formatDuration, formatTime, photoFor, wellbeingLabel } from './shared/format';

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'completed', label: 'Completed' },
  { value: 'missed', label: 'Missed' },
  { value: 'failed', label: 'Failed' },
];

function firstName(name: string): string {
  return name.split(/[\s,]+/)[0] ?? name;
}

function CallsTable({ calls }: { calls: CallSummary[] }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const rows = calls.filter((call) => query === '' || call.personName.toLowerCase().includes(query) || (call.summary ?? '').toLowerCase().includes(query));
  const answered = calls.filter((call) => call.status === 'completed' || call.live).length;
  const moodKnown = calls.filter((call) => call.wellbeingStatus !== null && call.wellbeingStatus !== 'unknown').length;
  const feltGood = calls.filter((call) => call.wellbeingStatus === 'ok').length;
  const handedOver = calls.filter((call) => call.handoffStatus !== undefined && call.handoffStatus !== null).length;
  const lengths = calls.map((call) => call.durationS).filter((value): value is number => value !== null && value > 0);
  const average = lengths.length === 0 ? null : lengths.reduce((sum, value) => sum + value, 0) / lengths.length;

  const columns: TableColumn<CallSummary>[] = [
    {
      key: 'when',
      header: 'When',
      render: (call) => (
        <>
          {formatDate(call.startedAt)}
          <div className="ap-small">{formatTime(call.startedAt)}</div>
        </>
      ),
    },
    {
      key: 'who',
      header: 'Who',
      primary: true,
      render: (call) => (
        <PersonCell
          name={call.personName}
          photo={photoFor({ preferredName: firstName(call.personName), type: call.personType })}
          to={`/app/calls/${String(call.id)}`}
          detail={call.maskedPhone ?? undefined}
          size="sm"
        />
      ),
    },
    { key: 'length', header: 'Length', render: (call) => (call.live ? 'Live' : formatDuration(call.durationS)) },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (call) => {
        const status = callStatusLabel(call);
        return <StatusPill tone={status.tone}>{status.label}</StatusPill>;
      },
    },
    { key: 'type', header: 'Type', render: (call) => directionLabel(call) },
    { key: 'mood', header: 'Mood', render: (call) => (call.wellbeingStatus === null ? '–' : wellbeingLabel(call.wellbeingStatus).label) },
  ];

  return (
    <>
      <section aria-label="Summary of loaded calls" className="ap-stats">
        <StatCard label="Answered" value={`${String(answered)} of ${String(calls.length)}`} caption="Calls that connected, among those listed" />
        {moodKnown > 0 && <StatCard label="Felt good" value={`${String(feltGood)} of ${String(moodKnown)}`} caption="Calls where the mood was noted" />}
        <StatCard label="Handed to a person" value={handedOver} caption="Calls transferred to a coordinator" />
        <StatCard label="Average length" value={formatDuration(average)} caption="Minutes and seconds, connected calls" />
      </section>
      <div className="ap-toolbar">
        <label className="ap-search" style={{ marginLeft: 0 }}>
          <Icon name="search" size={16} />
          <span className="sr-only">Search calls</span>
          <input type="search" placeholder="Search by name or summary" value={search} onChange={(event) => { setSearch(event.target.value); }} />
        </label>
      </div>
      <Panel title="Calls" count={`${String(rows.length)} shown`}>
        {rows.length === 0 ? (
          <div style={{ padding: '0 16px 16px' }}>
            <EmptyState title="No calls match">Try another filter or clear the search.</EmptyState>
          </div>
        ) : (
          <Table caption="Call history" columns={columns} rows={rows} rowKey={(call) => call.id} />
        )}
      </Panel>
    </>
  );
}

export function CallsPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const personId = params.get('personId');
  const path = `/api/calls?limit=100${status === '' ? '' : `&status=${encodeURIComponent(status)}`}${personId !== null && /^\d+$/.test(personId) ? `&personId=${personId}` : ''}`;
  const query = useApi<CallSummary[]>(path);

  const choose = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === '') next.delete('status');
    else next.set('status', value);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Call history"
        subtitle={personId === null ? 'Newest first · guest transcripts are only visible to the care team' : <>Calls for one person · <Link to="/app/calls">show everyone</Link></>}
      />
      <div className="ap-filters" role="group" aria-label="Filter by outcome">
        {STATUS_FILTERS.map((filter) => (
          <FilterChip key={filter.value} pressed={status === filter.value} onClick={() => { choose(filter.value); }}>
            {filter.label}
          </FilterChip>
        ))}
      </div>
      <QueryState query={query} what="calls" skeleton={<ListSkeleton filters={5} />}>
        {(calls) =>
          calls.length === 0 ? (
            <EmptyState title="No calls yet">Calls appear here as soon as Wren makes or takes one.</EmptyState>
          ) : (
            <CallsTable calls={calls} />
          )
        }
      </QueryState>
    </>
  );
}
