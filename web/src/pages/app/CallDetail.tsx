import { Link, useParams } from 'react-router';
import { ApiError, useApi } from '../../api/client';
import type { CallDetailResponse, ToolItem, TurnItem } from '@shared/api-types';
import { Avatar, Banner, EmptyState, LatencyBar, StatusPill, ToolEvent, TranscriptTurn } from '../../components';
import { PageHeader, Panel, QueryState } from '../../components/app';
import { HandoffChip } from '../../components/live';
import { reasonCodeInfo } from '../live/handoff';
import { callStatusLabel, directionLabel, formatDuration, formatMs, formatTime, formatUsd, photoFor, sentenceCase, wellbeingLabel } from './shared/format';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

function plain(value: unknown): string {
  if (value === null || value === undefined) return '–';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(plain).join(', ');
  return Object.entries(value as Record<string, unknown>)
    .map(([key, inner]) => `${sentenceCase(key)}: ${plain(inner)}`)
    .join(', ');
}

function checkinRows(checkin: unknown): [string, string][] {
  if (typeof checkin !== 'object' || checkin === null || Array.isArray(checkin)) return [];
  return Object.entries(checkin as Record<string, unknown>).map(([key, value]) => [sentenceCase(key.replace(/([A-Z])/g, ' $1').toLowerCase()), plain(value)]);
}

