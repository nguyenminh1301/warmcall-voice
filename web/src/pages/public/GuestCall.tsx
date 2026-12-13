import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Banner } from '../../components';
import { CallControls, CallLayout, Captions, QuickActions, WhoCard } from '../../components/call';
import { coordinatorFrom } from '../../components/call/coordinator';
import { formatClock } from '../live/format';
import { hangUpGuestCall, toggleGuestMute, useGuestCall } from '../live/guestCallSession';
import { useElapsedSeconds, useLiveCall, useOwnCall } from '../live/hooks';

const BUTTON = 'inline-flex h-14 cursor-pointer items-center justify-center rounded-full px-8 text-base font-medium no-underline';

export function GuestCallPage() {
  const { viewKey = '' } = useParams();
  const navigate = useNavigate();
  const snap = useGuestCall();
  const mine = snap.viewKey === viewKey;
  const inCall = mine && (snap.phase === 'connected' || snap.phase === 'connecting' || snap.phase === 'microphone');
  const callEnded = mine && (snap.phase === 'ended' || snap.phase === 'error');
  const demo = mine && snap.demo;
  const since = mine ? (snap.requestedAtMs ?? 0) : 0;

  const lookup = useOwnCall(viewKey, demo, since, viewKey !== '');
  const { detail, error } = useLiveCall(lookup.callId, viewKey);

  const callLive = detail?.call.live ?? false;
  const connected = mine && snap.phase === 'connected';
  const elapsed = useElapsedSeconds(snap.connectedAtMs, connected);
  const transcriptEnded = detail !== undefined && !callLive;
  const ended = callEnded || (!inCall && transcriptEnded);

  const [captionsOn, setCaptionsOn] = useState(true);
  const [keepWithWren, setKeepWithWren] = useState(false);

  const handoff = detail?.call.handoffStatus ?? null;
  // A new transfer attempt after "Keep talking with Wren" asks for the choice again.
  useEffect(() => {
    if (handoff !== 'unanswered') setKeepWithWren(false);
  }, [handoff]);
  const coordinator = coordinatorFrom(detail?.tools ?? []);
  const duration = detail?.call.durationS ?? elapsed ?? 0;

  const close = () => {
    if (inCall) hangUpGuestCall();
    void navigate('/');
  };

  const noAnswer = inCall && handoff === 'unanswered' && !keepWithWren;
  const who = handoff === 'connected' ? 'person' : handoff === 'requested' || handoff === 'ringing' ? 'handoff' : 'wren';

  let card;
  if (ended) {
    card = (
      <>
        <div>
          <h1 className="m-0 text-[26px] leading-8">Call ended · {formatClock(duration)}</h1>
          <p className="m-0 mt-1 text-sm text-muted">
            {snap.phase === 'error' && mine && snap.error !== null
              ? snap.error
              : mine || transcriptEnded
                ? 'Thanks for talking with Wren. The transcript stays on this page.'
                : 'This page shows the transcript of one browser call. The call itself runs in the tab where it was started.'}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <a href="#call-captions" onClick={() => { setCaptionsOn(true); }} className={`${BUTTON} border border-line bg-white text-ink hover:bg-sand`}>
            Read the summary
          </a>
          <Link to="/try/call" className={`${BUTTON} bg-ember text-ink hover:bg-ember-deep hover:text-white`}>
            Call again
          </Link>
        </div>
      </>
    );
  } else if (inCall && snap.phase !== 'connected') {
    card = (
      <>
        <span aria-hidden="true" className="call-pulse inline-flex size-[120px] items-center justify-center rounded-full bg-sand">
          <img src="/brand/logo/warmcall-symbol.svg" alt="" className="size-[60px]" />
        </span>
        <div role="status">
          <h1 className="m-0 text-[26px] leading-8">Connecting…</h1>
        </div>
        <button type="button" onClick={hangUpGuestCall} className={`${BUTTON} border border-line bg-white text-ink hover:bg-sand`}>
          Cancel
        </button>
      </>
    );
  } else if (noAnswer) {
    card = (
      <>
        <WhoCard mode="wren" seconds={elapsed ?? 0} muted={snap.muted} coordinator={coordinator} />
        <div role="status">
          <h1 className="m-0 text-[26px] leading-8">
            {coordinator.name === null ? 'Nobody is free right now' : `${coordinator.name.split(' ')[0] ?? coordinator.name} is on another call`}
          </h1>
          <p className="m-0 mt-1 text-sm text-muted">She'll call you back within the hour</p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <a href="tel:988" className={`${BUTTON} border border-line bg-white text-ink hover:bg-sand`}>
            Call 988
          </a>
          <button
            type="button"
            onClick={() => {
              setKeepWithWren(true);
            }}
            className={`${BUTTON} border-0 bg-ember text-ink hover:bg-ember-deep hover:text-white`}
          >
            Keep talking with Wren
          </button>
        </div>
      </>
    );
  } else if (inCall) {
    card = (
      <>
        <WhoCard mode={who} seconds={elapsed ?? 0} muted={snap.muted} coordinator={coordinator} />
        {snap.muted && <p className="m-0 text-sm text-muted">You are muted. Wren cannot hear you.</p>}
        <CallControls
          muted={snap.muted}
          onToggleMute={toggleGuestMute}
          muteDisabled={snap.phase !== 'connected'}
          captionsOn={captionsOn}
          onToggleCaptions={() => {
            setCaptionsOn((on) => !on);
          }}
          onEnd={hangUpGuestCall}
        />
        <QuickActions />
        <p className="m-0 max-w-[320px] text-xs leading-[18px] text-muted">
          Wren is an AI. Try interrupting her, ask her to call at another time, or ask for a person. Demo data only, not for
          emergencies.
        </p>
      </>
    );
  } else {
    card = (
      <>
        <div>
          <h1 className="m-0 text-[26px] leading-8">Your call</h1>
          <p className="m-0 mt-1 text-sm text-muted">
            This page shows the transcript of one browser call. The call itself runs in the tab where it was started.
          </p>
        </div>
        <Link to="/try/call" className={`${BUTTON} bg-ember text-ink hover:bg-ember-deep hover:text-white`}>
          Call again
        </Link>
      </>
    );
  }

  const captions = (
    <section id="call-captions" aria-labelledby="cap-h" className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="cap-h" className="m-0 text-sm font-medium">
          Live captions
        </h2>
        <a href={`/try/call/${viewKey}`} className="ml-auto text-[13px] text-muted">
          Your private link to this transcript
        </a>
      </div>
      {error !== undefined && detail === undefined ? (
        <Banner tone="danger">The transcript could not be loaded. {error.message}</Banner>
      ) : lookup.notFound && detail === undefined ? (
        <p className="m-0 text-muted">We could not find a call for this link. Links only work for the call they were made for.</p>
      ) : (
        <Captions
          turns={detail?.turns ?? []}
          follow={callLive}
          visible={captionsOn}
          empty={inCall ? 'Captions appear here as soon as Wren starts talking.' : 'Looking for your call…'}
        />
      )}
      <p className="m-0 text-xs text-muted">Keep this link private. Anyone who has it can read this call.</p>
    </section>
  );

  return <CallLayout seconds={connected ? (elapsed ?? 0) : null} onClose={close} card={card} captions={captions} />;
}
