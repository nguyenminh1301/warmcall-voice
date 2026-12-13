import { useCallback, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { AlertItem, CallSummary, ServerEvent } from '@shared/api-types';
import { UNAUTHORIZED_EVENT, useApi, useEventStream } from './api/client';
import { AppShell } from './components/AppShell';
import { PublicShell } from './components/PublicShell';
import { Placeholder } from './pages/Placeholder';
import { AlertsPage } from './pages/app/Alerts';
import { CallDetailPage } from './pages/app/CallDetail';
import { CallsPage } from './pages/app/Calls';
import { HandoffPage } from './pages/app/Handoff';
import { LiveCallPage } from './pages/app/LiveCall';
import { LiveCallsPage } from './pages/app/LiveCalls';
import { ModelsPage } from './pages/app/Models';
import { ResidentPage } from './pages/app/Resident';
import { ResidentsPage } from './pages/app/Residents';
import { SchedulePage } from './pages/app/Schedule';
import { SettingsPage } from './pages/app/Settings';
import { SignInPage } from './pages/app/SignIn';
import { TodayPage } from './pages/app/Today';
import { useAdmin } from './pages/app/shared/useAdmin';
import { BrowserCallPage } from './pages/public/BrowserCall';
import { GuestCallPage } from './pages/public/GuestCall';
import { TryItPage } from './pages/public/TryIt';

/** Where the sign-in page sends the visitor back to after the key is accepted. */
function signInPath(pathname: string, search: string): string {
  return `/app/sign-in?next=${encodeURIComponent(pathname + search)}`;
}

/**
 * Care-team layout: the whole care app needs the admin key. It keeps the sidebar badges (live calls,
 * open alerts) current from the event stream, and returns to sign-in when the session ends.
 */
function AppLayout() {
  const { admin, ready } = useAdmin();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const live = useApi<CallSummary[]>(admin ? '/api/calls?status=in_progress' : null);
  const alerts = useApi<AlertItem[]>(admin ? '/api/alerts?status=open' : null);
  const reloadLive = live.reload;
  const reloadAlerts = alerts.reload;
  const onEvent = useCallback(
    (event: ServerEvent) => {
      if (event.event === 'call.started' || event.event === 'call.ended') reloadLive();
      if (event.event === 'alert.created') reloadAlerts();
    },
    [reloadLive, reloadAlerts],
  );
  useEventStream(onEvent, { enabled: admin });
  useEffect(() => {
    const onUnauthorized = () => {
      void navigate(signInPath(pathname, search), { replace: true });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, [navigate, pathname, search]);

  if (!ready) return <div style={{ minHeight: '100vh' }} aria-busy="true" />;
  if (!admin) return <Navigate replace to={signInPath(pathname, search)} />;
  return (
    <AppShell liveCalls={live.data?.length ?? 0} openAlerts={alerts.data?.length ?? 0}>
      <Outlet />
    </AppShell>
  );
}

function PublicLayout() {
  return (
    <PublicShell>
      <Outlet />
    </PublicShell>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/app/sign-in" element={<SignInPage />} />
      <Route path="/app" element={<AppLayout />}>
        <Route index element={<TodayPage />} />
        <Route path="live" element={<LiveCallsPage />} />
        <Route path="live/:callId" element={<LiveCallPage />} />
        <Route path="handoff" element={<HandoffPage />} />
        <Route path="residents" element={<ResidentsPage />} />
        <Route path="residents/:id" element={<ResidentPage />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route path="calls" element={<CallsPage />} />
        <Route path="calls/:id" element={<CallDetailPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="models" element={<ModelsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Placeholder title="Page not found" note="There is no such page in the care app." />} />
      </Route>
      {/* The call screens draw their own top bar, so they sit outside the public site shell. */}
      <Route path="/try/call" element={<BrowserCallPage />} />
      <Route path="/try/call/:viewKey" element={<GuestCallPage />} />
      <Route element={<PublicLayout />}>
        <Route path="/" element={<TryItPage />} />
        <Route path="*" element={<Placeholder title="Page not found" note="There is no such page." />} />
      </Route>
    </Routes>
  );
}