function toolSummary(tool: ToolItem): string {
  const text = `${plain(tool.input)} → ${plain(tool.output)}`;
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

type Item = { at: string; order: number; turn?: TurnItem; tool?: ToolItem };

function Transcript({ turns, tools }: { turns: TurnItem[]; tools: ToolItem[] }) {
  const items: Item[] = [
    ...turns.map((turn, index) => ({ at: turn.at, order: index, turn })),
    ...tools.map((tool, index) => ({ at: tool.at, order: turns.length + index, tool })),
  ].sort((a, b) => (a.at === b.at ? a.order - b.order : a.at.localeCompare(b.at)));

  if (items.length === 0) {
    return <EmptyState title="No transcript">This call has no spoken turns recorded.</EmptyState>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {items.map((item) => {
        if (item.tool !== undefined) {
          return (
            <ToolEvent key={`tool-${String(item.order)}`} name={item.tool.name} time={formatTime(item.tool.at)}>
              {toolSummary(item.tool)}
            </ToolEvent>
          );
        }
        const turn = item.turn;
        if (turn === undefined) return null;
        const agent = turn.role === 'agent';
        const first = turn.ttftMs;
        const total = turn.totalMs;
        return (
          <TranscriptTurn
            key={`turn-${String(turn.idx)}`}
            role={turn.role}
            speaker={agent ? 'Wren' : 'Caller'}
            time={formatTime(turn.at)}
            interrupted={turn.interrupted}
            footer={
              agent && first !== null ? (
                <div style={{ width: 240, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <LatencyBar
                    segments={[
                      { label: 'First word', ms: first, color: 'var(--chart-good)' },
                      ...(total !== null && total > first ? [{ label: 'Rest of reply', ms: total - first, color: 'var(--chart-track)' }] : []),
                    ]}
                  />
                  <span className="ap-small">
                    First word in {formatMs(first)}
                    {turn.provider !== null && ` · ${turn.provider}`}
                    {turn.hedged && ' · backup started'}
                    {turn.fallback && ' · fell back'}
                  </span>
                </div>
              ) : undefined
            }
          >
            {turn.text}
          </TranscriptTurn>
        );
      })}
    </div>
  );
}

function Detail({ data }: { data: CallDetailResponse }) {
  const { call, turns, tools, checkin, llm } = data;
  const status = callStatusLabel(call);
  const mood = wellbeingLabel(call.wellbeingStatus);
  const handoffReason = reasonCodeInfo(call.handoffReasonCode);
  const first = call.personName.split(/[\s,]+/)[0] ?? call.personName;
  const agentTurns = turns.filter((turn) => turn.role === 'agent');
  const replyMedian = median(agentTurns.map((turn) => turn.ttftMs).filter((value): value is number => value !== null));
  const interruptions = turns.filter((turn) => turn.interrupted).length;
  const models = [...new Set(llm.map((entry) => `${entry.provider} ${entry.model}`))];
  const backups = llm.filter((entry) => entry.hedged || entry.fallback).length;
  const cost = llm.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0);
  const rows = checkinRows(checkin);
  const started = new Date(call.startedAt);

  return (
    <>
      <Link to="/app/calls" className="ap-link" style={{ marginLeft: 0 }}>← Call history</Link>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
        <Avatar name={call.personName} src={photoFor({ preferredName: first, type: call.personType })} size="lg" tone={3} />
        <div style={{ flex: '1 1 300px' }}>
          <h1 style={{ margin: 0, fontSize: 26, lineHeight: '32px', fontWeight: 400 }}>Call with {call.personName}</h1>
          <p className="ap-sub" style={{ fontSize: 13 }}>
            {started.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} · {formatTime(call.startedAt)} · {directionLabel(call).toLowerCase()} ·{' '}
            {call.live ? 'in progress' : formatDuration(call.durationS)}
          </p>
        </div>
        <div className="ap-actions">
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
          {call.wellbeingStatus !== null && <StatusPill tone={mood.tone}>{mood.label}</StatusPill>}
          <HandoffChip status={call.handoffStatus} />
          {handoffReason !== null && <StatusPill tone={handoffReason.urgent ? 'danger' : 'info'} dot={false}>{handoffReason.label}</StatusPill>}
          {call.live && (
            <Link to={`/app/live/${String(call.id)}`} className="wc-btn wc-btn-primary">
              Open live call
            </Link>
          )}
        </div>
      </div>

      <div className="ap-flex" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel title="Summary" padded action={<span className="ap-small">Written after the call</span>}>
            {call.summary === null ? (
              <p className="ap-p">
                {call.personType === 'guest' ? 'Guest summaries are only shown to the care team.' : call.live ? 'The summary is written when the call ends.' : 'No summary was written for this call.'}
              </p>
            ) : (
              <p className="ap-p" style={{ fontSize: 15, lineHeight: '24px', color: 'var(--ink)' }}>{call.summary}</p>
            )}
          </Panel>
          <Panel title="Transcript" count={`${String(turns.length)} turns`} padded>
            <Transcript turns={turns} tools={tools} />
          </Panel>
        </div>
        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel title="Check-in" padded>
            {rows.length === 0 ? (
              <p className="ap-p">No check-in was recorded for this call.</p>
            ) : (
              <div>
                {rows.map(([label, value]) => (
                  <div className="ap-kv" key={label}>
                    <span>{label}</span>
                    <span>{value}</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="How the call ran" padded>
            <div>
              <div className="ap-kv"><span>Length</span><span>{call.live ? 'In progress' : formatDuration(call.durationS)}</span></div>
              <div className="ap-kv"><span>Turns</span><span>{turns.length}</span></div>
              <div className="ap-kv"><span>Median reply</span><span>{formatMs(replyMedian)}</span></div>
              <div className="ap-kv"><span>Interruptions</span><span>{interruptions}</span></div>
              <div className="ap-kv"><span>Model</span><span>{models.length === 0 ? '–' : models.join(', ')}</span></div>
              <div className="ap-kv"><span>Backups used</span><span>{backups}</span></div>
              <div className="ap-kv"><span>Model cost</span><span>{formatUsd(cost, 4)}</span></div>
            </div>
            <p className="ap-small">Median reply is the time from the caller stopping to Wren's first word.</p>
          </Panel>
        </div>
      </div>
    </>
  );
}

export function CallDetailPage() {
  const { id } = useParams();
  const valid = id !== undefined && /^\d+$/.test(id);
  const query = useApi<CallDetailResponse>(valid ? `/api/calls/${id}` : null);

  if (!valid) {
    return (
      <>
        <PageHeader title="Call summary" />
        <EmptyState title="No such call">Check the address, or go back to the <Link to="/app/calls">call history</Link>.</EmptyState>
      </>
    );
  }
  if (query.error instanceof ApiError && [401, 403, 404].includes(query.error.status)) {
    return (
      <>
        <PageHeader title="Call summary" />
        {query.error.status !== 404 && <Banner tone="warning">Guest calls are only visible to the care team. <Link to="/app/sign-in">Sign in as care team</Link>.</Banner>}
        <EmptyState title={query.error.status === 404 ? 'No such call' : 'This call is private'}>
          <Link to="/app/calls">Back to call history</Link>
        </EmptyState>
      </>
    );
  }
  return (
    <QueryState query={query} what="this call">
      {(data) => <Detail data={data} />}
    </QueryState>
  );
}
