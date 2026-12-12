import { Link } from 'react-router';
import { ApiError, useApi } from '../../api/client';
import type { OverviewResponse, SettingsResponse } from '@shared/api-types';
import { Banner, Button, EmptyState } from '../../components';
import { PageHeader, Panel, QueryState } from '../../components/app';
import { LoadingRegion, SkeletonPanel } from '../../components/app/QueryState';
import { formatUsd, formatWhen, pauseReasonLabel, sentenceCase } from './shared/format';
import { useAdmin } from './shared/useAdmin';

function Row({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="ap-setting" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 0', borderTop: '1px solid #F1ECE6' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 14 }}>{label}</p>
        {help !== undefined && <p className="ap-small" style={{ fontSize: 13 }}>{help}</p>}
      </div>
      {children}
    </div>
  );
}

function Value({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: 14, color: 'var(--ink)' }}>{children}</span>;
}

function Budget({ spend }: { spend: OverviewResponse['spend'] }) {
  const spent = spend.twilioSpentUsd;
  const left = spent === null ? null : Math.max(0, spend.twilioCeilingUsd - spent);
  const share = spent === null || spend.twilioCeilingUsd === 0 ? 0 : Math.min(100, Math.round((left ?? 0) / spend.twilioCeilingUsd * 100));
  return (
    <section className="wc-gradient" aria-label="Twilio budget" style={{ padding: 20, display: 'flex', flexWrap: 'wrap', gap: 20, borderRadius: 16 }}>
      <div style={{ flex: '1 1 260px' }}>
        <p style={{ margin: 0, fontSize: 13 }}>Twilio budget left</p>
        <p style={{ margin: 0, fontSize: 36, lineHeight: '42px' }}>
          {formatUsd(left)} <span style={{ fontSize: 15 }}>of {formatUsd(spend.twilioCeilingUsd, 0)}</span>
        </p>
        <div style={{ height: 8, borderRadius: 999, background: 'rgba(255,255,255,.3)', marginTop: 8 }} role="img" aria-label={`${String(share)}% of the Twilio budget left`}>
          <span style={{ display: 'block', height: '100%', width: `${String(share)}%`, borderRadius: 999, background: '#FFFFFF' }} />
        </div>
      </div>
      <p style={{ flex: '1 1 240px', margin: 0, fontSize: 14, lineHeight: '22px' }}>
        Outbound calls stop by themselves when the budget runs low. People can still call in.
      </p>
    </section>
  );
}

function Config({ settings }: { settings: SettingsResponse }) {
  return (
    <>
      <Panel title="Calls and limits" padded>
        <div>
          <Row label="Outbound calls" help="Scheduled check-ins and guest callbacks">
            <button type="button" role="switch" className="wc-switch" aria-checked={settings.outboundEnabled} aria-label="Outbound calls" disabled>
              <span />
            </button>
            <Value>{settings.outboundEnabled ? 'On' : 'Paused'}</Value>
          </Row>
          <Row label="First-word backup" help="A backup model starts if nothing is heard in this time">
            <Value>{settings.hedgeMs} ms</Value>
          </Row>
          {Object.entries(settings.limits).map(([key, value]) => (
            <Row key={key} label={sentenceCase(key.replace(/([A-Z])/g, ' $1').toLowerCase())}>
              <Value>{value}</Value>
            </Row>
          ))}
        </div>
      </Panel>
      <Panel title="Twilio spend guard" padded>
        <div>
          <Row label="Status" help={pauseReasonLabel(settings.spend.reason)}>
            <Value>{settings.spend.outboundAllowed ? 'Allowed' : 'Paused'}</Value>
          </Row>
          <Row label="Twilio balance"><Value>{formatUsd(settings.spend.balanceUsd)}</Value></Row>
          <Row label="Spent so far"><Value>{formatUsd(settings.spend.spentUsd)}</Value></Row>
          <Row label="Outbound calls stop at" help="Spend at which outbound calls pause; inbound calls keep working">
            <Value>{formatUsd(settings.spend.stopAtSpentUsd)} spent</Value>
          </Row>
          <Row label="Last balance check">
            <Value>{settings.spend.lastCheckedAt === null ? 'Not yet' : formatWhen(settings.spend.lastCheckedAt)}</Value>
          </Row>
        </div>
      </Panel>
      <Panel title="Voice and transcription" padded>
        <div>
          <Row label="Voice"><Value>{settings.voice}</Value></Row>
          <Row label="Transcription provider"><Value>{settings.transcriptionProvider}</Value></Row>
          <Row label="Transcription model"><Value>{settings.transcriptionModel}</Value></Row>
        </div>
      </Panel>
      <div className="ap-actions" style={{ justifyContent: 'flex-end' }}>
        <Button disabled>Discard</Button>
        <Button variant="primary" disabled>Save changes</Button>
      </div>
      <p className="ap-footnote">Settings are read-only in this version. They come from the server configuration.</p>
    </>
  );
}

export function SettingsPage() {
  const { admin, ready } = useAdmin();
  const settings = useApi<SettingsResponse>(admin ? '/api/settings' : null);
  const overview = useApi<OverviewResponse>('/api/overview');
  const denied = settings.error instanceof ApiError && (settings.error.status === 401 || settings.error.status === 403);

  return (
    <>
      <PageHeader title="Settings" subtitle="Only coordinators with the admin token can see these" />
      {overview.data !== undefined && <Budget spend={overview.data.spend} />}
      {!ready ? (
        <LoadingRegion what="your session">
          <SkeletonPanel rows={3} />
        </LoadingRegion>
      ) : !admin || denied ? (
        <>
          <Banner tone="info">
            Settings are shown to the care team only. <Link to="/app/sign-in">Sign in as care team</Link> to view them.
          </Banner>
          <EmptyState title="Settings are locked">Sign in as care team to see the voice, limits and outbound calling configuration.</EmptyState>
        </>
      ) : (
        <QueryState
          query={settings}
          what="settings"
          skeleton={
            <div className="ap-skel">
              <SkeletonPanel rows={3} />
              <SkeletonPanel rows={3} />
            </div>
          }
        >
          {(data) => <Config settings={data} />}
        </QueryState>
      )}
    </>
  );
}
