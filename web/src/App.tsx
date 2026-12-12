import { Outlet, Route, Routes } from 'react-router';
import { AppShell } from './components/AppShell';
import { PublicShell } from './components/PublicShell';
import { Placeholder } from './pages/Placeholder';

function AppLayout() {
  return (
    <AppShell>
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
        <Route index element={<Placeholder title="Today" />} />
        <Route path="live" element={<Placeholder title="Live calls" />} />
        <Route path="live/:callId" element={<Placeholder title="Live call" />} />
        <Route path="handoff" element={<Placeholder title="Incoming transfer" />} />
        <Route path="residents" element={<Placeholder title="Residents" />} />
        <Route path="residents/:id" element={<Placeholder title="Resident" />} />
        <Route path="schedule" element={<Placeholder title="Schedule" />} />
        <Route path="calls" element={<Placeholder title="Call history" />} />
        <Route path="calls/:id" element={<Placeholder title="Call summary" />} />
        <Route path="alerts" element={<Placeholder title="Alerts" />} />
        <Route path="models" element={<Placeholder title="Model health" />} />
        <Route path="settings" element={<Placeholder title="Settings" />} />
        <Route path="sign-in" element={<Placeholder title="Sign in" />} />
        <Route path="*" element={<Placeholder title="Page not found" note="There is no such page in the care app." />} />
      </Route>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Placeholder title="Try WarmCall" />} />
        <Route path="/try/call" element={<Placeholder title="Browser call" />} />
        <Route path="/try/call/:viewKey" element={<Placeholder title="Your call" />} />
        <Route path="*" element={<Placeholder title="Page not found" note="There is no such page." />} />
      </Route>
    </Routes>
  );
}
