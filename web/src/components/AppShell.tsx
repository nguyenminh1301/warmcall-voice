import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import type { CallSummary, PersonListItem, ServerEvent } from '@shared/api-types';
import { apiSend, useApi, useEventStream } from '../api/client';
import { Icon, type IconName } from './Icon';
import { SearchBox } from './SearchBox';
import './shell.css';

type ShellIconName = IconName | 'transfers';

interface NavEntry {
  to: string;
  label: string;
  icon: ShellIconName;
  end?: boolean;
  badge?: 'live' | 'transfers' | 'alerts';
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
      { to: '/app/handoff', label: 'Transfers', icon: 'transfers', badge: 'transfers' },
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
    heading: 'Setup',
    items: [
      { to: '/app/models', label: 'Call quality', icon: 'models' },
      { to: '/app/settings', label: 'Settings', icon: 'settings' },
    ],
  },
];

const SEARCH_PAGES = NAV_GROUPS.flatMap((group) => group.items).map((item) => ({ label: item.label, to: item.to }));

type ExtraIconName = 'transfers' | 'chevronUpDown' | 'arrowUpRight' | 'signOut' | 'signIn';

const EXTRA_ICON_PATHS: Record<ExtraIconName, ReactNode> = {
  transfers: <path d="M7 7h11l-3-3M17 17H6l3 3" />,
  chevronUpDown: <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />,
  arrowUpRight: <path d="M7 17 17 7M8 7h9v9" />,
  signOut: <path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9" />,
  signIn: <path d="M15 4h4v16h-4M8 8l-4 4 4 4M4 12h11" />,
};

function isExtraIcon(name: string): name is ExtraIconName {
  return name in EXTRA_ICON_PATHS;
}

/** Icons the shared icon set does not have. */
function ShellIcon({ name, size = 18 }: { name: ShellIconName | ExtraIconName; size?: number }) {
  if (!isExtraIcon(name)) return <Icon name={name} size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {EXTRA_ICON_PATHS[name]}
    </svg>
  );
}

/** A transfer is on its way to a coordinator and nobody has taken it yet. */
function isTransferWaiting(call: CallSummary): boolean {
  return call.live && (call.handoffStatus === 'requested' || call.handoffStatus === 'ringing');
}

function pageTitle(pathname: string, transferName: string | null): string {
  if (pathname.startsWith('/app/handoff')) return transferName === null ? 'Transfers' : `Transfers › ${transferName}`;
  const entries = NAV_GROUPS.flatMap((group) => group.items).filter((item) => item.to !== '/app');
  const match = entries.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  if (match) return match.label;
  if (pathname.startsWith('/app/sign-in')) return 'Sign in';
  return 'Today';
}

/** Below this width the sidebar becomes a sheet opened from the top bar. Keep in sync with shell.css. */
const DRAWER_QUERY = '(max-width: 1023.98px)';

function useDrawerMode(): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(DRAWER_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DRAWER_QUERY);
    const update = () => { setMatches(query.matches); };
    update();
    query.addEventListener('change', update);
    return () => { query.removeEventListener('change', update); };
  }, []);
  return matches;
}

const COLLAPSED_KEY = 'warmcall.sidebar.collapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0');
  } catch {
    // Storage can be blocked; the sidebar then simply forgets its state on reload.
  }
}

interface AppShellProps {
  /** Number of calls in progress, shown as the ember badge on "Live calls". Hidden at zero. */
  liveCalls?: number;
  /** Number of open alerts, shown as the neutral badge on "Alerts". Hidden at zero. */
  openAlerts?: number;
  /** Whether the visitor holds an admin session. */
  admin?: boolean;
  children: ReactNode;
}

