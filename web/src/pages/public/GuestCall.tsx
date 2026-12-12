import { Link, useParams } from 'react-router';
import { Banner, Button, buttonClass } from '../../components';
import { LiveTranscript } from '../../components/live';
import { formatClock } from '../live/format';
import { hangUpGuestCall, toggleGuestMute, useGuestCall } from '../live/guestCallSession';
import { useElapsedSeconds, useLiveCall, useOwnCall } from '../live/hooks';
import './public-pages.css';

export function GuestCallPage() {
  const { viewKey = '' } = useParams();
  const snap = useGuestCall();
  const mine = snap.viewKey === viewKey;
  const inCall = mine && (snap.phase === 'connected' || snap.phase === 'connecting' || snap.phase === 'microphone');
  const callEnded = mine && (snap.phase === 'ended' || snap.phase === 'error');
  const demo = mine && snap.demo;
  const since = mine ? (snap.requestedAtMs ?? 0) : 0;

  const lookup = useOwnCall(viewKey, demo, since, viewKey !== '');
  const { detail, error } = useLiveCall(lookup.callId, viewKey);

  const callLive = detail?.call.live ?? false;
  const elapsed = useElapsedSeconds(snap.connectedAtMs, mine && snap.phase === 'connected');
  const transcriptEnded = detail !== undefined && !callLive;

  return (
    <div className="call-page-shell">
      <div className="call-page">
        <section className="call-card" aria-labelledby="gc-h">
          {inCall ? (
            <>
              <div className="call-ring" aria-hidden="true">
                <span className="wc-bead" />
                <div>
                  <p className="call-time">{formatClock(elapsed ?? 0)}</p>
                  <p className="call-sub">in the call</p>
                </div>
              </div>
              <div>
                <h1 id="gc-h">Talking with Wren</h1>
                <p className="call-sub">
                  {demo ? 'You are playing Margaret, 81, who lives alone.' : 'Say hello. She is listening.'}
                </p>
              </div>
              <div className="call-controls">
                <Button
                  size="lg"
                  aria-pressed={snap.muted}
                  onClick={toggleGuestMute}
                  disabled={snap.phase !== 'connected'}
                >
                  {snap.muted ? 'Unmute' : 'Mute'}
                </Button>
                <button type="button" className="call-end" onClick={hangUpGuestCall}>
                  End call
                </button>
              </div>
              {snap.muted && <p className="call-sub">You are muted. Wren cannot hear you.</p>}
            </>
          ) : (
            <>
              <div>
                <h1 id="gc-h">{callEnded || transcriptEnded ? 'The call has ended' : 'Your call'}</h1>
                <p className="call-sub">
                  {snap.phase === 'error' && mine && snap.error !== null
                    ? snap.error
                    : mine || transcriptEnded
                      ? 'Thanks for talking with Wren. The transcript stays on this page.'
                      : 'This page shows the transcript of one browser call. The call itself runs in the tab where it was started.'}
                </p>
              </div>
              <Link className={buttonClass('primary', 'lg')} to="/try/call">
                Call again
              </Link>
            </>
          )}
          <p className="call-fine">
            Wren is an AI. Try interrupting her, ask her to call at another time, or ask for a person. Demo data only, not for
            emergencies.
          </p>
        </section>

        <section className="call-captions" aria-labelledby="cap-h">
          <div className="call-captions-head">
            <h2 id="cap-h">Live captions</h2>
            <a href={`/try/call/${viewKey}`}>Your private link to this transcript</a>
          </div>
          <div className="call-captions-body">
            {error !== undefined && detail === undefined ? (
              <Banner tone="danger">The transcript could not be loaded. {error.message}</Banner>
            ) : detail !== undefined ? (
              <LiveTranscript turns={detail.turns} tools={detail.tools} callerLabel="You" follow={callLive} showLatency={false} showTools={false} />
            ) : lookup.notFound ? (
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                We could not find a call for this link. Links only work for the call they were made for.
              </p>
            ) : (
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                {inCall ? 'Captions appear here as soon as Wren starts talking.' : 'Looking for your call…'}
              </p>
            )}
          </div>
          <p className="call-fine" style={{ maxWidth: 'none' }}>
            Keep this link private. Anyone who has it can read this call.
          </p>
        </section>
      </div>
    </div>
  );
}
