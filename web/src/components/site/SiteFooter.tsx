import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { pillGlass, pillLight } from './classes';
import { CREDITS_URL, LICENSE_URL, SOURCE_URL } from './links';
import './site.css';

const linkCls = 'no-underline text-ink hover:text-black';
const colTitle = 'm-0 mb-1 text-[12px] text-muted';

/**
 * Footer with the pinned-photo reveal: the photo fills the viewport and stays put while a white card
 * (as tall as its content) slides up over it.
 */
export function SiteFooter({ onCallMe }: { onCallMe: (phone: string) => void }) {
  const [phone, setPhone] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onCallMe(phone);
  };

  return (
    <footer className="sx-ft relative mt-6">
      <div className="sx-ftpin sticky top-0 overflow-hidden flex flex-col justify-start pt-28 box-border">
        <img
          className="absolute inset-0 w-full h-full object-cover object-[62%_30%]"
          src="/brand/photos/footer-mug.webp"
          alt=""
          width={2560}
          height={1440}
          loading="lazy"
        />
        <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(90deg,rgb(20_16_13/0.6)_0%,rgb(20_16_13/0.28)_50%,rgb(20_16_13/0.05)_80%)]" />
        <div className="sx-fth relative w-full max-w-[1240px] mx-auto px-6 sm:px-12 box-border text-white flex flex-col gap-[22px]">
          <p className="m-0 inline-flex items-center gap-2 text-[13px] text-white/85">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
            </svg>
            Free, no account needed
          </p>
          <h2 className="m-0 text-[clamp(38px,6vw,64px)] leading-[1.02] font-normal tracking-[-0.02em]">
            Your first check-in
            <br />
            is one call away
          </h2>
          <div className="flex gap-2.5 flex-wrap mt-1.5">
            <Link to="/try/call" className={pillLight}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
              Try a call
            </Link>
            <a href="#try" className={pillGlass}>
              Get a call back
            </a>
          </div>
        </div>
      </div>
      <div className="sx-ftcw relative z-[2] px-6 pb-6">
        <div className="relative bg-white rounded-[32px] px-6 pt-10 pb-8 sm:px-14 sm:pt-14 box-border flex flex-col">
          <div className="flex flex-wrap gap-12">
            <div className="flex-[1_1_380px] max-w-[460px] flex flex-col gap-[26px]">
              <img src="/brand/logo/warmcall-horizontal.svg" alt="warmcall" width={168} height={34} className="w-[168px] h-auto" />
              <p className="m-0 text-[15px] leading-normal text-muted">
                <span className="text-ink">Not sure it is for you?</span> Leave a number and Wren calls you once, for up to 4 minutes.
              </p>
              <form className="flex gap-2" onSubmit={submit}>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+1 555 010 0199"
                  aria-label="Phone number"
                  value={phone}
                  onChange={(event) => {
                    setPhone(event.target.value);
                  }}
                  className="flex-1 min-w-0 h-[52px] border-0 rounded-full bg-[#F4F1EC] px-[22px] font-[inherit] text-[15px] text-ink"
                />
                <button type="submit" className="inline-flex items-center min-h-[52px] px-[26px] rounded-full border-0 bg-ink text-white font-[inherit] text-[15px] font-medium cursor-pointer">
                  Call me
                </button>
              </form>
              <div className="border border-line rounded-[20px] px-5 py-[18px] flex flex-col gap-1.5">
                <p className="m-0 text-[15px]">Need help right now?</p>
                <p className="m-0 text-[13px] leading-normal text-muted">
                  Call <a href="tel:911" className="text-ink">911</a> for emergencies. Call or text <a href="tel:988" className="text-ink">988</a>, any time, to reach the crisis line.
                </p>
              </div>
            </div>
            <div className="flex-[2_1_520px] grid grid-cols-2 lg:grid-cols-4 gap-8 content-start text-[13px]">
              <div className="flex flex-col gap-2.5">
                <p className={colTitle}>warmcall</p>
                <a className={linkCls} href="#how">How it works</a>
                <a className={linkCls} href="#call">On a call</a>
                <a className={linkCls} href="#hard">Who it's for</a>
                <a className={linkCls} href="#safety">Safety</a>
              </div>
              <div className="flex flex-col gap-2.5">
                <p className={colTitle}>Try it</p>
                <Link className={linkCls} to="/try/call">Call in the browser</Link>
                <a className={linkCls} href="#try">Get a call back</a>
                <a className={linkCls} href="#team">Who you'll talk to</a>
              </div>
              <div className="flex flex-col gap-2.5">
                <p className={colTitle}>Care team</p>
                <Link className={linkCls} to="/app/sign-in">Sign in</Link>
                <Link className={linkCls} to="/app">Dashboard</Link>
              </div>
              <div className="flex flex-col gap-2.5">
                <p className={colTitle}>Project</p>
                <a className={linkCls} href={SOURCE_URL}>Source code</a>
                <a className={linkCls} href={LICENSE_URL}>MIT license</a>
                <a className={linkCls} href={CREDITS_URL}>Photo credits</a>
              </div>
            </div>
          </div>
          <div className="mt-auto pt-10">
            <div className="border-t border-line pt-[22px] flex flex-wrap gap-4 text-[12px] text-muted">
              <span className="flex-[1_1_300px]">Built for the Twilio Voice AI Hackathon.</span>
              <span>WarmCall is a demo with fictional people and data. Not a medical device.</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
