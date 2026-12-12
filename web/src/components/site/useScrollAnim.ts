import { useEffect } from 'react';

/**
 * Turns on the scroll-driven animation styles (class `sx-anim` on <html>) only when the page really scrolls
 * and the viewport is shorter than 1800 px. On tall screens or short pages every section shows its final state.
 * Also sets `sx-scrolled` once the page has moved 24 px, which switches the navigation to its compact dark form.
 */
export function useScrollAnim(): void {
  useEffect(() => {
    const root = document.documentElement;
    const check = () => {
      const scroller = document.scrollingElement ?? root;
      const active = window.innerHeight < 1800 && scroller.scrollHeight > window.innerHeight + 200;
      root.classList.toggle('sx-anim', active);
      root.classList.toggle('sx-scrolled', window.scrollY > 24);
    };
    check();
    const timer = window.setTimeout(check, 900);
    window.addEventListener('resize', check);
    window.addEventListener('scroll', check, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', check);
      window.removeEventListener('scroll', check);
      root.classList.remove('sx-anim', 'sx-scrolled');
    };
  }, []);
}
