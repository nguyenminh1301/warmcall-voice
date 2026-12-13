import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { MenuSheet } from './site/MenuSheet';
import { SiteNav } from './site/SiteNav';
import { useScrollAnim } from './site/useScrollAnim';

/** Public site frame: the sticky nav bar, the round menu button and the slide-out menu. The footer belongs to the page. */
export function PublicShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  useScrollAnim();

  const openMenu = useCallback(() => {
    setMenuOpen(true);
  }, []);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen font-sans text-ink bg-white">
      <SiteNav menuOpen={menuOpen} onOpenMenu={openMenu} menuButtonRef={menuButton} />
      <main>{children}</main>
      <MenuSheet open={menuOpen} onClose={closeMenu} returnFocusTo={menuButton} />
    </div>
  );
}
