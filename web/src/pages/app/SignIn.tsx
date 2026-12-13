import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiError, apiSend } from '../../api/client';
import type { AdminSessionRequest, AdminSessionResponse } from '@shared/api-types';
import { Banner, Button, TextField } from '../../components';
import { useAdmin } from './shared/useAdmin';

/** Only same-site care app paths are valid destinations after sign-in. */
export function safeNext(next: string | null): string {
  if (next !== null && next.startsWith('/app') && !next.startsWith('//') && !next.includes('\\')) return next;
  return '/app';
}

export function SignInPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const { admin } = useAdmin();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (token.trim() === '') {
      setError('Enter the admin key.');
      return;
    }
    setBusy(true);
    setError(null);
    const body: AdminSessionRequest = { token: token.trim() };
    apiSend<AdminSessionResponse>('POST', '/api/admin/session', body)
        .then(() => { void navigate(next, { replace: true }); })
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError && cause.status === 401 ? 'That key was not accepted.' : cause instanceof Error ? cause.message : 'Sign in failed.');
        setBusy(false);
      });
  };

  const signOut = () => {
    apiSend('DELETE', '/api/admin/session')
      .then(() => { window.location.assign('/app/sign-in'); })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Sign out failed.');
      });
  };

  return (
    <div className="ap-signin" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', padding: '40px 16px' }}>
      <form onSubmit={submit} style={{ width: 380, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 16 }} aria-labelledby="sign-in-title">
        <div>
          <h1 id="sign-in-title" style={{ margin: 0, fontSize: 34, lineHeight: '40px', fontWeight: 400 }}>Care team sign in</h1>
          <p className="ap-sub">
            The care app is for coordinators. Visitors can <Link to="/">try WarmCall</Link> without a key.
          </p>
        </div>
        {admin && <Banner tone="success">You are signed in as care team.</Banner>}
        {admin && (
          <Link to={next} className="wc-btn wc-btn-primary wc-btn-lg" style={{ justifyContent: 'center' }}>
            Open the care app
          </Link>
        )}
        <TextField
          label="Admin key"
          type="password"
          autoComplete="current-password"
          value={token}
          onChange={(event) => { setToken(event.target.value); }}
          help="The care app is for coordinators. Enter the admin key to open it."
        />
        {error !== null && <Banner tone="danger">{error}</Banner>}
        <Button type="submit" variant="primary" size="lg" disabled={busy} style={{ justifyContent: 'center' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        {admin && (
          <Button onClick={signOut}>Sign out</Button>
        )}
        <p className="ap-footnote" style={{ textAlign: 'center' }}>Fictional data · not a medical device · in an emergency call your local emergency number</p>
      </form>
    </div>
  );
}
