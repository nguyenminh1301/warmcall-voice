import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, apiSend, useApi } from '../../api/client';
import type { CallSummary, PersonDetailResponse, UpdateMemoryRequest } from '@shared/api-types';
import { Avatar, Banner, Button, EmptyState, Icon, StatusPill } from '../../components';
import { ADMIN_ONLY_TITLE, AdminNote, CallNowButton, MoodChart, PageHeader, Panel, QueryState, type MoodDay } from '../../components/app';
import { DetailSkeleton } from '../../components/app/QueryState';
import { callStatusLabel, formatDuration, formatWhen, photoFor, scheduleReason, sentenceCase, wellbeingLabel } from './shared/format';
import { useAdmin } from './shared/useAdmin';

/** Shape of GET /api/people/:id/weekly-report. The shared types do not describe it, so it is declared here. */
interface WeeklyReport {
  from: string;
  to: string;
  days: { date: string; calls: number; mood: number | null; status: string | null }[];
  missedCalls: number;
  trend: { moodAverage: number | null; moodChange: number | null };
}

function factValue(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join(', ');
  return null;
}

function MemoryPanel({ detail, admin, reload }: { detail: PersonDetailResponse; admin: boolean; reload: () => void }) {
  const { memory, person } = detail;
  const [editing, setEditing] = useState(false);
  const [summary, setSummary] = useState(memory.rollingSummary);
  const [items, setItems] = useState(memory.openItems.join('\n'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEditing = () => {
    setSummary(memory.rollingSummary);
    setItems(memory.openItems.join('\n'));
    setError(null);
    setEditing(true);
  };

  const save = () => {
    const body: UpdateMemoryRequest = {
      rollingSummary: summary.trim(),
      openItems: items.split('\n').map((line) => line.trim()).filter((line) => line !== ''),
    };
    setSaving(true);
    setError(null);
    apiSend('PUT', `/api/people/${String(person.id)}/memory`, body)
      .then(() => {
        setEditing(false);
        reload();
      })
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError && cause.status === 401 ? 'Sign in as care team to edit memory.' : cause instanceof Error ? cause.message : 'The change was not saved.');
      })
      .finally(() => {
        setSaving(false);
      });
  };

  const edit = (
    <Button size="sm" variant="ghost" disabled={!admin || editing} title={admin ? undefined : ADMIN_ONLY_TITLE} onClick={startEditing}>
      Edit
    </Button>
  );

  return (
    <Panel title="What Wren remembers" padded action={edit}>
      {editing ? (
        <>
          <label className="wc-label" htmlFor="memory-summary">Summary Wren reads before each call</label>
          <textarea id="memory-summary" className="ap-textarea" value={summary} onChange={(event) => { setSummary(event.target.value); }} />
          <label className="wc-label" htmlFor="memory-items">Open items, one per line</label>
          <textarea id="memory-items" className="ap-textarea" value={items} onChange={(event) => { setItems(event.target.value); }} />
          {error !== null && <Banner tone="danger">{error}</Banner>}
          <div className="ap-actions">
            <Button variant="primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save memory'}</Button>
            <Button disabled={saving} onClick={() => { setEditing(false); }}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          <p className="ap-p">{memory.rollingSummary === '' ? 'Wren has not noted anything yet.' : memory.rollingSummary}</p>
          <p className="ap-small">Open items</p>
          {memory.openItems.length === 0 ? (
            <p className="ap-p">Nothing is waiting for a follow-up.</p>
          ) : (
            <ul className="ap-list">
              {memory.openItems.map((item) => (
                <li key={item} style={{ display: 'flex', gap: 10, fontSize: 14, alignItems: 'flex-start' }}>
                  <span aria-hidden="true" style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: 'var(--ember)', marginTop: 8 }} />
                  {item}
                </li>
              ))}
            </ul>
          )}
          <AdminNote admin={admin} />
        </>
      )}
    </Panel>
  );
}

