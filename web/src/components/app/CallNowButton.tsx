import { useState } from 'react';
import { ApiError, apiSend } from '../../api/client';
import type { CallNowResponse } from '@shared/api-types';
import { Button } from '../Button';
import { PhoneIcon } from './PhoneIcon';
import { ADMIN_ONLY_TITLE } from './AdminNote';
import './app-pages.css';

interface CallNowButtonProps {
  personId: number;
  personName: string;
  admin: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
  onQueued?: () => void;
}

/** Queues a manual call for a resident. Disabled with a hint unless the visitor is an admin. */
export function CallNowButton({ personId, personName, admin, disabled = false, size = 'md', onQueued }: CallNowButtonProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const send = () => {
    setBusy(true);
    setMessage(null);
    apiSend<CallNowResponse>('POST', `/api/people/${String(personId)}/call-now`)
      .then(() => {
        setMessage(`Call to ${personName} queued.`);
        onQueued?.();
      })
      .catch((cause: unknown) => {
        if (cause instanceof ApiError && cause.status === 409) {
          setMessage('Outbound calls are paused, so no call was queued.');
        } else if (cause instanceof ApiError && cause.status === 401) {
          setMessage('Sign in as care team to place calls.');
        } else {
          setMessage(cause instanceof Error ? cause.message : 'The call could not be queued.');
        }
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
      <Button
        size={size}
        disabled={!admin || disabled || busy}
        title={admin ? undefined : ADMIN_ONLY_TITLE}
        aria-label={`Call ${personName} now`}
        onClick={send}
      >
        <PhoneIcon />
        Call now
      </Button>
      {message !== null && (
        <span className="ap-hint" role="status">
          {message}
        </span>
      )}
    </span>
  );
}
