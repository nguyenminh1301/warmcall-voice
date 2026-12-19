# WarmCall Voice: architecture

This document describes how the code works today. [DESIGN.md](DESIGN.md) holds the reasoning and the alternatives that were rejected.

## 1. Components

One Node.js 22 TypeScript process runs everything. SQLite (better-sqlite3) is the only datastore.

```mermaid
flowchart LR
  P[Phone or browser] --> T[Twilio Voice and ConversationRelay]
  T -->|signed webhooks| H[HTTP routes]
  T <-->|signed wss /relay| S[Relay session]
  S --> C[Prompt, tools, crisis check]
  S --> R[LLM router]
  R --> G[Gemini]
  R --> D[DeepSeek]
  R --> O[OpenRouter]
  H --> DB[(SQLite)]
  S --> DB
  SC[Scheduler] -->|Calls API| T
  SC --> SG[Spend guard]
  W[Post-call worker] --> R
  W --> DB
  DB --> B[Event bus]
  B -->|SSE| UI[Dashboard and Try-it page]
```

| Component | Code | Role |
|-----------|------|------|
| HTTP routes | `src/routes/` | TwiML webhooks (`/twiml/inbound`, `/twiml/outbound`, `/twiml/after-relay`, `/twiml/whisper`, `/twiml/after-dial`), call status (`/twilio/status`), Voice SDK tokens, the callback form, and the JSON API the web app reads. Every Twilio webhook is checked against its request signature (`src/twilio/signature.ts`). |
| Relay socket | `src/relay/route.ts` | `GET /relay` WebSocket. The upgrade is accepted only with a valid Twilio signature. The `setup` frame creates a call runtime. |
| Call runtime | `src/relay/call-runtime.ts` | Resolves the person, creates the call row, builds the call context and tools, stores every turn, and arms the wrap-up and hard time limits. |
| Relay session | `src/relay/session.ts` | One per call. Handles `prompt`, `interrupt` and `error` frames, streams reply text to Twilio clause by clause, runs the crisis check, and sends `end` once the closing line has been spoken. |
| Agent | `src/agent/` | System prompt (`prompt.ts`), tools (`tools.ts`), crisis phrases and scripts (`crisis.ts`), fixed lines (`canned.ts`). |
| LLM router | `src/llm/router/` | Provider registry, health, ranking, hedging and mid-reply continuation. |
| Scheduler and dialer | `src/calls/` | Places due outbound calls through the Twilio Calls API. Guest rules in `guest-policy.ts`, budget kill switch in `spend-guard.ts`. |
| Post-call worker | `src/postcall/` | Turns a finished call into a summary, check-in data, alerts and memory. |
| Storage | `src/db/` | Migrations (`schema.ts`), seed data for six fictional residents, query helpers. |
| Events | `src/events/`, `src/routes/api-events.ts` | An in-process bus that feeds the dashboard over `GET /api/events` (server-sent events). |
| Web app | `web/` | React and Vite, built to static files and served by the same process: the public Try-it page (`/`) and the coordinator app (`/app`). |

## 2. Call flows

In all flows Twilio plays the welcome greeting itself from the TwiML, so the caller hears a greeting before any LLM request. The TwiML passes call context (direction, purpose, person id, scheduled call id) to the relay as custom parameters.

### 2.1 Inbound call

1. Twilio posts to `/twiml/inbound`. The caller ID is looked up.
2. A known resident gets a greeting by name and `purpose=inbound`. An unknown number becomes a guest record (`findOrCreateGuestByPhone`) with a demo greeting that asks for a first name. A known guest is greeted by name.
3. The TwiML is a `<Connect action="/twiml/after-relay">` with `<ConversationRelay>` pointing at `wss://<host>/relay`.
4. The relay `setup` frame creates (or, for a reconnect on the same Twilio call, continues) the call row.
5. Each `prompt` frame runs the session turn loop (section 3). Residents must pass the identity check (`verify_identity`, birth year compared with a stored scrypt hash on the server) before the prompt includes any health detail or earlier call. Two failures lock the check for the call.
6. The call ends by `end_call`, a mutual goodbye, the hard time limit, a handoff, two unanswered silence checks, a fatal relay error, or the caller hanging up. `finish()` closes the row and queues the post-call job (section 3.1).

Browser calls from the Try-it page use the same route. Their caller identity is `client:guest-…` and they are limited per day. A visitor can also talk as the demo resident, which is trusted and skips the identity check. `client:coordinator` never reaches the agent.

### 2.2 Scheduled outbound call

