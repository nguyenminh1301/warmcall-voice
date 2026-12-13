import { Link, useParams } from 'react-router';
import type { CallDetailResponse, TurnItem } from '@shared/api-types';
import { Avatar, Banner, Card, EmptyState, Icon, LatencyBar, LiveIndicator, StatusPill, buttonClass } from '../../components';
import { HandoffChip, LiveTranscript } from '../../components/live';
import { DetailSkeleton, LoadingRegion } from '../../components/app/QueryState';
import { reasonCodeInfo } from '../live/handoff';
import { formatClock, residentPhoto } from '../live/format';
import { useElapsedSeconds, useLiveCall } from '../live/hooks';
import './live.css';

const TARGET_MS = 1000;

function agentTurnsWithTtft(turns: TurnItem[]): TurnItem[] {
  return turns.filter((t) => t.role === 'agent' && t.ttftMs !== null);
}

function ReplyCard({ turns }: { turns: TurnItem[] }) {
  const replies = agentTurnsWithTtft(turns);
  const last = replies[replies.length - 1];
  if (last?.ttftMs === null || last === undefined) {
    return (
      <Card title="Last reply">
        <p className="live-caption">No reply has been timed yet.</p>
      </Card>
    );
  }
  const ttft = last.ttftMs ?? 0;
  const total = last.totalMs ?? ttft;
  const onTarget = replies.filter((t) => (t.ttftMs ?? Infinity) < TARGET_MS).length;
  return (
    <Card
      title={
        <>
          Last reply<span className="live-big">{ttft} ms</span>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <LatencyBar
          segments={[
            { label: 'First word', ms: ttft, color: 'var(--ink)' },
            { label: 'Rest of reply', ms: Math.max(1, total - ttft), color: 'var(--chart-track)' },
          ]}
        />
        <div className="live-reply-grid">
          <div>
            <p>First word</p>
            <p className="live-reply-value">{ttft} ms</p>
          </div>
          <div>
            <p>Whole reply</p>
            <p className="live-reply-value">{total} ms</p>
          </div>
          <div>
            <p>Answered by</p>
            <p className="live-reply-value">{last.provider ?? 'Not known'}</p>
          </div>
          <div>
            <p>Model</p>
            <p className="live-reply-value">{last.model ?? 'Not known'}</p>
          </div>
        </div>
        <p className="live-caption">
          Time to first word is how long the caller waits in silence. Target under 1 s · {onTarget} of {replies.length} replies on target
        </p>
      </div>
    </Card>
  );
}

function Header({ detail, elapsed }: { detail: CallDetailResponse; elapsed: number | null }) {
  const { call } = detail;
  const live = call.live;
  const reason = reasonCodeInfo(call.handoffReasonCode);
  return (
    <section className="wc-card" style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: 20 }}>
      <div className="live-head">
        <Avatar name={call.personName} src={residentPhoto(call.personName, call.personType)} size="lg" />
        <div className="live-head-main">
          <h1>{call.personName}</h1>
          <p className="live-meta">
            {call.personType === 'resident' ? 'Resident' : 'Guest'} · {call.direction === 'inbound' ? 'called in' : 'Wren called'} ·{' '}
            {call.channel === 'browser' ? 'from a browser' : 'by phone'}
          </p>
          <div className="live-chips">
            {live ? <LiveIndicator /> : <StatusPill tone="neutral">Ended · {call.status.replace(/_/g, ' ')}</StatusPill>}
            <HandoffChip status={call.handoffStatus} />
            {reason !== null && <StatusPill tone={reason.urgent ? 'danger' : 'info'} dot={false}>{reason.label}</StatusPill>}
          </div>
        </div>
        {!live && (
          <Link className={buttonClass('primary')} to={`/app/calls/${String(call.id)}`}>
            Open call summary
          </Link>
        )}
      </div>
      <div className="live-facts">
        <div>
          <p className="live-fact-label">Call</p>
          <p>{call.direction === 'inbound' ? 'Inbound' : 'Outbound'}</p>
          <p className="live-fact-note">{call.maskedPhone !== null ? `number ${call.maskedPhone}` : 'no phone number'}</p>
        </div>
        <div>
          <p className="live-fact-label">{live ? 'Time on the line' : 'Call length'}</p>
          <p>{elapsed === null ? 'Not known' : formatClock(elapsed)}</p>
          <p className="live-fact-note">minutes and seconds</p>
        </div>
        <div>
          <p className="live-fact-label">Lines so far</p>
          <p>{detail.turns.length}</p>
          <p className="live-fact-note">spoken by Wren or the caller</p>
        </div>
        <div>
          <p className="live-fact-label">Tools used</p>
          <p>{detail.tools.length}</p>
          <p className="live-fact-note">actions Wren took on the call</p>
        </div>
      </div>
    </section>
  );
}

export function LiveCallPage() {
  const params = useParams();
  const parsed = Number(params.callId);
  const callId = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  const { detail, loading, error } = useLiveCall(callId);
  const live = detail?.call.live ?? false;
  const start = detail === undefined ? null : Date.parse(detail.call.startedAt);
  const ticking = useElapsedSeconds(start !== null && !Number.isNaN(start) ? start : null, live);
  const elapsed = live ? ticking : (detail?.call.durationS ?? ticking);

  return (
    <>
      <Link to="/app/live" className="live-back">
        <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}>
          <Icon name="chevronRight" size={14} />
        </span>
        Live calls
      </Link>
      {callId === null && <EmptyState title="That call does not exist">Choose a call from the live calls list.</EmptyState>}
      {error !== undefined && detail === undefined && (
        <Banner tone="danger">This call could not be loaded. {error.message}</Banner>
      )}
      {loading && detail === undefined && error === undefined && callId !== null && (
        <LoadingRegion what="the call">
          <DetailSkeleton />
        </LoadingRegion>
      )}
      {detail !== undefined && (
        <>
          <Header detail={detail} elapsed={elapsed} />
          <div className="live-columns">
            <Card
              className="live-transcript-card"
              title="Conversation"
              action={<span className="live-caption">{live ? 'Updates as they talk' : 'Call ended'}</span>}
            >
              <LiveTranscript turns={detail.turns} tools={detail.tools} callerLabel={detail.call.personName.split(' ')[0] ?? 'Caller'} follow={live} />
              {!live && (
                <div style={{ marginTop: 16 }}>
                  <Link className={buttonClass('primary')} to={`/app/calls/${String(detail.call.id)}`}>
                    Open call summary
                  </Link>
                </div>
              )}
            </Card>
            <aside className="live-side" aria-label="Call context">
              <ReplyCard turns={detail.turns} />
              <Card title="Safety checks">
                <p className="live-note">
                  Wren says she is an AI and does not give medical advice. If something sounds wrong she hands the call to whoever is on
                  duty. If nobody answers in 20 seconds she tells the caller a coordinator will ring back and raises an alert.
                </p>
              </Card>
            </aside>
          </div>
        </>
      )}
    </>
  );
}
