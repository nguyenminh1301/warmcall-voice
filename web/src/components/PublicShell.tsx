import type { ReactNode } from 'react';
import { Link } from 'react-router';
import './shell.css';

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="public-shell">
      <nav aria-label="Site" className="public-nav">
        <a href="/#how">How it works</a>
        <a href="/#safety">Safety</a>
        <a href="/#call">Get a call</a>
        <Link to="/" className="public-logo">
          <img src="/brand/logo/warmcall-horizontal-reversed.svg" alt="WarmCall" />
        </Link>
        <a href="https://github.com/nguyenminh1301/warmcall-voice">Source code</a>
        <Link to="/app" className="public-open">
          Open dashboard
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
