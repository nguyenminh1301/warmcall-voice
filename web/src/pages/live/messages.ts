/** Plain-words messages for failures on the public pages. */

const LIMIT_WORDS = 'You can still call the phone number shown on the home page.';

interface ErrorLike {
  name?: unknown;
  code?: unknown;
  status?: unknown;
  body?: unknown;
  message?: unknown;
}

function bodyText(body: unknown): string {
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    const parts = [record.error, record.reason, record.message].filter((v): v is string => typeof v === 'string');
    return parts.join(' ').toLowerCase();
  }
  return typeof body === 'string' ? body.toLowerCase() : '';
}

/** Explains why a browser call could not start or stopped, without technical codes. */
export function describeCallError(error: unknown): string {
  const e: ErrorLike = typeof error === 'object' && error !== null ? error : {};
  const name = typeof e.name === 'string' ? e.name : '';
  const code = typeof e.code === 'number' ? e.code : undefined;
  const status = typeof e.status === 'number' ? e.status : undefined;
  const text = `${bodyText(e.body)} ${typeof e.message === 'string' ? e.message.toLowerCase() : ''}`;

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || code === 31208 || code === 31401) {
    return 'The microphone is blocked. Allow microphone access for this site in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || code === 31201 || code === 31402) {
    return 'No microphone was found. Plug one in or check that another app is not using it, then try again.';
  }
  if (name === 'NotReadableError') {
    return 'The microphone is busy in another app. Close that app and try again.';
  }
  if (status === 429 || /daily|cap|limit|too many|rate/.test(text)) {
    return `Browser calls have reached their limit for now. Please try again later. ${LIMIT_WORDS}`;
  }
  if (status === 503 || /disabled|unavailable|paused/.test(text)) {
    return `Browser calls are switched off right now. ${LIMIT_WORDS}`;
  }
  if (status === 403 || status === 401) {
    return `This browser is not allowed to place a call. ${LIMIT_WORDS}`;
  }
  if (code === 31005 || code === 53000 || code === 53405) {
    return 'The connection to the call service dropped. Check your internet connection and try again.';
  }
  return 'The call could not start. Try again in a moment.';
}
