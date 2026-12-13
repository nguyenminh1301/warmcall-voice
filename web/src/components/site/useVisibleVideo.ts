import { useEffect, useRef } from 'react';

/**
 * Plays the video only while it is on screen. Under reduced motion it never plays and shows its poster.
 * Autoplay refusals (data saver, low power mode) are ignored; the poster stays.
 */
export function useVisibleVideo() {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (video === null) return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            video.play().catch(() => undefined);
          } else {
            video.pause();
          }
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(video);
    return () => {
      observer.disconnect();
    };
  }, []);

  return ref;
}
