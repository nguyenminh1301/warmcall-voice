import type { Ref } from 'react';
import { Link } from 'react-router';
import { FiveDots } from './FiveDots';
import { pillDark } from './classes';
import './site.css';

const navLink = 'text-inherit no-underline hover:text-inherit';

/** Sticky pill bar plus the separate round menu button. Both morph into dark glass on scroll (see site.css). */
export function SiteNav({ menuOpen, onOpenMenu, menuButtonRef }: { menuOpen: boolean; onOpenMenu: () => void; menuButtonRef: Ref<HTMLButtonElement> }) {
  return (
    <div className="sticky top-0 z-30 px-4 pt-3.5 pointer-events-none">
      <div className="flex gap-2 max-w-[1400px] mx-auto items-center justify-center">
        <header className="sx-nav pointer-events-auto flex-1 min-w-0 h-[50px] flex items-center gap-5 pl-[22px] pr-1.5 rounded-full border border-transparent bg-white text-ink backdrop-blur-[14px]">
          <nav aria-label="Sections" className="flex-1 hidden md:flex gap-[22px] text-[13px]">
            <a className={navLink} href="/#how">How it works</a>
            <a className={navLink} href="/#call">On a call</a>
            <a className={navLink} href="/#safety">Safety</a>
          </nav>
          <Link to="/" className="relative block w-[132px] h-[27px] shrink-0 max-md:mr-auto" aria-label="warmcall home">
            <img className="sx-lg-dark absolute inset-0 w-[132px] h-auto" src="/brand/logo/warmcall-horizontal.svg" alt="" />
            <img className="sx-lg-light absolute inset-0 w-[132px] h-auto" src="/brand/logo/warmcall-horizontal-reversed.svg" alt="" />
          </Link>
          <div className="flex-1 flex justify-end items-center gap-3.5">
            <Link className={`${navLink} text-[13px] hidden sm:inline`} to="/app">Care team</Link>
            <Link className={`${pillDark} !min-h-[38px] !px-4 !text-[13px] !bg-ember !text-ink hover:!text-ink`} to="/try/call">Try a call</Link>
          </div>
        </header>
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onOpenMenu}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
          aria-controls="site-menu"
          className="sx-nav pointer-events-auto flex-none w-[50px] h-[50px] border border-transparent rounded-full bg-white text-ink backdrop-blur-[14px] inline-flex items-center justify-center cursor-pointer p-0"
        >
          <FiveDots />
        </button>
      </div>
    </div>
  );
}
