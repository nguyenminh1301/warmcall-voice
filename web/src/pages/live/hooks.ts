import { useCallback, useEffect, useState } from 'react';
import type { CallDetailResponse, CallSummary, ServerEvent } from '@shared/api-types';
import { apiGet, useApi, useEventStream } from '../../api/client';
import { applyCallEvent } from './format';

/** Re-renders every second while `active`; returns the current time in milliseconds. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return now;
}

/** Seconds since `startMs`, ticking while `running`. Null when there is no start. */
export function useElapsedSeconds(startMs: number | null, running: boolean): number | null {
  const now = useNow(running && startMs !== null);
  if (startMs === null) return null;
  return Math.max(0, Math.floor((now - startMs) / 1000));
}

export interface LiveCallState {
  detail: CallDetailResponse | undefined;
  loading: boolean;
  error: Error | undefined;
}

/**
 * Loads one call and keeps it current from the event stream. `viewKey` lets a browser guest read its own call.
 * Pass a null id to stay idle.
 */
export function useLiveCall(callId: number | null, viewKey?: string): LiveCallState {
  const query = viewKey === undefined ? '' : `?viewKey=${encodeURIComponent(viewKey)}`;
  const { data, error, loading } = useApi<CallDetailResponse>(callId === null ? null : `/api/calls/${String(callId)}${query}`);
  const [detail, setDetail] = useState<CallDetailResponse | undefined>(undefined);

  useEffect(() => {
    setDetail(data);
  }, [data]);

  const onEvent = useCallback((event: ServerEvent) => {
    setDetail((current) => (current === undefined ? current : applyCallEvent(current, event)));
  }, []);
  useEventStream(onEvent, viewKey === undefined ? {} : { viewKey });

  return { detail, loading, error };
}

const POLL_MS = 2000;
const MAX_POLLS = 15;

export interface OwnCallLookup {
  callId: number | null;
  /** True once the search gave up without finding the call. */
  notFound: boolean;
}

/**
 * Finds the call id behind a guest view key with `GET /api/calls?viewKey=`, polling until the call has
 * connected. The same key covers "Talk as Margaret" calls, which belong to the demo resident.
 */
export function useOwnCall(viewKey: string, demo: boolean, sinceMs: number, searching: boolean): OwnCallLookup {
  const [callId, setCallId] = useState<number | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!searching || callId !== null) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const attempt = async (): Promise<void> => {
      attempts += 1;
      let found: number | null = null;
      try {
        // The server returns only the call whose view key matches, resident demo calls included.
        const calls = await apiGet<CallSummary[]>(`/api/calls?viewKey=${encodeURIComponent(viewKey)}`);
        found = calls[0]?.id ?? null;
      } catch {
        // Try again on the next poll.
      }
      if (cancelled) return;
      if (found !== null) {
        setCallId(found);
        return;
      }
      if (attempts >= MAX_POLLS) {
        setNotFound(true);
        return;
      }
      timer = setTimeout(() => {
        void attempt();
      }, POLL_MS);
    };

    void attempt();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [viewKey, demo, sinceMs, searching, callId]);

  return { callId, notFound };
}