/** Account button at the foot of the sidebar. Its popover holds settings, the website link, sign in or out, and the fictional-data notice. */
function AccountMenu({ admin, rail, onChoose }: { admin: boolean; rail: boolean; onChoose: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onDown = (event: MouseEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const choose = () => {
    setOpen(false);
    onChoose();
  };

  const signOut = () => {
    apiSend('DELETE', '/api/admin/session')
      .then(() => {
        // A full load makes every page, and the admin check, start from the signed-out state.
        window.location.assign('/app');
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Sign out failed.');
      });
  };

  const itemClass = 'app-account-item';

  return (
    <div
      ref={root}
      className="app-account"
      onBlur={(event) => {
        if (open && event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget) !== true) setOpen(false);
      }}
    >
      {open && (
        <div ref={menu} id="account-menu" className="app-account-menu">
          <Link to="/app/settings" className={itemClass} onClick={choose}>
            <ShellIcon name="settings" size={18} />
            Settings
          </Link>
          <Link to="/" className={itemClass} onClick={choose}>
            <ShellIcon name="arrowUpRight" size={18} />
            Back to website
          </Link>
          <div className="app-account-divider" role="separator" />
          {admin ? (
            <button type="button" className={itemClass} onClick={signOut}>
              <ShellIcon name="signOut" size={18} />
              Sign out
            </button>
          ) : (
            <Link to="/app/sign-in" className={itemClass} onClick={choose}>
              <ShellIcon name="signIn" size={18} />
              Sign in
            </Link>
          )}
          {error !== null && <p role="alert" className="app-account-error">{error}</p>}
          <p className="app-account-note">Demo data. Sunrise Care and its residents are fictional.</p>
        </div>
      )}
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? 'account-menu' : undefined}
        aria-label="Account menu, Dana Ruiz"
        title={rail ? 'Dana Ruiz' : undefined}
        onClick={() => { setOpen((value) => !value); }}
        className="app-account-button"
      >
        <img src="/brand/photos/dana.jpg" alt="" className="app-account-avatar" />
        <span className="app-sidebar-user app-account-text">
          <span className="block text-sm">Dana Ruiz</span>
          <span className="block text-xs text-muted">Sunrise Care · on duty</span>
        </span>
        <span className="app-sidebar-user text-faint">
          <ShellIcon name="chevronUpDown" size={16} />
        </span>
      </button>
    </div>
  );
}

