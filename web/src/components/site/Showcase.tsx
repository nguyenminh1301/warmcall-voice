import type { ReactNode } from 'react';
import { glass, h2 } from './classes';
import { useVisibleVideo } from './useVisibleVideo';
import './site.css';

const TOPICS = ['Check in', 'Remember', 'Reschedule', 'Hand over'];
const QUESTIONS = ['Is it a real person?', 'What if I need help now?', 'Who sees what I say?'];

const bubbleBase = 'max-w-[82%] px-3 py-[9px] text-[13px] leading-[19px] shadow-[0_1px_2px_rgb(0_0_0/0.06)]';
const callIcon = 'M4 15v-3a8 8 0 0 1 16 0v3';

function Plus() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CircleControl({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <span className={`w-11 h-11 rounded-full inline-flex items-center justify-center ${danger ? 'bg-[#B91C1C] text-white' : 'bg-sand'}`}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </span>
  );
}

/** "On a call": a dark panel that stays pinned while a conversation plays out in a phone mockup. */
export function Showcase() {
  const video = useVisibleVideo();
  return (
    <section id="call" aria-labelledby="call-h" className="sx-sc relative mx-4 rounded-[32px] bg-[#1C1714] text-white">
      <div className="sx-pin sticky top-0 rounded-[32px] overflow-hidden flex items-center">
        <video
          ref={video}
          className="absolute inset-0 w-full h-full object-cover opacity-35"
          src="/brand/video/reel-7496257.mp4"
          poster="/brand/photos/hero-coffee.webp"
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
        />
        <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(90deg,rgb(28_23_20/0.92)_0%,rgb(28_23_20/0.55)_50%,rgb(28_23_20/0.2)_100%)]" />
        <div className="relative max-w-[1240px] mx-auto px-8 box-border w-full flex flex-wrap items-center gap-10">
          <div className="flex-[1_1_380px] flex flex-col gap-[18px]">
            <ul className="list-none m-0 p-0 flex gap-2 flex-wrap">
              {TOPICS.map((topic, i) => (
                <li key={topic} className={`inline-flex items-center min-h-8 px-[13px] rounded-full text-[12px] ${i === 0 ? 'bg-white text-ink' : 'bg-white/12'}`}>
                  {topic}
                </li>
              ))}
            </ul>
            <h2 id="call-h" className={`${h2} !text-[40px]`}>
              One short call.
              <br />
              Everything that matters.
            </h2>
            <p className="m-0 max-w-[360px] max-lg:hidden text-[15px] leading-[23px] text-white/75">Sleep, pain, meals, medicine, plans. In your own words.</p>
            <div className="mt-[18px] max-lg:hidden max-w-[380px] border-t border-white/14">
              {QUESTIONS.map((question) => (
                <div key={question} className="flex items-center gap-2.5 py-3.5 border-b border-white/14 text-[14px]">
                  <span className="flex-1">{question}</span>
                  <span className="w-6 h-6 rounded-full bg-white/12 inline-flex items-center justify-center">
                    <Plus />
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex-[0_0_340px] max-w-full mx-auto relative">
            <div className="w-[320px] max-w-full h-[640px] rounded-[48px] bg-[#0E0B09] p-3 box-border shadow-[0_40px_80px_rgb(0_0_0/0.45)]">
              <div className="h-full rounded-[38px] bg-[#F6F1EA] text-ink overflow-hidden flex flex-col">
                <div className="pt-[22px] px-[18px] pb-3.5 flex items-center gap-2.5 bg-white border-b border-line">
                  <span className="w-10 h-10 rounded-full bg-ink inline-flex items-center justify-center">
                    <svg viewBox="0 0 256 256" width="26" height="26" aria-hidden="true">
                      <path d="M211.79 95.14 A90 90 0 1 1 160.86 44.21 A37 37 0 0 0 143.36 74.15 A56 56 0 1 0 181.85 112.64 A37 37 0 0 0 211.79 95.14 Z" fill="#FBF5EC" />
                      <circle cx="180.33" cy="75.67" r="28" fill="#E06A1F" />
                    </svg>
                  </span>
                  <div>
                    <p className="m-0 text-[14px] font-medium">
                      Wren <span className="text-[10px] bg-sand rounded-full px-[7px] py-px ml-1">AI</span>
                    </p>
                    <p className="m-0 text-[11px] text-muted">On the call · 1:24</p>
                  </div>
                  <span className="sx-bead ml-auto w-[9px] h-[9px] rounded-full bg-ember" aria-hidden="true" />
                </div>
                <div className="flex-1 p-3.5 flex flex-col gap-2">
                  <div className={`sx-st sx-s1 ${bubbleBase} bg-white rounded-[4px_16px_16px_16px]`}>
                    <span className="block text-[10px] opacity-60 mb-px">Wren</span>Morning, Margaret. How did you sleep?
                  </div>
                  <div className={`sx-st sx-s2 ${bubbleBase} ml-auto bg-ink text-white rounded-[16px_4px_16px_16px]`}>
                    <span className="block text-[10px] opacity-60 mb-px">You</span>Not great. My knee again.
                  </div>
                  <div className={`sx-st sx-s3 ${bubbleBase} bg-white rounded-[4px_16px_16px_16px]`}>
                    <span className="block text-[10px] opacity-60 mb-px">Wren</span>Sorry to hear. Still the stairs?
                  </div>
                  <div className={`sx-st sx-s4 ${bubbleBase} ml-auto bg-ink text-white rounded-[16px_4px_16px_16px]`}>
                    <span className="block text-[10px] opacity-60 mb-px">You</span>Can someone look at it?
                  </div>
                  <div className="sx-st sx-s5 flex gap-2 items-center bg-[#F0F9FF] text-[#075985] rounded-xl px-2.5 py-2 text-[12px]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={callIcon} />
                      <rect x="3" y="14" width="4" height="6" rx="1.5" />
                      <rect x="17" y="14" width="4" height="6" rx="1.5" />
                    </svg>
                    Bringing in Dana…
                  </div>
                  <div className="sx-st sx-s6 flex gap-2.5 items-center bg-white rounded-[14px] px-2.5 py-2">
                    <img src="/brand/photos/dana.jpg" alt="" width={30} height={30} className="flex-none w-[30px] h-[30px] rounded-full object-cover bg-[#E3F2EA]" />
                    <div>
                      <p className="m-0 text-[12px] font-medium">
                        Dana Ruiz <span className="text-[10px] bg-[#ECFDF5] text-[#065F46] rounded-full px-1.5 py-px">Person</span>
                      </p>
                      <p className="m-0 text-[11px] text-muted">Care coordinator</p>
                    </div>
                  </div>
                </div>
                <div className="p-3.5 flex justify-center gap-3 bg-white border-t border-line" aria-hidden="true">
                  <CircleControl>
                    <rect x="9" y="3" width="6" height="11" rx="3" />
                    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                  </CircleControl>
                  <CircleControl>
                    <path d="M4 10v4h4l5 4V6L8 10z" />
                    <path d="M16.5 9a4 4 0 0 1 0 6" />
                  </CircleControl>
                  <CircleControl danger>
                    <path d="M6 6l12 12M18 6 6 18" />
                  </CircleControl>
                </div>
              </div>
            </div>
            <div className={`sx-st sx-s3 hidden lg:block absolute -left-[230px] top-[110px] ${glass} rounded-2xl px-3.5 py-3 text-[12px] w-[180px]`}>
              <p className="m-0 text-white/70 text-[11px]">Remembered</p>
              <p className="m-0 mt-0.5">Knee pain, day 3</p>
            </div>
            <div className={`sx-st sx-s5 hidden lg:block absolute -left-[230px] bottom-[150px] ${glass} rounded-2xl px-3.5 py-3 text-[12px] w-[170px]`}>
              <p className="m-0 text-white/70 text-[11px]">Reply time</p>
              <p className="m-0 mt-0.5 text-[18px]">760 ms</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
