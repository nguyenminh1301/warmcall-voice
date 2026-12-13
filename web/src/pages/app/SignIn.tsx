import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, apiSend } from '../../api/client';
import type { AdminSessionRequest, AdminSessionResponse } from '@shared/api-types';
import { Banner, Button, TextField } from '../../components';
import { useAdmin } from './shared/useAdmin';

export function SignInPage() {
  const navigate = useNavigate();
  const { admin } = useAdmin();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (token.trim() === '') {
      setError('Enter the admin token.');
      return;
    }
    setBusy(true);
    setError(null);
    const body: AdminSessionRequest = { token: token.trim() };
    apiSend<AdminSessionResponse>('POST', '/api/admin/session', body)
      .then(() => navigate('/app'))
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError && cause.status === 401 ? 'That token was not accepted.' : cause instanceof Error ? cause.message : 'Sign in failed.');
        setBusy(false);
      });
  };

  const signOut = () => {
    apiSend('DELETE', '/api/admin/session')
      .then(() => navigate('/app'))
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Sign out failed.');
      });
  };

  return (
    <div className="ap-signin" style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}>
      <form onSubmit={submit} style={{ width: 380, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 16 }} aria-labelledby="sign-in-title">
        <div>
          <h1 id="sign-in-title" style={{ margin: 0, fontSize: 34, lineHeight: '40px', fontWeight: 400 }}>Care team sign in</h1>
          <p className="ap-sub">
            For coordinators. Visitors can <Link to="/">try WarmCall</Link> without an account.
          </p>
        </div>
        {admin && <Banner tone="success">You are signed in as care team.</Banner>}
        <TextField
          label="Admin token"
          type="password"
          autoComplete="current-password"
          value={token}
          onChange={(event) => { setToken(event.target.value); }}
          help="The demo dashboard is open to view. The token unlocks calling, alert actions, memory edits and settings."
        />
        {error !== null && <Banner tone="danger">{error}</Banner>}
        <Button type="submit" variant="primary" size="lg" disabled={busy} style={{ justifyContent: 'center' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        {admin && (
          <Button onClick={signOut}>Sign out</Button>
        )}
        <Link to="/app" className="wc-btn wc-btn-ghost" style={{ justifyContent: 'center' }}>
          View the demo dashboard
        </Link>
        <p className="ap-footnote" style={{ textAlign: 'center' }}>Fictional data · not a medical device · in an emergency call your local emergency number</p>
      </form>
    </div>
  );
}
