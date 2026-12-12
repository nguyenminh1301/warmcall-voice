import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { PublicConfig } from '@shared/api-types';
import { useApi } from '../../api/client';
import { Banner, Button, buttonClass } from '../../components';
import { hangUpGuestCall, resetGuestCall, startGuestCall, useGuestCall } from '../live/guestCallSession';
import './public-pages.css';

function Steps({ micReady, tokenReady, phase }: { micReady: boolean; tokenReady: boolean; phase: string }) {
  const items = [
    { label: 'Microphone', done: micReady, current: phase === 'microphone' },
    { label: 'Number', done: tokenReady, current: phase === 'connecting' && !tokenReady },
    { label: 'Call', done: phase === 'connected', current: phase === 'connecting' && tokenReady },
  ];
  return (
    <ol className="call-steps" aria-label="Call progress">
      {items.map((item, index) => (
        <li key={item.label} {...(item.current ? { 'aria-current': 'step' as const } : {})}>
          {item.done ? '✓ ' : ''}
          {item.label}
          {index < items.length - 1 ? ' ·' : ''}
        </li>
      ))}
    </ol>
  );
}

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

  return (
    <div className="call-page-shell">
      <div className="call-page">
        <section className="call-card" aria-labelledby="bc-h">
          <Steps micReady={snap.micReady} tokenReady={snap.tokenReady} phase={snap.phase} />
          <div>
            <h1 id="bc-h">{demo ? `Talk as ${demoName}` : 'Call Wren from your browser'}</h1>
            <p className="call-sub">
              {demo
                ? `You play ${demoName}, a resident who lives alone. Wren knows her history and will ask about it.`
                : 'No phone needed. Your browser will ask to use the microphone, then Wren picks up.'}
            </p>
          </div>
          {wantsDemo && demoName === undefined && config !== undefined && (
            <Banner tone="info">The resident demo is not set up right now, so this will be a normal browser call.</Banner>
          )}
          {snap.phase === 'error' && snap.error !== null && <Banner tone="danger">{snap.error}</Banner>}
          {snap.phase === 'ended' && <Banner tone="info">The call ended before Wren picked up. You can try again.</Banner>}
          <div className="call-controls">
            {busy ? (
              <button type="button" className="call-end" onClick={hangUpGuestCall}>
                Cancel
              </button>
            ) : (
              <Button
                variant="primary"
                size="lg"
                className="call-start"
                onClick={() => {
                  void startGuestCall(demo);
                }}
              >
                {snap.phase === 'error' || snap.phase === 'ended' ? 'Try again' : 'Allow microphone and call'}
              </Button>
            )}
          </div>
          {busy && (
            <p className="call-sub" role="status">
              {snap.phase === 'microphone' ? 'Waiting for you to allow the microphone…' : 'Connecting to Wren…'}
            </p>
          )}
          <p className="call-fine">
            Wren is an AI. Try interrupting her, ask her to call at another time, or ask for a person. This is a demo with fictional data,
            not for emergencies.
          </p>
          <Link className={buttonClass('ghost', 'sm')} to="/">
            Back to the home page
          </Link>
        </section>
      </div>
    </div>
  );
}
