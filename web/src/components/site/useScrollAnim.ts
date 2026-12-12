import { useEffect } from 'react';

/**
 * Turns on the scroll-driven animation styles (class `sx-anim` on <html>) only when the page really scrolls
 * and the viewport is shorter than 1800 px. On tall screens or short pages every section shows its final state.
 */
export function useScrollAnim(): void {
  useEffect(() => {
    const root = document.documentElement;
    const check = () => {
      const scroller = document.scrollingElement ?? root;
      const active = window.innerHeight < 1800 && scroller.scrollHeight > window.innerHeight + 200;
      root.classList.toggle('sx-anim', active);
    };
    check();
    const timer = window.setTimeout(check, 900);
    window.addEventListener('resize', check);
    window.addEventListener('scroll', check, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', check);
      window.removeEventListener('scroll', check);
      root.classList.remove('sx-anim');
    };
  }, []);
}
