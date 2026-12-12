import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { CallbackRequest, CallbackResponse, PublicConfig } from '@shared/api-types';
import { ApiError, apiSend, useApi } from '../../api/client';
import { Banner, Button, Icon, TextField, buttonClass } from '../../components';
import { callbackMessage, normalizeNanpPhone } from '../live/callback';
import './public-pages.css';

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

function CallbackForm({ config }: { config: PublicConfig }) {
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
      <div className="try-form">
        <Banner tone="warning">
          <strong style={{ fontWeight: 500 }}>Callbacks are paused for today.</strong> You can still call the number or use your browser.
        </Banner>
      </div>
    );
  }

  if (state.kind === 'done') {
    return (
      <div className="try-form" role="status">
        <h3 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>Wren is on her way</h3>
        <p className="try-form-note" style={{ fontSize: 14, lineHeight: '22px' }}>
          Expect a call in about two minutes. Wren will say she is an AI and ask if now is a good time. Hang up whenever you like.
        </p>
      </div>
    );
  }

  return (
    <form
      className="try-form"
      onSubmit={(event) => {
        void submit(event);
      }}
      noValidate
    >
      <TextField
        label="Phone number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="+1 555 010 0199"
        value={phone}
        onChange={(event) => {
          setPhone(event.target.value);
        }}
        help="US and Canada only. One call per number per day, up to 4 minutes."
        {...(phoneError !== undefined ? { error: phoneError } : {})}
        required
      />
      <TextField
        label="What should Wren call you?"
        type="text"
        autoComplete="given-name"
        maxLength={40}
        value={firstName}
        onChange={(event) => {
          setFirstName(event.target.value);
        }}
      />
      {siteKey !== null && <TurnstileWidget siteKey={siteKey} onToken={onToken} resetSignal={resetSignal} />}
      {state.kind === 'error' && <Banner tone="danger">{state.message}</Banner>}
      <Button type="submit" variant="primary" size="lg" disabled={state.kind === 'sending'}>
        {state.kind === 'sending' ? 'Sending…' : 'Call me in 2 minutes'}
      </Button>
      <p className="try-form-note">Transcripts appear on the dashboard with your first name and the last two digits of your number.</p>
    </form>
  );
}

const STEPS = [
  {
    title: 'A call at the usual time',
    text: 'The care team sets a time. Wren rings, says who she is and that she is an AI, and asks if now is good.',
    art: 'Margaret Ellis · Daily at 8:00 AM',
  },
  {
    title: 'It remembers last time',
    text: 'Tell her something. Next call, she asks how it went, so nobody has to repeat themselves.',
    art: "How's the knee today? Yesterday you said the stairs were hard.",
  },
  {
    title: 'Change of plans, done',
    text: 'Ask for another time. She reads it back to check, and the schedule updates.',
    art: 'Tomorrow, 6:00 AM · Asked by Margaret',
  },
  {
    title: 'A person when it matters',
    text: 'If something sounds wrong, she brings in the coordinator on duty, or says when they will ring back.',
    art: 'Dana is joining the call · Care coordinator',
  },
];

const SAFETY = [
  ['Always says it is an AI', 'Every call opens with who is calling and that a care coordinator reads the notes.'],
  ['No medical advice', "Health questions go to the person's own clinician or the care team."],
  ['Emergencies get a fixed script', 'Words like chest pain or wanting to die trigger reviewed lines for 911 or 988 and alert a person.'],
  ['Checks who it is talking to', 'Health details stay private until the caller answers a security question.'],
  ['Calls only when agreed', 'No calls in quiet hours unless the person asked for that time.'],
  ['Demo data only', 'Every resident here is fictional. Your number is shown only by its last two digits.'],
] as const;