1. The scheduler ticks every `SCHEDULER_TICK_S` (60 s) when `OUTBOUND_CALLS_ENABLED=true`. It takes due `scheduled_calls` (at most 10 per tick).
2. It cancels daily default check-ins without dialing them (they are shown as simulated, because the demo residents are fictional), skips people without a phone and guest numbers outside the US and Canada, and asks the spend guard whether outbound calling is allowed.
3. The dialer creates the call with a time limit, a 30 s ring timeout, `url=/twiml/outbound?scheduledCallId=…` and a status callback.
4. `/twiml/outbound` greets a resident for a check-in, or a guest for a callback, and returns the same ConversationRelay TwiML.
5. `/twilio/status` records progress. For `no-answer`, `busy`, `failed` and voicemail it schedules a retry after `OUTBOUND_RETRY_DELAY_S` up to `OUTBOUND_MAX_RETRIES`, then raises one "unreachable" alert.

**Voicemail.** The dialer sets `machineDetection: DetectMessageEnd` with `asyncAmd: false`, so Twilio finishes machine detection before it requests `/twiml/outbound` and passes `AnsweredBy`. If it is `machine_end_beep`, `machine_end_silence`, `machine_end_other` or `fax`, the route does not start ConversationRelay. It stores `voicemail` as the scheduled call's last status and returns TwiML that says one fixed message and hangs up: a greeting by name, "Wren from Sunrise Care", that it will try again later, and no health words (guests hear it as a returned call). When the call then completes, `/twilio/status` sees the stored `voicemail` status and treats the outcome as unanswered: the same retry and "unreachable" alert as `no-answer`, not a finished check-in.

### 2.3 Guest callback

A guest (a phone caller, a browser visitor, or the Try-it form at `POST /api/callback-request`) is offered a check-in callback in about two minutes.

1. The `schedule_guest_callback` tool (or the form) checks `decideGuestCallback`: a plain US or Canadian number (Caribbean, premium and toll-free area codes are blocked), one guest callback per number per UTC day, and `GUEST_CALLBACK_DAILY_CAP` in total per day.
2. If allowed, a `scheduled_calls` row with source `judge` is created, due in the requested minutes.
3. The scheduler places it (section 2.2). The prompt for the callback includes the notes saved with `save_guest_details`, so the agent continues what the guest said.
4. Guest records expire after seven days.

The form is protected by Cloudflare Turnstile when keys are set and by a per-IP limit. It answers `callbacks_paused` while outbound calls are off.

### 2.4 Handoff to a coordinator

A handoff starts from the `transfer_to_human` tool, or from a crisis phrase.

```mermaid
sequenceDiagram
  participant Caller
  participant Twilio
  participant Server
  participant Coordinator as Coordinator browser
  Caller->>Twilio: "Can I talk to a person?"
  Twilio->>Server: prompt frame over /relay
  Server->>Server: LLM calls transfer_to_human(reason, reasonCode, summary)
  Server->>Twilio: text "I'm connecting you..." then end + handoffData
  Twilio->>Server: POST /twiml/after-relay (HandoffData)
  Server->>Server: handoff_status = ringing, publish event
  Server->>Twilio: Dial Client coordinator (ring timeout 20 s, whisper url)
  Twilio->>Coordinator: ring (dashboard shows reason and summary)
  Coordinator->>Twilio: answer
  Twilio->>Coordinator: GET/POST /twiml/whisper (heard by coordinator only)
  Server->>Server: handoff_status = connected
  Twilio-->>Caller: bridge caller and coordinator
  alt nobody answers
    Twilio->>Server: POST /twiml/after-dial (not completed)
    Server->>Server: handoff_status = unanswered, "call back" alert
    Server->>Twilio: ConversationRelay, purpose no_one_available
    Twilio->>Caller: apology, agent takes a message
  end
```

- The server waits for the closing line to be spoken before it sends `end`. The relay does not document whether `end` waits for queued speech, so the delay is estimated from the text length (about 65 ms per character, at most 15 s).
- A crisis phrase never reaches the model. The session speaks a fixed script (988 for self-harm, 911 for a medical emergency), raises an urgent alert with the caller's words as the quote, and hands off with `reasonCode: safety`.
- The whisper says whether the caller is urgent, who they are, whether their identity was confirmed, the reason and the first sentence of the summary.
- When the agent reconnects after an unanswered handoff, the same Twilio call SID reuses the same call row and turn numbering. The post-call job waits 90 s after each end, so one call is analysed once, as a whole.

## 3. Turn loop and interruptions

For each final `prompt` frame the session:

