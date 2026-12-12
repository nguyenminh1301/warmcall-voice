import { useSyncExternalStore } from 'react';
import { Call, Device } from '@twilio/voice-sdk';
import type { GuestVoiceTokenRequest, GuestVoiceTokenResponse } from '@shared/api-types';
import { apiSend } from '../../api/client';
import { describeCallError } from './messages';

export type GuestPhase = 'idle' | 'microphone' | 'connecting' | 'connected' | 'ended' | 'error';

export interface GuestCallSnapshot {
  phase: GuestPhase;
  viewKey: string | null;
  /** True for "Talk as Margaret". */
  demo: boolean;
  /** Milliseconds since epoch when the call was requested. */
  requestedAtMs: number | null;
  /** Milliseconds since epoch when the call was answered. */
  connectedAtMs: number | null;
  muted: boolean;
  error: string | null;
  /** True once the number and token were obtained. */
  tokenReady: boolean;
  micReady: boolean;
}

const INITIAL: GuestCallSnapshot = {
  phase: 'idle',
  viewKey: null,
  demo: false,
  requestedAtMs: null,
  connectedAtMs: null,
  muted: false,
  error: null,
  tokenReady: false,
  micReady: false,
};

/*
 * The browser call outlives the page that starts it: the connect page hands over to the transcript page, so the
 * Twilio device and call live here at module level instead of inside a component.
 */
let snapshot: GuestCallSnapshot = INITIAL;
let device: Device | null = null;
let activeCall: Call | null = null;
/** Bumped on every start and hang-up so a superseded start stops after its next await. */
let attempt = 0;
const listeners = new Set<() => void>();

function update(patch: Partial<GuestCallSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): GuestCallSnapshot {
  return snapshot;
}

export function useGuestCall(): GuestCallSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}

function teardown(): void {
  activeCall = null;
  if (device !== null) {
    device.destroy();
    device = null;
  }
}

function fail(error: unknown): void {
  teardown();
  update({ phase: 'error', error: describeCallError(error) });
}

function finish(): void {
  teardown();
  if (snapshot.phase === 'connecting' || snapshot.phase === 'connected') {
    // Hanging up before the call was answered is a cancel, not a failure.
    update({ phase: 'ended', muted: false });
  }
}

/** Asks for the microphone, gets a guest token, and dials Wren. Resolves once dialling has started. */
export async function startGuestCall(demo: boolean): Promise<void> {
  if (snapshot.phase === 'microphone' || snapshot.phase === 'connecting' || snapshot.phase === 'connected') return;
  attempt += 1;
  const mine = attempt;
  snapshot = { ...INITIAL, phase: 'microphone', demo, requestedAtMs: Date.now() };
  update({});
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    if (mine !== attempt) return;
    update({ micReady: true, phase: 'connecting' });

    const body: GuestVoiceTokenRequest = demo ? { as: 'demo-resident' } : {};
    const granted = await apiSend<GuestVoiceTokenResponse>('POST', '/api/guest-voice-token', body);
    if (mine !== attempt) return;
    update({ tokenReady: true, viewKey: granted.viewKey });

    const created = new Device(granted.token, {
      closeProtection: true,
      codecPreferences: [Call.Codec.Opus, Call.Codec.PCMU],
    });
    device = created;
    created.on('error', fail);
    const call = await created.connect({ params: {} });
    if (mine !== attempt) {
      // Hung up while the connection was being set up.
      call.disconnect();
      return;
    }
    activeCall = call;
    call.on('accept', () => {
      update({ phase: 'connected', connectedAtMs: Date.now() });
    });
    call.on('disconnect', finish);
    call.on('cancel', finish);
    call.on('reject', finish);
    call.on('error', fail);
  } catch (error) {
    if (mine === attempt) fail(error);
  }
}

export function hangUpGuestCall(): void {
  if (activeCall !== null) {
    activeCall.disconnect();
    return;
  }
  if (snapshot.phase === 'microphone' || snapshot.phase === 'connecting') {
    attempt += 1;
    teardown();
    update({ phase: 'ended' });
  }
}

export function toggleGuestMute(): void {
  if (activeCall === null) return;
  const next = !snapshot.muted;
  activeCall.mute(next);
  update({ muted: next });
}

/** Clears an ended or failed call so the connect page can start fresh. */
export function resetGuestCall(): void {
  if (snapshot.phase === 'ended' || snapshot.phase === 'error' || snapshot.phase === 'idle') {
    snapshot = INITIAL;
    update({});
  }
}
