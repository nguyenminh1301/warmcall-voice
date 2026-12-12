import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { Link } from 'react-router';
import { FiveDots } from './FiveDots';
import { pillDark } from './classes';
import { CREDITS_URL, LICENSE_URL, SOURCE_URL } from './links';
import './site.css';

const EXPLORE = [
  ['How it works', '#how'],
  ['On a call', '#call'],
  ["Who it's for", '#hard'],
  ["Who you'll talk to", '#team'],
  ['Safety', '#safety'],
  ['Get a call back', '#try'],
] as const;

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Right-hand slide-out menu. Closes on Escape, the overlay or any link. Focus moves into the sheet on open,
 * is trapped while it is open, and returns to the menu button on close.
 */
export function MenuSheet({ open, onClose, returnFocusTo }: { open: boolean; onClose: () => void; returnFocusTo: RefObject<HTMLButtonElement | null> }) {
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      closeButton.current?.focus();
    } else if (wasOpen.current) {
      returnFocusTo.current?.focus();
    }
    wasOpen.current = open;
  }, [open, returnFocusTo]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const trapTab = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || panel.current === null) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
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

  const itemLink = 'text-ink no-underline text-[14px] hover:text-ink';

  return (
    <div className="sx-menu" data-open={open ? 'true' : 'false'}>
      <div className="sx-menu-overlay" aria-hidden="true" onClick={onClose} />
      <aside
        id="site-menu"
        ref={panel}
        className="sx-menu-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        aria-hidden={!open}
        onKeyDown={trapTab}
      >
        <div className="min-h-full box-border flex flex-col px-7 pt-6 pb-8">
          <div className="flex items-center gap-3.5">
            <p className="m-0 mr-auto text-[30px] tracking-[-0.01em]">Menu</p>
            <Link to="/app/sign-in" onClick={onClose} className={itemLink}>
              Sign in
            </Link>
            <Link to="/try/call" onClick={onClose} className={`${pillDark} !px-5`}>
              Try a call
            </Link>
            <button
              ref={closeButton}
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="w-11 h-11 p-0 border-0 rounded-full bg-transparent text-ink inline-flex items-center justify-center cursor-pointer"
            >
              <FiveDots />
            </button>
          </div>
          <nav aria-label="Menu" className="mt-[34px]">
            <p className="m-0 text-[13px] text-muted">Explore</p>
            <ul className="sx-menu-links list-none mt-2 mb-0 mx-0 p-0 flex flex-col">
              {EXPLORE.map(([label, href]) => (
                <li key={href}>
                  <a href={`/${href}`} onClick={onClose} className="inline-block py-0.5 text-ink no-underline text-[34px] leading-[1.22] tracking-[-0.01em] hover:text-ink">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-11 grid grid-cols-2 gap-6">
              <div>
                <p className="m-0 text-[13px] text-muted">Care team</p>
                <ul className="list-none mt-3 mb-0 mx-0 p-0 flex flex-col gap-2">
                  <li>
                    <Link to="/app/sign-in" onClick={onClose} className={itemLink}>
                      Sign in
                    </Link>
                  </li>
                  <li>
                    <Link to="/app" onClick={onClose} className={itemLink}>
                      Dashboard
                    </Link>
                  </li>
                </ul>
              </div>
              <div>
                <p className="m-0 text-[13px] text-muted">Project</p>
                <ul className="list-none mt-3 mb-0 mx-0 p-0 flex flex-col gap-2">
                  <li>
                    <a href={SOURCE_URL} className={itemLink}>
                      Source code
                    </a>
                  </li>
                  <li>
                    <a href={LICENSE_URL} className={itemLink}>
                      MIT license
                    </a>
                  </li>
                  <li>
                    <a href={CREDITS_URL} className={itemLink}>
                      Photo credits
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </nav>
          <div className="mt-auto pt-10 flex flex-col gap-1.5 text-[13px] text-muted">
            <span>Need help right now?</span>
            <span className="text-ink">Call 911 for emergencies. Call or text 988 for crisis support.</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
