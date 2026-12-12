import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import './shell.css';

export function PublicShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const links = useRef<HTMLDivElement>(null);
  const { pathname, hash } = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [pathname, hash]);

  useEffect(() => {
    if (!open) return;
    links.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="public-shell">
      <nav aria-label="Site" className={`public-nav${open ? ' is-open' : ''}`}>
        <button
          ref={button}
          type="button"
          className="public-menu-btn"
          aria-expanded={open}
          aria-controls="public-nav-links"
          onClick={() => { setOpen((value) => !value); }}
        >
          Menu
        </button>
        <div id="public-nav-links" ref={links} className="public-nav-links">
          <a href="/#how">How it works</a>
          <a href="/#safety">Safety</a>
          <a href="/#call">Get a call</a>
          <a href="https://github.com/nguyenminh1301/warmcall-voice">Source code</a>
        </div>
        <Link to="/" className="public-logo">
          <img src="/brand/logo/warmcall-horizontal-reversed.svg" alt="WarmCall" />
        </Link>
        <Link to="/app" className="public-open" aria-label="Open dashboard">
          <span className="public-open-long">Open dashboard</span>
          <span className="public-open-short" aria-hidden="true">
            Dashboard
          </span>
        </Link>
      </nav>
      <main className="public-main">{children}</main>
      <footer className="public-footer">
        <p style={{ flex: '1 1 480px' }}>
          Wren is an AI. WarmCall is a hackathon demo with fictional data: not a medical device, not HIPAA compliant and not for
          emergencies. In an emergency call 911. In the US, call or text 988 for the Suicide &amp; Crisis Lifeline.
        </p>
        <p>
          MIT licensed · Built on Twilio
        </p>
      </footer>
    </div>
  );
}