export function TryItPage() {
  const { data: config, error } = useApi<PublicConfig>('/api/public-config');
  const phoneHref = config?.phoneNumber != null ? `tel:${config.phoneNumber.replace(/[^+\d]/g, '')}` : null;

  return (
    <>
      <section className="try-hero" aria-labelledby="try-title">
        <img src="/brand/photos/hero-phone.jpg" alt="An older woman in a winter hat talking on her mobile phone" />
        <div className="try-hero-scrim" aria-hidden="true" />
        <div className="try-hero-body">
          <p className="try-hero-badge">
            <Icon name="shield" size={16} />
            Says she is an AI on every call
          </p>
          <h1 id="try-title">A friendly call every day, from someone who remembers.</h1>
          <p className="try-hero-lead">
            WarmCall checks in on people who live alone or are recovering, at the times their care team sets, and brings in a person when
            something sounds wrong.
          </p>
          <div className="try-hero-actions">
            <Link className={`${buttonClass('default', 'lg')} btn-light`} to="/try/call">
              Call from your browser
            </Link>
            {config?.demoResident != null && (
              <Link className={`${buttonClass('default', 'lg')} btn-outline-light`} to="/try/call?as=margaret">
                Talk as {config.demoResident.preferredName}
              </Link>
            )}
          </div>
          <p className="try-hero-phone">
            {phoneHref !== null && config?.phoneNumber != null ? (
              <>
                Or call <a href={phoneHref}>{formatPhone(config.phoneNumber)}</a> from any phone
              </>
            ) : error !== undefined ? (
              'The phone number could not be loaded. You can still call from your browser.'
            ) : config !== undefined ? (
              'The phone number is not available right now. You can still call from your browser.'
            ) : (
              'Loading the phone number…'
            )}
          </p>
          <div className="try-hero-facts">
            <div>
              <p>At the time you choose</p>
              <p>Daily check-ins, moved when asked</p>
            </div>
            <div>
              <p>Remembers last time</p>
              <p>Picks up yesterday's conversation</p>
            </div>
            <div>
              <p>A person when it matters</p>
              <p>Hands over to the care team</p>
            </div>
          </div>
        </div>
      </section>

      <section id="how" className="try-section" aria-labelledby="how-h">
        <div className="try-section-intro">
          <h2 id="how-h">How it works</h2>
          <p>Four things to try on a call. Each one shows up on the dashboard as it happens.</p>
        </div>
        <div className="try-steps">
          {STEPS.map((step, index) => (
            <div key={step.title} className="try-step">
              <div className="try-step-art">
                <span className="try-step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="try-step-card">{step.art}</div>
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="safety" className="try-section" aria-labelledby="sf-h">
        <div className="try-safety">
          <div>
            <h2 id="sf-h">Safe by design</h2>
            <p style={{ margin: '10px 0 0', fontSize: 17, color: 'var(--ink-muted)' }}>
              A check-in call is not a doctor's visit. WarmCall is built so it never pretends to be one.
            </p>
          </div>
          <div className="try-safety-grid">
            {SAFETY.map(([title, text]) => (
              <div key={title} className="try-safety-item">
                <span className="try-safety-icon">
                  <Icon name="check" size={16} />
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="call" className="try-section" aria-labelledby="cb-h">
        <div className="try-call">
          <div className="try-call-text">
            <h2 id="cb-h">Have Wren call you</h2>
            <p style={{ fontSize: 17, color: 'var(--ink-muted)' }}>The best way to see the memory: talk once, then let her call you back.</p>
            <div className="try-call-step">
              <span aria-hidden="true">1</span>
              <p>A call{config?.phoneNumber != null ? ` from ${formatPhone(config.phoneNumber)}` : ''} in about two minutes.</p>
            </div>
            <div className="try-call-step">
              <span aria-hidden="true">2</span>
              <p>Wren says she is an AI and asks if now is a good time.</p>
            </div>
            <div className="try-call-step">
              <span aria-hidden="true">3</span>
              <p>Hang up whenever you like. Ask her to call back and she will.</p>
            </div>
          </div>
          {config !== undefined ? (
            <CallbackForm config={config} />
          ) : (
            <div className="try-form">
              <p className="try-form-note" style={{ fontSize: 14 }}>
                {error !== undefined ? 'The callback form could not be loaded. Call the number or use your browser instead.' : 'Loading…'}
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="try-band">
        <div>
          <h2>Watch the call as it happens</h2>
          <p>
            See each word, every interruption, the tools Wren uses and how many milliseconds each reply took. After the call, a short
            summary and anything a person should look at.
          </p>
        </div>
        <Link className="try-band-link" to="/app">
          Open the dashboard
          <Icon name="chevronRight" size={16} />
        </Link>
      </section>
    </>
  );
}