1. Drops filler-only text ("hmm", "uh-huh") and empty text.
2. Runs the crisis patterns on the caller's text. A match takes the path above.
3. Appends the user turn and asks the router for a reply, with the system prompt rebuilt for that request (verification can change it) and the call's tools.
4. Buffers streamed text up to a clause boundary or 60 characters, sends it as `text` tokens, and sends `last` when the reply ends.
5. Runs tools as the model calls them. `transfer_to_human` and `end_call` stop generation after the tool step so the model cannot speak again.
6. On an `interrupt` frame, aborts the in-flight reply and keeps only `utteranceUntilInterrupt` in history, so history holds what the caller heard.
7. Two failed replies in a row close the call with a fixed line, raise an alert and promise a callback. A single failure speaks "Sorry, I missed that."

The prompt asks for short spoken replies (one or two sentences), no markdown and one question per turn. It forbids medical advice, diagnosis and medication changes.

### 3.1 Error paths

**Silence checks.** When `SILENCE_PROMPT_S` is above 0 (default 10; always off for text sessions), the session starts a timer each time the agent finishes speaking. It counts from the estimated end of the spoken line (`speechDelayMs`), so a long line is not counted as silence. Any caller activity (a partial or final prompt, filler, an interrupt, a DTMF digit) resets the unanswered count and restarts or stops the timer. If the timer fires while no reply is streaming:

1. First check: "Are you still there?"
2. Second check: "I'm still here whenever you're ready."
3. A third expiry says a fixed goodbye ("I can't hear you, so I'll let you go for now...") and ends the call after it is spoken.

So there are two checks and then the goodbye. The fixed lines are stored as assistant turns and never go through the model.

**Hang-up mid-reply.** When the socket closes, the route calls `finish()`. It closes the session, which aborts the in-flight reply and stops every timer. The part of the reply already sent to Twilio is stored as an interrupted assistant turn, so the transcript shows what the caller could have heard. `finish()` is guarded by a flag, so a socket close and a failure path that both reach it end the call row, publish `call ended` and queue the post-call job only once.

**Fatal relay errors.** Each `error` frame is logged and counted. If its description matches a fatal pattern (`fatal`, `unrecoverable`, `unauthorized`, `authentication`, `unsupported`, or an invalid voice, language or configuration), the session takes the same path as two failed replies: it speaks the fixed closing line, raises the agent-failure alert and ends the call. Other error frames are only counted and the call carries on.

Tools: `schedule_call`, `add_note`, `flag_concern`, `transfer_to_human`, `verify_identity` and `end_call` for residents, plus `save_guest_details` and `schedule_guest_callback` for guests. Every call is stored as a `tool_events` row.

Time limits: the agent is told to wrap up at 5 minutes (guests 3), and the session ends the call at 7 minutes (guests 4).

## 4. LLM router

`src/llm/router/` sits on the Vercel AI SDK. `build.ts` registers a provider only when its key is configured, so a server with one key still routes.

| Provider | Classes | Notes |
|----------|---------|-------|
| Gemini (`GEMINI_MODEL`) | conversation, dev, postcall | Free tier with local per-minute and per-day counters. A share of the daily quota (`GEMINI_DAILY_RESERVE`) is kept for real calls, and developer requests stop first. |
| DeepSeek (`DEEPSEEK_MODEL`) | conversation, postcall | Paid, with a daily spend cap (`DEEPSEEK_DAILY_SPEND_CAP_USD`). Tried first for post-call work, which is not latency sensitive. |
| OpenRouter (`OPENROUTER_MODEL`) | conversation, dev | Free models, last resort for conversation. |

For each request the router:

1. Keeps providers allowed for the task class that are not in cooldown and not at their limits. A 429, a 5xx or a network failure starts a cooldown that honors `Retry-After`, defaults to `LLM_COOLDOWN_DEFAULT_S`, doubles on repeats (at most 10 minutes), and ends with one probe request.
2. Orders them: the provider that served the previous turn of this call first, then by rolling median time to first token over the last `LLM_TTFT_WINDOW` requests, then by priority.
3. Hedges: if the first provider gives no token within `LLM_HEDGE_MS` (700 ms), the same request goes to the next one and the first to produce a token wins. The losing attempt is aborted, and a tool call from it can never run.
4. Continues: if a stream dies after part of the reply was sent, the spoken part goes to the next provider as the start of the assistant turn. If none can continue, the session speaks a bridge line ("Sorry, I lost my train of thought...").
5. Reports each attempt (provider, time to first token, total time, tokens, cost estimate, hedge and fallback flags) into `llm_usage`, and the turn rows carry the same data for the live view.

Text sessions (`npm run fake-relay`, `npm run scenarios`, task class `dev`) never use the paid provider, during the call or in the post-call job.

## 5. Memory and post-call

