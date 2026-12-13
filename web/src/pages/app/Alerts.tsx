import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError, apiSend, useApi } from '../../api/client';
import type { AlertItem, AlertStatus } from '@shared/api-types';
import { Banner, Button, EmptyState, FilterChip, SegmentedControl, StatusPill } from '../../components';
import { ADMIN_ONLY_TITLE, AdminNote, CallNowButton, PageHeader, PersonCell, QueryState } from '../../components/app';
import { ListSkeleton } from '../../components/app/QueryState';
import { alertLabel, formatWhen, photoFor } from './shared/format';
import { useAdmin } from './shared/useAdmin';

type Filter = 'all' | 'urgent' | 'unassigned';

/** Name recorded as owner when a coordinator picks "Assign to me". */
const COORDINATOR = 'Dana Ruiz';

const TILE: Record<string, { background: string; color: string }> = {
  danger: { background: 'var(--danger-soft)', color: 'var(--danger)' },
  warning: { background: 'var(--warning-soft)', color: 'var(--warning)' },
  info: { background: 'var(--info-soft)', color: 'var(--info)' },
  neutral: { background: 'var(--surface-muted)', color: 'var(--ink-soft)' },
};

function AlertCard({ alert, admin, onChanged }: { alert: AlertItem; admin: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const level = alertLabel(alert.level);
  const tile = TILE[level.tone] ?? TILE.neutral;
  const resident = alert.person.type === 'resident';

  const act = (action: 'resolve' | 'assign') => {
    setBusy(true);
    setError(null);
    apiSend('POST', `/api/alerts/${String(alert.id)}/${action}`, action === 'assign' ? { owner: COORDINATOR } : undefined)
      .then(onChanged)
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError && cause.status === 401 ? 'Sign in as care team to change alerts.' : cause instanceof Error ? cause.message : 'The change was not saved.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <article className="ap-panel ap-alert" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, padding: 20, alignItems: 'flex-start' }}>
      <span className="wc-tile" style={{ ...tile, width: 40, height: 40, borderRadius: 12 }} aria-hidden="true">!</span>
      <div className="ap-alert-body" style={{ flex: '1 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>{alert.reason}</h2>
          <StatusPill tone={level.tone}>{level.label}</StatusPill>
          <StatusPill tone={alert.owner === null ? 'warning' : 'neutral'} dot={false}>{alert.owner === null ? 'Unassigned' : `Owner: ${alert.owner}`}</StatusPill>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-faint)' }}>{formatWhen(alert.createdAt)}</span>
        </div>
        {alert.quote !== null && alert.quote !== '' && <p className="ap-p">“{alert.quote}”</p>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <PersonCell
            name={alert.person.preferredName}
            photo={photoFor(alert.person)}
            to={resident ? `/app/residents/${String(alert.person.id)}` : undefined}
            size="sm"
          />
          <span className="ap-actions ap-alert-actions" style={{ marginLeft: 'auto' }}>
            {alert.callId !== null && (
              <Link to={`/app/calls/${String(alert.callId)}`} className="wc-btn wc-btn-sm">
                Open call
              </Link>
            )}
            {resident && <CallNowButton personId={alert.person.id} personName={alert.person.preferredName} admin={admin} size="sm" />}
            {alert.status === 'open' && (
              <>
                {alert.owner === null && (
                  <Button size="sm" disabled={!admin || busy} title={admin ? undefined : ADMIN_ONLY_TITLE} onClick={() => { act('assign'); }}>
                    Assign to me
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={!admin || busy} title={admin ? undefined : ADMIN_ONLY_TITLE} onClick={() => { act('resolve'); }}>
                  Mark resolved
                </Button>
              </>
            )}
          </span>
        </div>
        {error !== null && <Banner tone="danger">{error}</Banner>}
      </div>
    </article>
  );
}

export function AlertsPage() {
  const [status, setStatus] = useState<AlertStatus>('open');
  const [filter, setFilter] = useState<Filter>('all');
  const query = useApi<AlertItem[]>(`/api/alerts?status=${status}`);
  const { admin } = useAdmin();
  const { reload } = query;

  return (
    <>
      <PageHeader
        title="Alerts"
        subtitle="Anything a person should look at, newest first"
        actions={
          <SegmentedControl
            label="Alert status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'open', label: query.data !== undefined && status === 'open' ? `Open · ${String(query.data.length)}` : 'Open' },
              { value: 'resolved', label: 'Resolved' },
            ]}
          />
        }
      />
      <div className="ap-toolbar">
        <div className="ap-filters" role="group" aria-label="Filter alerts">
          <FilterChip pressed={filter === 'all'} onClick={() => { setFilter('all'); }}>All</FilterChip>
          <FilterChip pressed={filter === 'urgent'} onClick={() => { setFilter('urgent'); }}>Urgent</FilterChip>
          <FilterChip pressed={filter === 'unassigned'} onClick={() => { setFilter('unassigned'); }}>Unassigned</FilterChip>
        </div>
        <AdminNote admin={admin} />
      </div>
      <QueryState query={query} what="alerts" skeleton={<ListSkeleton rows={4} filters={3} />}>
        {(alerts) => {
          const shown = alerts.filter((alert) => (filter === 'urgent' ? alert.level === 'urgent' : filter === 'unassigned' ? alert.owner === null : true));
          return shown.length === 0 ? (
            <EmptyState title={status === 'open' ? 'No open alerts' : 'No resolved alerts'}>
              {status === 'open' ? 'Nothing needs a person right now.' : 'Resolved alerts are kept here.'}
            </EmptyState>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {shown.map((alert) => (
                <AlertCard key={alert.id} alert={alert} admin={admin} onChanged={reload} />
              ))}
            </div>
          );
        }}
      </QueryState>
    </>
  );
}
