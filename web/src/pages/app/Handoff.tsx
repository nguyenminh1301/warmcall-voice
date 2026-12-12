import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Call, Device } from '@twilio/voice-sdk';
import type { AdminSessionResponse, CallDetailResponse, HandoffRingingEvent, ServerEvent, VoiceTokenRequest, VoiceTokenResponse } from '@shared/api-types';
import { apiSend, useApi, useEventStream } from '../../api/client';
import { Avatar, Banner, Button, Card, EmptyState, Icon, StatusPill, buttonClass } from '../../components';
import { formatClock, residentPhoto } from '../live/format';
import { useElapsedSeconds } from '../live/hooks';
import { describeCallError } from '../live/messages';
import './handoff.css';

/** How long Wren holds the line before she gives up on a person (seconds). */
const RING_WINDOW_S = 20;

type DutyState = 'off' | 'starting' | 'on';

async function fetchCoordinatorToken(): Promise<VoiceTokenResponse> {
  const body: VoiceTokenRequest = { role: 'coordinator' };
  return apiSend<VoiceTokenResponse>('POST', '/api/voice-token', body);
}

function Softphone() {
  const [duty, setDuty] = useState<DutyState>('off');
  const [error, setError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<Call | null>(null);
  const [ringStartedAt, setRingStartedAt] = useState<number | null>(null);
  const [answeredAt, setAnsweredAt] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [handoff, setHandoff] = useState<HandoffRingingEvent | null>(null);
  const device = useRef<Device | null>(null);

  const { data: callDetail } = useApi<CallDetailResponse>(handoff === null ? null : `/api/calls/${String(handoff.callId)}`);

  const onEvent = useCallback((event: ServerEvent) => {
    if (event.event === 'handoff.ringing') setHandoff(event.data);
  }, []);
  useEventStream(onEvent);

  const stopDevice = useCallback(() => {
    const current = device.current;
    device.current = null;
    if (current !== null) {
      try {
        current.destroy();
      } catch {
        // The device may already be gone.
      }
    }
    setIncoming(null);
    setRingStartedAt(null);
    setAnsweredAt(null);
    setMuted(false);
  }, []);

  useEffect(() => stopDevice, [stopDevice]);

  const clearCall = useCallback(() => {
    setIncoming(null);
    setRingStartedAt(null);
    setAnsweredAt(null);
    setMuted(false);
  }, []);

  const goOnDuty = useCallback(async () => {
    setError(null);
    setDuty('starting');
    try {
      const { token } = await fetchCoordinatorToken();
      const created = new Device(token, { closeProtection: true, codecPreferences: [Call.Codec.Opus, Call.Codec.PCMU] });
      device.current = created;
      created.on('incoming', (call: Call) => {
        setIncoming(call);
        setRingStartedAt(Date.now());
        setAnsweredAt(null);
        call.on('cancel', clearCall);
        call.on('disconnect', clearCall);
        call.on('reject', clearCall);
        call.on('error', (cause: unknown) => {
          setError(describeCallError(cause));
          clearCall();
        });
      });
      created.on('error', (cause: unknown) => {
        setError(describeCallError(cause));
      });
      created.on('tokenWillExpire', () => {
        void fetchCoordinatorToken()
          .then((fresh) => {
            created.updateToken(fresh.token);
          })
          .catch(() => {
            setError('Your on-duty session is about to expire. Switch off duty and back on to keep receiving transfers.');
          });
      });
      await created.register();
      if (device.current !== created) return;
      setDuty('on');
    } catch (cause) {
      stopDevice();
      setDuty('off');
      setError(describeCallError(cause));
    }
  }, [clearCall, stopDevice]);

  const goOffDuty = useCallback(() => {
    stopDevice();
    setDuty('off');
  }, [stopDevice]);

  const accept = useCallback(() => {
    if (incoming === null) return;
    try {
      incoming.accept();
      setAnsweredAt(Date.now());
    } catch (cause) {
      setError(describeCallError(cause));
    }
  }, [incoming]);

  const decline = useCallback(() => {
    incoming?.reject();
    clearCall();
  }, [incoming, clearCall]);

  const hangUp = useCallback(() => {
    incoming?.disconnect();
    clearCall();
  }, [incoming, clearCall]);

  const toggleMute = useCallback(() => {
    if (incoming === null) return;
    const next = !muted;
    incoming.mute(next);
    setMuted(next);
  }, [incoming, muted]);

  const ringElapsed = useElapsedSeconds(ringStartedAt, incoming !== null && answeredAt === null);
  const talkElapsed = useElapsedSeconds(answeredAt, answeredAt !== null);

  const ringing = incoming !== null && answeredAt === null;
  const talking = incoming !== null && answeredAt !== null;
  const person = callDetail?.call;
  const personName = person?.personName ?? 'Someone';
  const info = handoff !== null && (incoming !== null || duty === 'on') ? handoff : null;

  return (
    <>
      <div className="handoff-duty">
        <button
          type="button"
          className="wc-switch"
          role="switch"
          aria-checked={duty === 'on'}
          disabled={duty === 'starting'}
          onClick={() => {
            if (duty === 'on') goOffDuty();
            else void goOnDuty();
          }}
        >
          <span aria-hidden="true" />
          On duty
        </button>
        <span className="live-caption" style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
          {duty === 'on'
            ? 'This browser tab will ring when Wren transfers a call. Keep it open.'
            : duty === 'starting'
              ? 'Connecting to the phone service…'
              : 'Switch on to receive transfers in this browser tab.'}
        </span>
      </div>
      {error !== null && <Banner tone="danger">{error}</Banner>}
      <div className="handoff-stage">
        {incoming === null ? (
          <div className="wc-dialog handoff-dialog">
            <div className="handoff-top">
              <StatusPill tone={duty === 'on' ? 'success' : 'neutral'}>{duty === 'on' ? 'Ready for transfers' : 'Off duty'}</StatusPill>
            </div>
            <h2 style={{ margin: 0, fontSize: 22, lineHeight: '28px', fontWeight: 400 }}>No transfer right now</h2>
            <p className="handoff-sub">
              {duty === 'on'
                ? 'When something sounds wrong, Wren holds the line and rings here. You will see who it is and why before you answer.'
                : 'Turn on duty above. Wren will only ring a browser that is on duty.'}
            </p>
            {info !== null && (
              <div className="handoff-reason">
                <p className="handoff-label">Latest transfer</p>
                <p>{info.reason}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="wc-dialog handoff-dialog" role="dialog" aria-labelledby="handoff-title">
            <div className="handoff-top">
              <StatusPill tone="danger">
                {talking
                  ? `On the call · ${formatClock(talkElapsed ?? 0)}`
                  : `Transfer · ${formatClock(Math.min(ringElapsed ?? 0, RING_WINDOW_S))} of ${formatClock(RING_WINDOW_S)}`}
              </StatusPill>
              <span className="handoff-side">{talking ? 'You are connected' : 'Wren is holding the line'}</span>
            </div>
            <div className="handoff-row">
              <Avatar name={personName} src={person ? residentPhoto(person.personName, person.personType) : null} size="lg" />
              <div>
                <h2 id="handoff-title">{person ? `${personName} needs a person` : 'A caller needs a person'}</h2>
                <p className="handoff-sub">
                  {person ? `${person.direction === 'inbound' ? 'Called in' : 'Wren called'}${person.maskedPhone !== null ? ` · number ${person.maskedPhone}` : ''}` : 'Loading who is calling…'}
                </p>
              </div>
            </div>
            <div className="handoff-reason">
              <p className="handoff-label">Why Wren is transferring</p>
              <p>{info?.reason ?? 'Wren has not sent a reason yet.'}</p>
            </div>
            {info !== null && info.summary !== '' && (
              <div className="handoff-reason">
                <p className="handoff-label">What was said so far</p>
                <p>{info.summary}</p>
              </div>
            )}
            {ringing && (
              <div className="handoff-actions">
                <Button onClick={decline}>Decline</Button>
                <Button variant="primary" onClick={accept}>
                  <Icon name="check" size={16} />
                  Accept
                </Button>
              </div>
            )}
            {talking && (
              <div className="handoff-actions">
                <Button onClick={toggleMute} aria-pressed={muted}>
                  {muted ? 'Unmute' : 'Mute'}
                </Button>
                <Button variant="danger" onClick={hangUp}>
                  End call
                </Button>
              </div>
            )}
            {ringing && (
              <p className="handoff-foot">
                If nobody answers in 20 seconds, Wren tells the caller a coordinator will call back within the hour, gives the 988 line,
                and raises an urgent alert.
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function HandoffPage() {
  const { data, loading, error } = useApi<AdminSessionResponse>('/api/admin/session');

  return (
    <>
      <h1 className="app-page-title">Incoming transfer</h1>
      {loading && data === undefined && <p style={{ color: 'var(--ink-muted)' }}>Checking your sign-in…</p>}
      {error !== undefined && data === undefined && <Banner tone="danger">Your sign-in could not be checked. {error.message}</Banner>}
      {data !== undefined && !data.admin && (
        <Card>
          <EmptyState
            title="Sign in to take transfers"
            action={
              <Link className={buttonClass('primary')} to="/app/sign-in">
                Sign in as admin
              </Link>
            }
          >
            Only a signed-in coordinator can answer calls Wren hands over.
          </EmptyState>
        </Card>
      )}
      {data?.admin === true && <Softphone />}
    </>
  );
}