export function AppShell({ liveCalls = 0, openAlerts = 0, admin = false, children }: AppShellProps) {
  const { pathname } = useLocation();
  const drawerMode = useDrawerMode();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [searchOpen, setSearchOpen] = useState(false);
  const [eventRinging, setEventRinging] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const mainColumn = useRef<HTMLDivElement>(null);
  const open = drawerMode && drawerOpen;

  // Residents and recent calls feed the search box; the call list also tells the shell whether a transfer is waiting.
  const people = useApi<PersonListItem[]>('/api/people');
  const calls = useApi<CallSummary[]>('/api/calls?limit=20');
  const reloadPeople = people.reload;
  const reloadCalls = calls.reload;
  const onEvent = useCallback(
    (event: ServerEvent) => {
      if (event.event === 'handoff.ringing') setEventRinging(true);
      if (event.event === 'handoff.connected' || event.event === 'handoff.unanswered') setEventRinging(false);
      if (event.event === 'call.started' || event.event === 'call.ended' || event.event.startsWith('handoff.')) reloadCalls();
      if (event.event === 'call.ended') reloadPeople();
    },
    [reloadCalls, reloadPeople],
  );
  useEventStream(onEvent);

  const waitingCalls = (calls.data ?? []).filter(isTransferWaiting);
  const transfersWaiting = Math.max(waitingCalls.length, eventRinging ? 1 : 0);
  const transferName = waitingCalls[0]?.personName ?? null;
  const counts = { live: liveCalls, alerts: openAlerts, transfers: transfersWaiting };
  const onTransfersPage = pathname.startsWith('/app/handoff');
  const onSchedulePage = pathname.startsWith('/app/schedule');

  const closeDrawer = useCallback((returnFocus: boolean) => {
    setDrawerOpen(false);
    if (returnFocus) menuButton.current?.focus();
  }, []);

  // Close the drawer after navigating and when the viewport grows past the drawer breakpoint.
  useEffect(() => {
    setDrawerOpen(false);
    setSearchOpen(false);
  }, [pathname, drawerMode]);

  // While the sheet is open the page behind it is inert and does not scroll.
  useEffect(() => {
    const column = mainColumn.current;
    if (!open || column === null) return;
    column.setAttribute('inert', '');
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      column.removeAttribute('inert');
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Move focus into the drawer when it opens.
  useEffect(() => {
    if (open) sidebar.current?.querySelector<HTMLElement>('a, button')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closeDrawer(true);
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open, closeDrawer]);

  // Keep Tab inside the open drawer, as it is modal.
  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (!open || event.key !== 'Tab') return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href], button'));
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const toggleMenu = () => {
    if (drawerMode) setDrawerOpen((value) => !value);
    else {
      const next = !collapsed;
      setCollapsed(next);
      writeCollapsed(next);
    }
  };
  const rail = collapsed && !drawerMode;
  const menuLabel = drawerMode ? (open ? 'Close menu' : 'Open menu') : collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  return (
    <div className={`app-shell${collapsed ? ' is-collapsed' : ''}${open ? ' is-drawer-open' : ''}`}>
      <nav id="app-sidebar" ref={sidebar} aria-label="Main" className="app-sidebar" onKeyDown={trapFocus}>
        <div className="app-brand">
          <Link to="/app" aria-label="WarmCall home" className="inline-flex">
            <img src="/brand/logo/warmcall-horizontal.svg" alt="WarmCall" className="h-auto w-[122px]" />
          </Link>
        </div>
        <div className="app-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading} style={{ display: 'contents' }}>
              <p className="app-nav-group">{group.heading}</p>
              {group.items.map((item) => {
                const count = item.badge === undefined ? 0 : counts[item.badge];
                const ember = item.badge === 'live' || item.badge === 'transfers';
                return (
                  <NavLink key={item.to} to={item.to} end={item.end ?? false} className="app-nav-link" title={rail ? item.label : undefined} aria-label={item.label}>
                    <ShellIcon name={item.icon} />
                    <span className="app-nav-label">{item.label}</span>
                    {count > 0 && (
                      <span
                        className={ember ? 'wc-count wc-count-live' : 'wc-count app-count-neutral'}
                        aria-label={`${String(count)} ${item.badge === 'live' ? 'live' : item.badge === 'transfers' ? 'waiting' : 'open'}`}
                      >
                        {count}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </div>
        <AccountMenu admin={admin} rail={rail} onChoose={() => { setDrawerOpen(false); }} />
      </nav>
      <div className="app-scrim" aria-hidden="true" onClick={() => { closeDrawer(true); }} />
      <div ref={mainColumn} className="app-main-column">
        <header className="app-topbar">
          <button
            ref={menuButton}
            type="button"
            className="wc-icon-btn"
            aria-label={menuLabel}
            aria-controls="app-sidebar"
            aria-expanded={drawerMode ? open : !collapsed}
            onClick={toggleMenu}
          >
            <Icon name="sidebar" />
          </button>
          <span className="app-topbar-divider" aria-hidden="true" />
          <span className="app-topbar-title">{pageTitle(pathname, transferName)}</span>
          <div className="app-search">
            <SearchBox people={people.data ?? []} calls={calls.data ?? []} pages={SEARCH_PAGES} />
          </div>
          <button
            type="button"
            className="wc-icon-btn app-search-toggle"
            aria-label={searchOpen ? 'Close search' : 'Search'}
            aria-expanded={searchOpen}
            aria-controls="app-search-panel"
            onClick={() => { setSearchOpen((value) => !value); }}
          >
            <Icon name={searchOpen ? 'close' : 'search'} />
          </button>
          {transfersWaiting > 0 && !onTransfersPage && (
            <Link to="/app/handoff" className="app-pill-transfer" aria-label="Transfer waiting">
              <span className="app-bead" aria-hidden="true" />
              <span className="app-pill-text">Transfer waiting</span>
            </Link>
          )}
          {!onSchedulePage && (
            <Link to="/app/schedule" aria-label="Schedule a call" className="app-btn-primary">
              <Icon name="plus" size={15} />
              <span className="app-btn-text">Schedule a call</span>
            </Link>
          )}
          {searchOpen && (
            <div id="app-search-panel" className="app-search-panel">
              <SearchBox
                people={people.data ?? []}
                calls={calls.data ?? []}
                pages={SEARCH_PAGES}
                fullWidth
                autoFocus
                onDone={() => { setSearchOpen(false); }}
              />
            </div>
          )}
        </header>
        <main className="app-main">{children}</main>
      </div>
    </div>
  );
}
