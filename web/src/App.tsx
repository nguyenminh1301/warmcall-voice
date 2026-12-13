import { useCallback } from 'react';
import { Outlet, Route, Routes } from 'react-router';
import type { AlertItem, CallSummary, ServerEvent } from '@shared/api-types';
import { useApi, useEventStream } from './api/client';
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

/** Care-team layout: keeps the sidebar badges (live calls, open alerts) current from the event stream. */
function AppLayout() {
  const { admin } = useAdmin();
  const live = useApi<CallSummary[]>('/api/calls?status=in_progress');
  const alerts = useApi<AlertItem[]>('/api/alerts?status=open');
  const reloadLive = live.reload;
  const reloadAlerts = alerts.reload;
  const onEvent = useCallback(
    (event: ServerEvent) => {
      if (event.event === 'call.started' || event.event === 'call.ended') reloadLive();
      if (event.event === 'alert.created') reloadAlerts();
    },
    [reloadLive, reloadAlerts],
  );
  useEventStream(onEvent);
  return (
    <AppShell liveCalls={live.data?.length ?? 0} openAlerts={alerts.data?.length ?? 0} admin={admin}>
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
        <Route path="sign-in" element={<SignInPage />} />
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
