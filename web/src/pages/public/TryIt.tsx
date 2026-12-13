import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { CallbackRequest, CallbackResponse, PublicConfig } from '@shared/api-types';
import { ApiError, apiSend, useApi } from '../../api/client';
import { Banner } from '../../components';
import { HeroRotator } from '../../components/site/HeroRotator';
import { Reels } from '../../components/site/Reels';
import { Showcase } from '../../components/site/Showcase';
import { SiteFooter } from '../../components/site/SiteFooter';
import { eyebrow, glass, h2, pillDark, pillGlass, pillLight, sectionInner } from '../../components/site/classes';
import { callbackMessage, normalizeNanpPhone } from '../live/callback';

/** "+14155550123" → "+1 (415) 555-0123"; other formats are shown as given. */
function formatPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+1 (${m[1] ?? ''}) ${m[2] ?? ''}-${m[3] ?? ''}` : e164;
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

interface TurnstileApi {
  render: (container: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void }) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

function turnstileApi(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

/** Loads the Turnstile script once and renders the widget; reports the token (or null when it expires). */
function TurnstileWidget({ siteKey, onToken, resetSignal }: { siteKey: string; onToken: (token: string | null) => void; resetSignal: number }) {
  const container = useRef<HTMLDivElement | null>(null);
  const widgetId = useRef<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const mount = () => {
      const api = turnstileApi();
      if (cancelled || container.current === null) return;
      if (api === undefined) {
        timer = setTimeout(mount, 200);
        return;
      }
      widgetId.current = api.render(container.current, {
        sitekey: siteKey,
        callback: (token) => {
          onToken(token);
        },
        'expired-callback': () => {
          onToken(null);
        },
        'error-callback': () => {
          onToken(null);
        },
      });
    };

    if (document.querySelector(`script[src="${TURNSTILE_SCRIPT}"]`) === null) {
      const script = document.createElement('script');
      script.src = TURNSTILE_SCRIPT;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    mount();

    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (widgetId.current !== undefined) turnstileApi()?.remove(widgetId.current);
      widgetId.current = undefined;
    };
  }, [siteKey, onToken]);

  useEffect(() => {
    if (resetSignal > 0 && widgetId.current !== undefined) turnstileApi()?.reset(widgetId.current);
  }, [resetSignal]);

  return <div ref={container} aria-label="Human check" />;
}

type FormState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'done' } | { kind: 'error'; message: string };

const inputCls =
  'flex-[1_1_220px] min-h-[50px] px-5 border border-[#DCD4CB] rounded-full font-[inherit] text-[15px] text-ink bg-white box-border';

function CallbackForm({ config, prefillPhone }: { config: PublicConfig; prefillPhone: string }) {
  const [phone, setPhone] = useState('');
  const [firstName, setFirstName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [phoneError, setPhoneError] = useState<string | undefined>(undefined);
  const [state, setState] = useState<FormState>({ kind: 'idle' });
  const siteKey = config.turnstileSiteKey;
  const onToken = useCallback((value: string | null) => {
    setToken(value);
  }, []);

  useEffect(() => {
    if (prefillPhone !== '') setPhone(prefillPhone);
  }, [prefillPhone]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeNanpPhone(phone);
    if (normalized === null) {
      setPhoneError('Enter a US or Canada number, for example +1 555 010 0199.');
      return;
    }
    setPhoneError(undefined);
    if (siteKey !== null && token === null) {
      setState({ kind: 'error', message: callbackMessage('turnstile') });
      return;
    }
    setState({ kind: 'sending' });
    const body: CallbackRequest = {
      phone: normalized,
      ...(firstName.trim() !== '' ? { firstName: firstName.trim() } : {}),
      ...(token !== null ? { turnstileToken: token } : {}),
    };
    try {
      const response = await apiSend<CallbackResponse>('POST', '/api/callback-request', body);
      if (response.ok) setState({ kind: 'done' });
      else setState({ kind: 'error', message: callbackMessage(response.reason) });
    } catch (cause) {
      let reason: string | undefined;
      if (cause instanceof ApiError) {
        const detail = cause.body;
        if (typeof detail === 'object' && detail !== null) {
          const record = detail as Record<string, unknown>;
          if (typeof record.reason === 'string') reason = record.reason;
          else if (typeof record.error === 'string') reason = record.error;
        }
        if (reason === undefined && cause.status === 429) reason = 'rate_limited';
      }
      setState({ kind: 'error', message: callbackMessage(reason) });
    } finally {
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  if (config.callbacksPaused) {
    return (
      <div role="status" className="mt-[22px] w-full box-border bg-[#FFFBEB] text-[#92400E] rounded-[14px] px-4 py-3 text-[14px]">
        Call-backs are paused today. You can still try a call in your browser.
      </div>
    );
  }

  if (state.kind === 'done') {
    return (
      <div role="status" className="mt-[22px] w-full box-border bg-sand rounded-[20px] px-6 py-5 text-left">
        <h3 className="m-0 text-[20px] font-normal">Wren is on her way</h3>
        <p className="m-0 mt-1 text-[14px] leading-[22px] text-muted">
          Expect a call in about two minutes. Wren will say she is an AI and ask if now is a good time. Hang up whenever you like.
        </p>
      </div>
    );
  }

  return (
    <form
      className="mt-[22px] w-full flex flex-wrap gap-2.5 text-left"
      onSubmit={(event) => {
        void submit(event);
      }}
      noValidate
    >
      <label htmlFor="cb-phone" className="sr-only">
        Phone number
      </label>
      <input
        id="cb-phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="+1 555 010 0199"
        required
        value={phone}
        aria-invalid={phoneError !== undefined}
        aria-describedby={phoneError !== undefined ? 'cb-phone-error' : undefined}
        onChange={(event) => {
          setPhone(event.target.value);
        }}
        className={inputCls}
      />
      <label htmlFor="cb-name" className="sr-only">
        What should Wren call you?
      </label>
      <input
        id="cb-name"
        type="text"
        autoComplete="given-name"
        maxLength={40}
        placeholder="First name"
        value={firstName}
        onChange={(event) => {
          setFirstName(event.target.value);
        }}
        className={`${inputCls} !flex-[0_1_190px]`}
      />
      <button
        type="submit"
        disabled={state.kind === 'sending'}
        className="inline-flex items-center gap-2 min-h-[50px] px-[22px] rounded-full border-0 bg-ink text-white font-[inherit] text-[14px] font-medium cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {state.kind === 'sending' ? 'Sending…' : 'Call me'}
      </button>
      {phoneError !== undefined && (
        <p id="cb-phone-error" role="alert" className="m-0 basis-full text-[13px] text-[#B91C1C]">
          {phoneError}
        </p>
      )}
      {siteKey !== null && (
        <div className="basis-full">
          <TurnstileWidget siteKey={siteKey} onToken={onToken} resetSignal={resetSignal} />
        </div>
      )}
      {state.kind === 'error' && (
        <div className="basis-full">
          <Banner tone="danger">{state.message}</Banner>
        </div>
      )}
    </form>
  );
}

const STEPS = [
  {
    title: 'A call at your time',
    text: 'Wren rings and asks if now is good.',
    photo: 'card-margaret',
    position: '50% 30%',
    label: 'Daily call · 8:00 AM',
    sub: 'Margaret, 81',
    icon: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
  },
  {
    title: 'It remembers',
    text: 'No need to repeat yourself.',
    photo: 'card-harold',
    position: '50% 35%',
    label: 'Asks: physio on Tuesday?',
    sub: 'From last call',
    icon: (
      <>
        <path d="M6 3h9l4 4v14H6z" />
        <path d="M14 3v5h5M9 13h7M9 17h5" />
      </>
    ),
  },
  {
    title: 'Plans change',
    text: 'Ask for another time. Done.',
    photo: 'hero-armchair',
    position: '60% 40%',
    label: 'Moved to 6:00 AM',
    sub: 'You asked',
    icon: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M3 10h18M8 3v4M16 3v4" />
      </>
    ),
  },
  {
    title: 'A person, fast',
    text: 'Ask for someone and Wren brings them in.',
    photo: 'dana-big',
    position: '50% 18%',
    label: 'Dana joined the call',
    sub: 'Care coordinator',
    icon: (
      <>
        <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
        <rect x="3" y="14" width="4" height="6" rx="1.5" />
        <rect x="17" y="14" width="4" height="6" rx="1.5" />
      </>
    ),
  },
] as const;

const REVEAL = ['', 'sx-rv2', 'sx-rv3', 'sx-rv4'] as const;

const FACTS = [
  ['Daily, on time', 'Moved when you ask'],
  ['Remembers', 'Picks up where you left off'],
  ['A real person', 'When it matters'],
] as const;

const MARQUEE = ['Daily check-ins', 'Remembers last time', 'Moves calls when asked', 'A person when it matters', 'No menus, no buttons', 'Calm, clear voice'] as const;

const TECH = ['Twilio', 'ConversationRelay', 'Gemini', 'DeepSeek', 'OpenRouter'] as const;

const SAFETY = [
  'Always says it is an AI',
  'Never gives medical advice',
  'A person steps in when it matters',
  '988 and 911 lines, always one tap away',
] as const;

const CALL_FACTS = [
  ['Length', 'Up to 4 minutes'],
  ['Numbers', 'US and Canada'],
  ['Cost', 'Free'],
  ['We show', 'First name, last 2 digits'],
] as const;

const check = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

const print =
  'absolute object-cover border-8 border-b-[36px] border-white rounded-[4px] shadow-[0_12px_30px_rgb(43_36_32/0.18)]';

export function TryItPage() {
  const { data: config, error } = useApi<PublicConfig>('/api/public-config');
  const [prefillPhone, setPrefillPhone] = useState('');
  const phoneHref = config?.phoneNumber != null ? `tel:${config.phoneNumber.replace(/[^+\d]/g, '')}` : null;

  const callMe = (phone: string) => {
    setPrefillPhone(phone);
    document.getElementById('try')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      document.getElementById('cb-phone')?.focus({ preventScroll: true });
    }, 400);
  };

  return (
    <>
      <HeroRotator
        footer={
          <div aria-hidden="true" className="relative overflow-hidden border-t border-white/14 bg-[rgb(20_16_13/0.35)] backdrop-blur-lg">
            <div className="sx-marquee flex w-max gap-11 py-3 text-[12px] text-white/85 whitespace-nowrap">
              {[0, 1, 2, 3].flatMap((round) =>
                MARQUEE.map((item) => (
                  <span key={`${round}-${item}`} className="inline-flex gap-11">
                    <span>{item}</span>
                    <span className="text-ember">●</span>
                  </span>
                )),
              )}
            </div>
          </div>
        }
      >
        <p className="sx-hin m-0 inline-flex items-center gap-2 text-[12px]">
          {check}
          Says she is an AI on every call
        </p>
        <h1 className="sx-hin sx-hin2 m-0 max-w-[640px] text-[clamp(40px,6vw,64px)] leading-[1.02] font-normal tracking-[-0.015em]">
          Someone checks in,
          <br />
          every day
        </h1>
        <p className="sx-hin sx-hin3 m-0 max-w-[400px] text-[16px] leading-6 text-white/85">A warm phone call that remembers yesterday.</p>
        <div className="sx-hin sx-hin4 flex gap-2.5 flex-wrap">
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
        <div className="sx-hin sx-hin6 mt-[30px] grid grid-cols-1 sm:grid-cols-3 gap-5 sm:max-w-[690px] text-[13px]">
          {FACTS.map(([title, text], i) => (
            <div key={title} className={i > 0 ? 'sm:border-l sm:border-white/25 sm:pl-5' : ''}>
              <p className="m-0">{title}</p>
              <p className="m-0 mt-0.5 text-[12px] text-white/70">{text}</p>
            </div>
          ))}
        </div>
      </HeroRotator>

      <section className="pt-[52px] pb-[60px] bg-[linear-gradient(180deg,#FAFAF9_0%,#FFFFFF_100%)]">
        <div className={`${sectionInner} flex flex-col items-center gap-[30px]`}>
          <div className="sx-rv flex items-center gap-3 text-[15px]">
            <span className="inline-flex" aria-hidden="true">
              <img src="/brand/photos/dana.jpg" alt="" width={32} height={32} className="flex-none w-8 h-8 rounded-full object-cover bg-[#E3F2EA]" />
              <img src="/brand/photos/margaret.jpg" alt="" width={32} height={32} className="flex-none w-8 h-8 -ml-2 rounded-full object-cover bg-[#FDE7D8]" />
              <img src="/brand/photos/harold.jpg" alt="" width={32} height={32} className="flex-none w-8 h-8 -ml-2 rounded-full object-cover bg-[#E6EEF9]" />
            </span>
            Built with care coordinators
          </div>
          <ul className="sx-rv sx-rv2 list-none m-0 p-0 flex flex-wrap justify-center items-center gap-x-[52px] gap-y-4">
            {TECH.map((name) => (
              <li key={name} className="text-[22px] tracking-[-0.01em] text-[#8A8178]">
                {name}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="how" className="py-[76px]" aria-labelledby="how-h">
        <div className={`${sectionInner} flex flex-col gap-11`}>
          <div className="sx-rv text-center">
            <h2 id="how-h" className={h2}>
              How it works
            </h2>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-6">
            {STEPS.map((step, i) => (
              <div key={step.title} className={`sx-rv ${REVEAL[i] ?? ''} flex flex-col`}>
                <div className="relative aspect-[4/5] rounded-[20px] overflow-hidden bg-[#E9E3DC]">
                  <img
                    src={`/brand/photos/${step.photo}.webp`}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover"
                    style={{ objectPosition: step.position }}
                  />
                  <span aria-hidden="true" className={`absolute top-3 left-3 w-[30px] h-[30px] rounded-lg ${glass} !border-0 text-[12px] inline-flex items-center justify-center`}>
                    {i + 1}
                  </span>
                  <div className={`absolute left-3.5 right-3.5 bottom-3.5 ${glass} rounded-2xl p-2.5 flex gap-2.5 items-center`}>
                    <span className="flex-none w-[38px] h-[38px] rounded-xl bg-white/15 inline-flex items-center justify-center">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        {step.icon}
                      </svg>
                    </span>
                    <span>
                      <span className="block text-[12px]">{step.label}</span>
                      <span className="block text-[11px] text-white/70">{step.sub}</span>
                    </span>
                  </div>
                </div>
                <h3 className="m-0 mt-5 text-[20px] leading-7 font-normal">{step.title}</h3>
                <p className="m-0 mt-1 text-[14px] leading-[22px] text-muted">{step.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Showcase />

      <section id="hard" className="pt-[84px] pb-6" aria-labelledby="hard-h">
        <div className={`sx-rv ${sectionInner}`}>
          <div className="rounded-[32px] bg-[#F6F1EA] p-8 sm:p-14 flex flex-wrap items-center gap-10 overflow-hidden">
            <div className="flex-[1_1_360px] flex flex-col gap-4">
              <p className={eyebrow}>For quieter weeks too</p>
              <h2 id="hard-h" className={h2}>
                Not only for
                <br />
                getting older
              </h2>
              <p className="m-0 max-w-[380px] text-[15px] leading-[23px] text-[#4A433D]">
                Recovering from surgery, living with a long illness, or just going through a hard stretch. A friendly voice each day helps.
              </p>
              <div className="flex gap-2.5 flex-wrap mt-1.5">
                <Link to="/try/call" className={pillDark}>
                  Try a call
                </Link>
              </div>
              <p className="m-0 mt-1 text-[12px] text-muted">
                In crisis? Call or text <a href="tel:988">988</a>, any time.
              </p>
            </div>
            <div aria-hidden="true" className="flex-[1_1_380px] relative h-[340px] max-sm:hidden">
              <img src="/brand/photos/hero-sunlit.webp" alt="" loading="lazy" className={`${print} left-[4%] top-[30px] w-[210px] h-[250px] -rotate-6`} />
              <img src="/brand/photos/hero-armchair.webp" alt="" loading="lazy" className={`${print} left-[34%] top-0 w-[220px] h-[260px] object-[60%_40%] rotate-3`} />
              <img src="/brand/photos/hero-colorful.webp" alt="" loading="lazy" className={`${print} right-[2%] top-[60px] w-[200px] h-[240px] rotate-[8deg]`} />
            </div>
          </div>
        </div>
      </section>

      <section id="team" className="pt-16 pb-[72px]" aria-labelledby="team-h">
        <div className={`${sectionInner} flex flex-col gap-[34px]`}>
          <div className="sx-rv">
            <h2 id="team-h" className={h2}>
              Who you'll talk to
            </h2>
          </div>
          <div className="flex flex-wrap gap-8">
            <article className="sx-rv flex-[1_1_440px] flex gap-[22px] items-center">
              <div className="flex-none w-[200px] max-sm:w-[120px] aspect-square rounded-[20px] overflow-hidden bg-sand flex items-center justify-center">
                <div className="w-full h-full bg-ink flex items-center justify-center">
                  <svg viewBox="0 0 256 256" width="110" height="110" role="img" aria-label="Wren, the WarmCall assistant">
                    <path d="M211.79 95.14 A90 90 0 1 1 160.86 44.21 A37 37 0 0 0 143.36 74.15 A56 56 0 1 0 181.85 112.64 A37 37 0 0 0 211.79 95.14 Z" fill="#FBF5EC" />
                    <circle cx="180.33" cy="75.67" r="28" fill="#E06A1F" />
                  </svg>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-muted inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="w-[7px] h-[7px] rounded-full bg-ember" />
                  Always says she is an AI
                </span>
                <h3 className="m-0 mt-0.5 text-[22px] leading-7 font-normal">Wren</h3>
                <p className="m-0 text-[14px] text-muted">AI assistant. Every daily call.</p>
              </div>
            </article>
            <article className="sx-rv sx-rv2 flex-[1_1_440px] flex gap-[22px] items-center">
              <div className="flex-none w-[200px] max-sm:w-[120px] aspect-square rounded-[20px] overflow-hidden bg-sand flex items-center justify-center">
                <img src="/brand/photos/dana-big.webp" alt="Dana Ruiz, care coordinator" loading="lazy" className="w-full h-full object-cover object-[50%_15%]" />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] text-muted inline-flex items-center gap-1.5">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z" />
                    <path d="m8.8 12 2.2 2.2 4.2-4.4" />
                  </svg>
                  On duty until 10 PM
                </span>
                <h3 className="m-0 mt-0.5 text-[22px] leading-7 font-normal">Dana Ruiz</h3>
                <p className="m-0 text-[14px] text-muted">Care coordinator. When you need a person.</p>
              </div>
            </article>
          </div>
        </div>
      </section>

      <Reels />

      <section id="safety" className="mx-4 rounded-[32px] bg-[#FAFAF9] py-[76px]" aria-labelledby="safety-h">
        <div className={`${sectionInner} flex flex-wrap gap-12 items-center`}>
          <div className="flex-[1_1_440px] flex flex-col gap-4">
            <p className={`sx-rv ${eyebrow}`}>Safety</p>
            <h2 id="safety-h" className={`sx-rv ${h2}`}>
              Safe by design
            </h2>
            <ul className="list-none m-0 mt-3.5 p-0 flex flex-col gap-3.5">
              {SAFETY.map((item, i) => (
                <li key={item} className={`sx-rv ${REVEAL[i] ?? ''} flex gap-3 items-center`}>
                  <span aria-hidden="true" className="flex-none w-[26px] h-[26px] rounded-full bg-[#ECFDF5] text-[#065F46] inline-flex items-center justify-center">
                    {check}
                  </span>
                  <span className="text-[15px]">{item}</span>
                </li>
              ))}
            </ul>
            <Link to="/try/call" className={`sx-rv ${pillDark} self-start mt-4`}>
              Try a call
            </Link>
          </div>
          <div className="sx-rv sx-rv2 flex-[1_1_420px] relative aspect-[9/10] max-h-[540px] rounded-[28px] overflow-hidden bg-[#3A302A]">
            <img src="/brand/photos/band-walter.webp" alt="An older man smiling at home" loading="lazy" className="absolute inset-0 w-full h-full object-cover object-[50%_25%]" />
            <div className={`absolute left-1/2 bottom-[26px] -translate-x-1/2 w-[76%] ${glass} rounded-xl p-4 flex flex-col gap-2.5 text-[13px]`}>
              <div className="flex items-center gap-2">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z" />
                  <path d="m8.8 12 2.2 2.2 4.2-4.4" />
                </svg>
                Safety checks
              </div>
              {['Identity confirmed', 'No medical advice', 'No crisis words'].map((item) => (
                <span key={item} className="flex gap-2 items-center">
                  {check}
                  {item}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="try" className="pt-[92px] pb-[84px]" aria-labelledby="try-h">
        <div className="max-w-[720px] mx-auto px-8 flex flex-col items-center gap-3 text-center">
          <p className={`sx-rv ${eyebrow}`}>Free, no account</p>
          <h2 id="try-h" className={`sx-rv ${h2}`}>
            Get a call back
          </h2>
          <div className="sx-rv sx-rv2 w-full">
            {config !== undefined ? (
              <CallbackForm config={config} prefillPhone={prefillPhone} />
            ) : (
              <p className="m-0 mt-[22px] text-[14px] text-muted">
                {error !== undefined ? 'The callback form could not be loaded. Call the number or use your browser instead.' : 'Loading…'}
              </p>
            )}
          </div>
          <table className="sx-rv sx-rv3 mt-[22px] w-full border-separate border-spacing-0 overflow-clip border border-line rounded-2xl text-[14px] text-left">
            <tbody>
              {CALL_FACTS.map(([label, value], i) => (
                <tr key={label}>
                  <th scope="row" className={`font-normal text-left px-[18px] py-3.5 ${i < CALL_FACTS.length - 1 ? 'border-b border-[#F1ECE6]' : ''}`}>
                    {label}
                  </th>
                  <td className={`px-[18px] py-3.5 text-[#4A433D] ${i < CALL_FACTS.length - 1 ? 'border-b border-[#F1ECE6]' : ''}`}>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="sx-rv m-0 mt-2 text-[14px] text-muted">
            {phoneHref !== null && config?.phoneNumber != null ? (
              <>
                Or call{' '}
                <a href={phoneHref} className="text-ink">
                  {formatPhone(config.phoneNumber)}
                </a>{' '}
                from any phone.
              </>
            ) : error !== undefined ? (
              'The phone number could not be loaded. You can still call from your browser.'
            ) : config !== undefined ? (
              'The phone number is not available right now. You can still call from your browser.'
            ) : (
              'Loading the phone number…'
            )}
            {config?.demoResident != null && (
              <>
                {' '}
                <Link to="/try/call?as=margaret" className="text-ink">
                  Talk as {config.demoResident.preferredName} in your browser
                </Link>
                .
              </>
            )}
          </p>
        </div>
      </section>

      <SiteFooter onCallMe={callMe} />
    </>
  );
}