function CallRow({ call }: { call: CallSummary }) {
  const status = callStatusLabel(call);
  const mood = wellbeingLabel(call.wellbeingStatus);
  return (
    <Link to={`/app/calls/${String(call.id)}`} className="wc-list-row ap-row-link ap-call-row">
      <div style={{ flex: 'none', width: 120 }}>
        <p style={{ margin: 0, fontSize: 14 }}>{formatWhen(call.startedAt)}</p>
        <p className="ap-small">{call.live ? 'live' : formatDuration(call.durationS)}</p>
      </div>
      <p className="ap-p" style={{ flex: 1 }}>{call.summary ?? (call.live ? 'Call in progress.' : status.label)}</p>
      <span style={{ flex: 'none' }}>
        <StatusPill tone={call.wellbeingStatus === null ? status.tone : mood.tone}>{call.wellbeingStatus === null ? status.label : mood.label}</StatusPill>
      </span>
    </Link>
  );
}

function Detail({ detail, report, admin, reload }: { detail: PersonDetailResponse; report: WeeklyReport | undefined; admin: boolean; reload: () => void }) {
  const { person, nextCalls, recentCalls, alerts, notes, memory } = detail;
  const next = nextCalls[0];
  const latest = report?.days.filter((day) => day.status !== null).at(-1)?.status ?? recentCalls.find((call) => call.wellbeingStatus !== null)?.wellbeingStatus ?? null;
  const status = wellbeingLabel(latest);
  const facts = Object.entries(memory.profile).flatMap(([key, value]) => {
    const text = factValue(value);
    return text === null || text === '' ? [] : [[sentenceCase(key.replace(/([A-Z])/g, ' $1').toLowerCase()), text] as const];
  });
  const days: MoodDay[] = report?.days ?? [];
  const nextDate = next === undefined ? null : new Date(next.dueAt);
  const average = report?.trend.moodAverage ?? null;

  return (
    <>
      <Link to="/app/residents" className="ap-link" style={{ marginLeft: 0 }}>← Residents</Link>
      <section className="ap-panel" aria-label="Profile" style={{ padding: 20, gap: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
          <Avatar name={person.fullName ?? person.preferredName} src={person.photo ?? photoFor(person)} size="lg" tone={3} />
          <div style={{ flex: '1 1 300px' }}>
            <h1 style={{ margin: 0, fontSize: 26, lineHeight: '32px', fontWeight: 400 }}>{person.fullName ?? person.preferredName}</h1>
            <p className="ap-sub" style={{ fontSize: 13 }}>
              {person.type === 'resident' ? 'Resident' : 'Guest'} · Sunrise Care · fictional data
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              <StatusPill tone={status.tone}>{status.label}</StatusPill>
              {memory.openItems.length > 0 && <StatusPill tone="neutral" dot={false}>{memory.openItems.length} open {memory.openItems.length === 1 ? 'item' : 'items'}</StatusPill>}
            </div>
          </div>
          <div className="ap-actions">
            <CallNowButton personId={person.id} personName={person.preferredName} admin={admin} disabled={person.type === 'guest'} onQueued={reload} />
          </div>
        </div>
        {(person.maskedPhone !== undefined && person.maskedPhone !== null) || facts.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16 }}>
            {person.maskedPhone !== undefined && person.maskedPhone !== null && (
              <div>
                <p className="ap-small">Phone</p>
                <p style={{ margin: 0, fontSize: 14 }}>{person.maskedPhone}</p>
              </div>
            )}
            {facts.slice(0, 8).map(([label, value]) => (
              <div key={label}>
                <p className="ap-small">{label}</p>
                <p style={{ margin: 0, fontSize: 14 }}>{value}</p>
              </div>
            ))}
          </div>
        ) : null}
        {!admin && <AdminNote admin={admin} />}
      </section>

      <div className="ap-flex" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel title="Next call" padded>
            {next === undefined || nextDate === null ? (
              <EmptyState title="No call scheduled">Nothing is due for {person.preferredName} in the coming days.</EmptyState>
            ) : (
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <div className="wc-date">
                  <small>{nextDate.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()}</small>
                  <strong>{nextDate.getDate()}</strong>
                </div>
                <div>
                  <p style={{ margin: 0, fontSize: 18 }}>{nextDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
                  <p className="ap-small" style={{ fontSize: 13 }}>{scheduleReason(next)}{next.simulated ? ' · usual daily call' : ''}</p>
                </div>
              </div>
            )}
          </Panel>
          <Panel title="Recent calls" count={recentCalls.length} action={<Link to={`/app/calls?personId=${String(person.id)}`} className="ap-link">All calls</Link>}>
            {recentCalls.length === 0 ? (
              <div style={{ padding: '0 16px 16px' }}>
                <EmptyState title="No calls yet">Calls with {person.preferredName} will be listed here.</EmptyState>
              </div>
            ) : (
              recentCalls.map((call) => <CallRow key={call.id} call={call} />)
            )}
          </Panel>
          <Panel title="Alerts" count={alerts.length}>
            {alerts.length === 0 ? (
              <div style={{ padding: '0 16px 16px' }}>
                <EmptyState title="No alerts">Nothing has needed a person for {person.preferredName}.</EmptyState>
              </div>
            ) : (
              alerts.map((alert) => (
                <Link key={alert.id} to="/app/alerts" className="wc-list-row ap-row-link" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1 }}>
                    <p style={{ margin: 0, fontSize: 14 }}>{alert.reason}</p>
                    <p className="ap-small">{formatWhen(alert.createdAt)}{alert.owner === null ? ' · unassigned' : ` · ${alert.owner}`}</p>
                  </div>
                  <StatusPill tone={alert.status === 'open' ? 'warning' : 'neutral'}>{alert.status === 'open' ? 'Open' : 'Resolved'}</StatusPill>
                </Link>
              ))
            )}
          </Panel>
        </div>
        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Panel
            title="Mood this week"
            padded
            action={average === null ? undefined : <span className="ap-muted">Average {average.toFixed(1)} of 5</span>}
          >
            {report === undefined || days.length === 0 ? (
              <EmptyState title="No weekly report">Mood appears after a few completed calls.</EmptyState>
            ) : (
              <>
                <MoodChart days={days} />
                {report.missedCalls > 0 && <p className="ap-small">{report.missedCalls} missed {report.missedCalls === 1 ? 'call' : 'calls'} this week.</p>}
              </>
            )}
          </Panel>
          <MemoryPanel detail={detail} admin={admin} reload={reload} />
          <Panel title="Notes" count={notes.length} padded>
            {notes.length === 0 ? (
              <p className="ap-p">No notes from the care team.</p>
            ) : (
              <ul className="ap-list">
                {notes.map((note) => (
                  <li key={note.id}>
                    <p className="ap-p">{note.text}</p>
                    <p className="ap-small">{formatWhen(note.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <p className="ap-footnote">
            <Icon name="shield" size={14} /> Wren is an AI and never gives medical advice. Health questions go to the care coordinator.
          </p>
        </div>
      </div>
    </>
  );
}

export function ResidentPage() {
  const { id } = useParams();
  const valid = id !== undefined && /^\d+$/.test(id);
  const query = useApi<PersonDetailResponse>(valid ? `/api/people/${id}` : null);
  const report = useApi<WeeklyReport>(valid ? `/api/people/${id}/weekly-report` : null);
  const { admin } = useAdmin();
  const { reload } = query;
  const { reload: reloadReport } = report;

  if (!valid) {
    return (
      <>
        <PageHeader title="Resident" />
        <EmptyState title="No such resident">Check the address, or go back to the <Link to="/app/residents">residents list</Link>.</EmptyState>
      </>
    );
  }
  if (query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 401 || query.error.status === 403)) {
    return (
      <>
        <PageHeader title="Resident" />
        <EmptyState title={query.error.status === 404 ? 'No such resident' : 'This page is for the care team'}>
          {query.error.status === 404 ? 'That person is not in the demo data.' : 'Guest details need a care team sign in.'}{' '}
          <Link to="/app/residents">Back to residents</Link>
        </EmptyState>
      </>
    );
  }
  return (
    <QueryState query={query} what="this resident" skeleton={<DetailSkeleton />}>
      {(detail) => (
        <Detail
          detail={detail}
          report={report.data}
          admin={admin}
          reload={() => {
            reload();
            reloadReport();
          }}
        />
      )}
    </QueryState>
  );
}