Memory is one row per person: profile JSON, a rolling summary and open items (at most 8). The system prompt includes these at call start, but only after the identity check for an inbound resident. Full transcripts are never put in the prompt. Coordinators can edit memory in the dashboard (`PUT /api/people/:id/memory`).

When a call ends and the caller said something, `enqueuePostCall` adds a `jobs` row due 90 s later. The worker:

1. Builds a transcript with identity answers withheld.
2. Asks the router (task class `postcall`) for JSON validated with zod: coordinator summary, mood, loneliness signal, sleep, meals, pain, medication, social contact, notable events, concerns with exact quotes, a rewritten rolling summary and open items to add or close. Invalid JSON is sent back with the errors, up to three tries.
3. Applies it: the call's summary, check-in data and `wellbeing_status` (ok, attention or urgent), alerts for concerns that were not already flagged during the call, updated memory, and for residents the next default check-in, which the schedule shows but the scheduler never dials.

A failed job is retried after 1, 5 and 15 minutes and marked failed after 4 attempts. Jobs left running by a crash are recovered at start. The weekly report per person (`GET /api/people/:id/weekly-report`) is computed from the stored check-in data and alerts.

## 6. Data model

All timestamps are ISO-8601 UTC text. Migrations are append-only (`PRAGMA user_version`).

```mermaid
erDiagram
  people ||--o| memory : has
  people ||--o{ scheduled_calls : receives
  people ||--o{ calls : takes_part_in
  people ||--o{ notes : has
  people ||--o{ alerts : has
  calls ||--o{ turns : contains
  calls ||--o{ tool_events : records
  calls ||--o{ llm_usage : costs
  calls ||--o| jobs : analysed_by
  scheduled_calls ||--o{ calls : produces
  calls ||--o{ alerts : raises
```

| Table | Holds |
|-------|-------|
| `people` | Residents and guests (`type`), phone, timezone, default call time, hashed verification answer, guest expiry. |
| `memory` | Profile, rolling summary, open items. |
| `scheduled_calls` | Due time, reason, source (`default`, `agent`, `judge`, `manual`), status, attempts, last Twilio status. |
| `calls` | Direction, channel (`voice` or `text`), timings, summary, check-in JSON, wellbeing status, handoff status, reason and summary, a view key that lets a browser guest read their own call. |
| `turns` | Text and spoken text per turn, interruption flag, provider, model, time to first token, hedge and fallback flags. |
| `tool_events` | Tool name, input and output. |
| `alerts` | Level (`attention` or `urgent`), reason, quote, kind (`concern` or `callback`), status, owner. |
| `notes`, `llm_usage`, `jobs` | Coordinator notes, per-request model usage, post-call queue. |

On first start with an empty database, `src/db/seed.ts` loads six fictional residents with past calls. `DEMO_RESIDENT_PHONE` maps the demo resident to a real handset.

## 7. Safety and spend guard

Safety:

- Crisis phrases (self-harm, chest pain, cannot breathe, fell and cannot get up, and similar) are matched with patterns on every caller utterance, with no model request. The reply is a fixed script followed by a handoff and an urgent alert.
- The prompt forbids medical advice. Health details and earlier calls are withheld until the identity check passes, and the stored answer is never in the prompt or logs.
- The Try-it page and the dashboard state that all data is fictional.

Abuse and spend:

- Outbound calls are off unless `OUTBOUND_CALLS_ENABLED=true`.
- `SpendGuard` reads the Twilio balance (cached for 60 s, polled every 10 minutes). Outbound dialing is allowed only while the balance is known, the start balance is set, and money spent since then is below `TWILIO_BUDGET_USD` minus `TWILIO_OUTBOUND_STOP_REMAINING_USD`. It fails closed. Inbound calls never consult it. `TWILIO_BALANCE_OVERRIDE_USD` simulates a low balance in development.
- Guest callbacks: US and Canada only, one per number per day, a global daily cap, a per-IP limit and Turnstile on the form, and a 4 minute call limit.
- Public browser calls have a per-IP token limit and a daily call cap (`GUEST_BROWSER_TOKENS_PER_IP_HOUR`, `GUEST_BROWSER_CALLS_DAILY_CAP`).
- The whole care app (`/app` and every `/api/*` route except the public list: admin session, public config, guest voice token, callback request, and reads that carry a call's own view key) needs `ADMIN_TOKEN`, the admin key, exchanged for a signed `HttpOnly` cookie. A deny-by-default hook enforces this. Call transcripts and events reach only admins and the holder of that call's view key.
- Secrets live in the environment, never in Git. `npm run check-secrets` scans the history before the repository is made public.
