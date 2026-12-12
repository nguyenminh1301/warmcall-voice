import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { Icon, type IconName } from './Icon';
import './shell.css';

interface NavEntry {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
  badge?: 'live' | 'alerts';
}

interface NavGroup {
  heading: string;
  items: NavEntry[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Care',
    items: [
      { to: '/app', label: 'Today', icon: 'today', end: true },
      { to: '/app/live', label: 'Live calls', icon: 'live', badge: 'live' },
      { to: '/app/schedule', label: 'Schedule', icon: 'schedule' },
    ],
  },
  {
    heading: 'People',
    items: [
      { to: '/app/residents', label: 'Residents', icon: 'residents' },
      { to: '/app/calls', label: 'Call history', icon: 'calls' },
      { to: '/app/alerts', label: 'Alerts', icon: 'alerts', badge: 'alerts' },
    ],
  },
  {
    heading: 'System',
    items: [
      { to: '/app/models', label: 'Model health', icon: 'models' },
      { to: '/app/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

function pageTitle(pathname: string): string {
  const entries = NAV_GROUPS.flatMap((group) => group.items).filter((item) => item.to !== '/app');
  const match = entries.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  if (match) return match.label;
  if (pathname.startsWith('/app/handoff')) return 'Incoming transfer';
  if (pathname.startsWith('/app/sign-in')) return 'Sign in';
  return 'Today';
}

interface AppShellProps {
  /** Number of calls in progress, shown as the ember badge on "Live calls". Hidden at zero. */
  liveCalls?: number;
  /** Number of open alerts, shown as the dark badge on "Alerts". Hidden at zero. */
  openAlerts?: number;
  /** Whether the visitor holds an admin session. */
  admin?: boolean;
  children: ReactNode;
}

export function AppShell({ liveCalls = 0, openAlerts = 0, admin = false, children }: AppShellProps) {
  const { pathname } = useLocation();
  const counts = { live: liveCalls, alerts: openAlerts };

  return (
    <div className="app-shell">
      <nav aria-label="Main" className="app-sidebar">
        <div className="app-brand">
          <img src="/brand/logo/warmcall-horizontal.svg" alt="WarmCall" />
          <span className="app-tag">Care team</span>
        </div>
        {NAV_GROUPS.map((group) => (
          <div key={group.heading} style={{ display: 'contents' }}>
            <p className="app-nav-group">{group.heading}</p>
            {group.items.map((item) => {
              const count = item.badge === undefined ? 0 : counts[item.badge];
              return (
                <NavLink key={item.to} to={item.to} end={item.end ?? false} className="app-nav-link">
                  <Icon name={item.icon} />
                  {item.label}
                  {count > 0 && (
                    <span
                      className={item.badge === 'live' ? 'wc-count wc-count-live' : 'wc-count'}
                      aria-label={`${String(count)} ${item.badge === 'live' ? 'live' : 'open'}`}
                    >
                      {count}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
        <div className="app-sidebar-foot">
          <p style={{ padding: '0 10px', fontSize: 12, lineHeight: '18px', color: 'var(--ink-faint)' }}>
            Demo data. Sunrise Care and its residents are fictional.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, borderTop: '1px solid var(--line)' }}>
            <img
              src="/brand/photos/dana.jpg"
              alt=""
              style={{ flex: 'none', width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', background: 'var(--avatar-2)' }}
            />
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 14, fontWeight: 500 }}>Dana Ruiz</p>
              <p style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Care coordinator · on duty</p>
            </div>
          </div>
        </div>
      </nav>
      <div className="app-main-column">
        <header className="app-topbar">
          <button type="button" className="wc-icon-btn" aria-label="Collapse sidebar">
            <Icon name="sidebar" />
          </button>
          <span className="app-topbar-divider" aria-hidden="true" />
          <span style={{ fontSize: 14 }}>{pageTitle(pathname)}</span>
          <label className="app-search">
            <Icon name="search" size={16} />
            <span className="sr-only">Search residents and calls</span>
            <input type="search" placeholder="Search" />
            <span className="wc-kbd" aria-hidden="true">
              ⌘K
            </span>
          </label>
          <span className="app-top-chip">
            <Icon name="shield" size={16} />
            Sunrise Care
          </span>
          {admin ? (
            <span className="wc-pill wc-pill-success wc-pill-dot">Admin</span>
          ) : (
            <Link to="/app/sign-in" className="app-top-chip">
              Sign in as admin
            </Link>
          )}
        </header>
        <main className="app-main">{children}</main>
      </div>
    </div>
  );
}
