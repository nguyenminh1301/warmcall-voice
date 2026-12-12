import { useEffect, useState, type ReactNode } from 'react';
import './site.css';

const HEROES = [
  { name: 'phone', alt: 'An older woman in a winter hat on her phone' },
  { name: 'flatcap', alt: 'A man in a flat cap on the phone in his kitchen' },
  { name: 'mug', alt: 'A smiling older man with a mug and his phone' },
  { name: 'coffee', alt: 'A woman in a scarf on the phone' },
  { name: 'kitchen', alt: 'A woman on the phone in her kitchen' },
  { name: 'colorful', alt: 'A smiling woman on the phone at home' },
] as const;

const ROTATE_MS = 6000;

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Full-width hero panel: a random photo to start, cross-fading to the next every 6 seconds. Children sit over the photo. */
export function HeroRotator({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * HEROES.length));
  const [still] = useState(prefersReducedMotion);

  useEffect(() => {
    if (still) return;
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % HEROES.length);
    }, ROTATE_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [still]);

  return (
    <section className="relative mt-4 mx-4 rounded-[32px] overflow-hidden min-h-[820px] flex flex-col justify-end text-white bg-[#3A302A]">
      {HEROES.map((hero, i) => {
        const active = i === index;
        return (
          <img
            key={hero.name}
            className={`absolute inset-0 w-full h-full object-cover object-[70%_35%] transition-opacity duration-[1400ms] ease-in-out ${active ? `opacity-100${still ? '' : ' sx-kenburns'}` : 'opacity-0'}`}
            src={`/brand/photos/hero-${hero.name}.webp`}
            alt={active ? hero.alt : ''}
            aria-hidden={!active}
            width={1800}
            height={1200}
            fetchPriority={active ? 'high' : 'low'}
            loading={active ? 'eager' : 'lazy'}
          />
        );
      })}
      <div aria-hidden="true" className="absolute right-7 bottom-16 z-[2] flex gap-1.5">
        {HEROES.map((hero, i) => (
          <span
            key={hero.name}
            className={`h-1 rounded-full transition-[width,background-color] duration-[400ms] ${i === index ? 'w-[22px] bg-white/95' : 'w-1.5 bg-white/45'}`}
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(180deg,rgb(20_16_13/0.25)_0%,rgb(20_16_13/0)_25%,rgb(20_16_13/0)_45%,rgb(20_16_13/0.72)_100%),linear-gradient(90deg,rgb(20_16_13/0.45)_0%,rgb(20_16_13/0)_55%)]"
      />
      <div className="relative px-6 sm:px-12 pb-8 flex flex-col gap-5">{children}</div>
      {footer}
    </section>
  );
}
