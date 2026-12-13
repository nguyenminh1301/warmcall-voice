import { useCallback } from 'react';
import { Link } from 'react-router';
import type { CallSummary, ServerEvent } from '@shared/api-types';
import { useApi, useEventStream } from '../../api/client';
import { Avatar, Banner, Card, EmptyState, LiveIndicator, Table, type TableColumn } from '../../components';
import { LoadingRegion, SkeletonTable } from '../../components/app/QueryState';
import { formatClock, formatTimeOfDay, residentPhoto } from '../live/format';
import { useElapsedSeconds } from '../live/hooks';
import './live.css';

function Elapsed({ call }: { call: CallSummary }) {
  const start = Date.parse(call.startedAt);
  const seconds = useElapsedSeconds(Number.isNaN(start) ? null : start, true);
  return <span>{seconds === null ? 'Not known' : formatClock(seconds)}</span>;
}

const COLUMNS: TableColumn<CallSummary>[] = [
  {
    key: 'person',
    header: 'Person',
    render: (call) => (
      <span className="live-row-person">
        <Avatar name={call.personName} src={residentPhoto(call.personName, call.personType)} size="sm" />
        <Link className="live-row-link" to={`/app/live/${String(call.id)}`}>
          {call.personName}
        </Link>
      </span>
    ),
  },
  { key: 'direction', header: 'Call', render: (call) => `${call.direction === 'inbound' ? 'Inbound' : 'Outbound'} · ${call.channel}` },
  { key: 'started', header: 'Started', render: (call) => formatTimeOfDay(call.startedAt) },
  { key: 'length', header: 'Time on the line', render: (call) => <Elapsed call={call} /> },
  { key: 'turns', header: 'Lines so far', align: 'right', render: (call) => call.turns },
  {
    key: 'open',
    header: <span className="sr-only">Open</span>,
    align: 'right',
    render: (call) => <Link to={`/app/live/${String(call.id)}`}>Open live call</Link>,
  },
];

export function LiveCallsPage() {
  const { data, error, loading, reload } = useApi<CallSummary[]>('/api/calls?status=in_progress');

  const onEvent = useCallback(
    (event: ServerEvent) => {
      if (event.event === 'call.started' || event.event === 'call.ended') reload();
    },
    [reload],
  );
  useEventStream(onEvent);

  return (
    <>
      <h1 className="app-page-title">Live calls</h1>
      <p className="live-caption">Calls that are on the line right now. The list updates as calls start and end.</p>
      {error !== undefined && data === undefined && <Banner tone="danger">The live calls could not be loaded. {error.message}</Banner>}
      <Card title="On the line now" action={data !== undefined && data.length > 0 ? <LiveIndicator label={`${String(data.length)} live`} /> : undefined}>
        {loading && data === undefined ? (
          <LoadingRegion what="calls">
            <SkeletonTable rows={4} />
          </LoadingRegion>
        ) : data !== undefined && data.length > 0 ? (
          <Table caption="Calls in progress" columns={COLUMNS} rows={data} rowKey={(call) => call.id} />
        ) : (
          <EmptyState title="No calls right now">
            When Wren starts or answers a call, it shows up here with its transcript.
          </EmptyState>
        )}
      </Card>
    </>
  );
}
