import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { PublicConfig } from '@shared/api-types';
import { useApi } from '../../api/client';
import { Banner } from '../../components';
import { CallLayout } from '../../components/call';
import { hangUpGuestCall, resetGuestCall, startGuestCall, useGuestCall } from '../live/guestCallSession';

const BUTTON = 'inline-flex h-14 cursor-pointer items-center justify-center rounded-full border-0 px-8 text-base font-medium';

export function BrowserCallPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data: config } = useApi<PublicConfig>('/api/public-config');
  const snap = useGuestCall();
  const wantsDemo = params.get('as') === 'margaret';
  const demoName = config?.demoResident?.preferredName;
  const demo = wantsDemo && demoName !== undefined;
  const busy = snap.phase === 'microphone' || snap.phase === 'connecting';

  // Hand over to the transcript page as soon as Wren picks up. The call itself lives in the session module.
  useEffect(() => {
    if (snap.phase === 'connected' && snap.viewKey !== null) {
      void navigate(`/try/call/${snap.viewKey}`, { replace: true });
    }
  }, [snap.phase, snap.viewKey, navigate]);

  // A finished call from an earlier visit should not show its old state.
  useEffect(() => {
    resetGuestCall();
  }, []);

  const close = () => {
    if (busy) hangUpGuestCall();
    void navigate('/');
  };

  const card = busy ? (
    <>
      <span aria-hidden="true" className="call-pulse inline-flex size-[120px] items-center justify-center rounded-full bg-sand">
        <img src="/brand/logo/warmcall-symbol.svg" alt="" className="size-[60px]" />
      </span>
      <div role="status">
        <h1 className="m-0 text-[26px] leading-8">Connecting…</h1>
        <p className="m-0 mt-1 text-sm text-muted">
          {snap.phase === 'microphone' ? 'Waiting for you to allow the microphone…' : 'Connecting to Wren…'}
        </p>
      </div>
      <button type="button" onClick={hangUpGuestCall} className={`${BUTTON} border border-line bg-white text-ink hover:bg-sand`}>
        Cancel
      </button>
    </>
  ) : (
    <>
      <span aria-hidden="true" className="inline-flex size-[120px] items-center justify-center rounded-full bg-sand">
        <img src="/brand/logo/warmcall-symbol.svg" alt="" className="size-[60px]" />
      </span>
      <div>
        <h1 className="m-0 text-[26px] leading-8">Talk to Wren</h1>
        <p className="m-0 mt-1 text-sm text-muted">
          {demo
            ? `You'll be ${demoName}${demoName === 'Margaret' ? ', 81' : ''}. Wren knows her story.`
            : 'No phone needed. Your browser will ask to use the microphone, then Wren picks up.'}
        </p>
      </div>
      {wantsDemo && demoName === undefined && config !== undefined && (
        <Banner tone="info">The resident demo is not set up right now, so this will be a normal browser call.</Banner>
      )}
      {snap.phase === 'error' && snap.error !== null && <Banner tone="danger">{snap.error}</Banner>}
      {snap.phase === 'ended' && <Banner tone="info">The call ended before Wren picked up. You can try again.</Banner>}
      <button
        type="button"
        onClick={() => {
          void startGuestCall(demo);
        }}
        className={`${BUTTON} bg-ember text-ink hover:bg-ember-deep hover:text-white`}
      >
        {snap.phase === 'error' || snap.phase === 'ended' ? 'Try again' : 'Start call'}
      </button>
      <p className="m-0 text-xs text-muted">Uses your microphone · up to 4 minutes</p>
      <p className="m-0 max-w-[320px] text-xs leading-[18px] text-muted">
        Wren is an AI. Try interrupting her, ask her to call at another time, or ask for a person. This is a demo with fictional data,
        not for emergencies.
      </p>
    </>
  );

  return <CallLayout seconds={null} onClose={close} card={card} />;
}
