import { useCallback, useEffect, useRef, useState } from 'react';
import type { EventName, EventPayloads, ServerEvent } from '@shared/api-types';

/** Fired on `window` when a care API request is refused for lack of an admin session. */
export const UNAUTHORIZED_EVENT = 'warmcall:unauthorized';

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown = undefined;
  if (text !== '') {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (response.status === 401 && path !== '/api/admin/session') {
    // The admin session ended (expired or the server restarted); the care app returns to sign-in.
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }
  if (!response.ok) {
    const detail =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String(parsed.error)
        : response.statusText;
    throw new ApiError(response.status, detail, parsed);
  }
  return parsed as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>('GET', path);
}

export function apiSend<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return request<T>(method, path, body);
}

export interface UseApiResult<T> {
  data: T | undefined;
  error: ApiError | Error | undefined;
  loading: boolean;
  reload: () => void;
}

/** Loads `path` with GET and reloads when the path changes or `reload` is called. Pass null to skip. */
export function useApi<T>(path: string | null): UseApiResult<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [loading, setLoading] = useState(path !== null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    setLoading(true);
    apiGet<T>(path)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(undefined);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  const reload = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  return { data, error, loading, reload };
}

const EVENT_NAMES: EventName[] = [
  'call.started',
  'call.turn',
  'call.tool',
  'call.interrupt',
  'call.ended',
  'alert.created',
  'handoff.ringing',
  'handoff.connected',
  'handoff.unanswered',
];

export interface EventStreamOptions {
  /** Set to false to keep the stream closed (for example before sign-in). */
  enabled?: boolean;
  /** Adds one guest call in full to the stream (browser guests watching their own call). */
  viewKey?: string;
}

/** Subscribes to GET /api/events for the lifetime of the component. EventSource reconnects on its own. */
export function useEventStream(
  onEvent: (event: ServerEvent) => void,
  options: EventStreamOptions = {},
): void {
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });
  const { viewKey, enabled = true } = options;

  useEffect(() => {
    if (!enabled) return;
    const url = viewKey === undefined ? '/api/events' : `/api/events?viewKey=${encodeURIComponent(viewKey)}`;
    const source = new EventSource(url);
    const listeners = EVENT_NAMES.map((name) => {
      const listener = (message: MessageEvent<string>) => {
        try {
          const data = JSON.parse(message.data) as EventPayloads[typeof name];
          handler.current({ event: name, data } as ServerEvent);
        } catch {
          // Ignore malformed payloads; the next event will arrive normally.
        }
      };
      source.addEventListener(name, listener as EventListener);
      return [name, listener] as const;
    });
    return () => {
      for (const [name, listener] of listeners) source.removeEventListener(name, listener as EventListener);
      source.close();
    };
  }, [viewKey, enabled]);
}
