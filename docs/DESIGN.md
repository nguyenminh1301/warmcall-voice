# WarmCall Voice: design

Date: 2026-12-11. Status: for owner review.

## 1. Intent

WarmCall Voice is an entry for the Twilio Voice AI Hackathon (Devpost), Track 1: The Voice AI Agent. Submission deadline: 2027-01-25 17:00 PT. Judging: 2027-02-04 to 2027-02-16.

It is a voice agent that phones people who live alone or are recovering (for example after surgery) on a schedule set by a care organization, and also answers when they call in. It remembers earlier calls and picks up where the last one left off, uses tools during the call (reschedule, take notes, flag a concern, transfer to a human), and turns each call into structured information a care coordinator can act on.

The why: the entry should stand apart from "a support bot on a phone line" (the Innovation criterion) by being proactive and stateful, and it should score high on the first tie-break criterion, Technological Implementation (real-time speech, interruptions, latency). Judges may never call; the demo video must carry the project.

Owner: one developer, working alone, in Vietnam. Budget is tight; see Constraints.

## 2. Goals

1. A judge who calls the number has a natural, low-latency conversation and then receives a proactive callback from the agent that remembers what they said. This shows proactive calling, memory and tool use within about five minutes.
2. Scheduled outbound check-in calls to registered (fictional) people, with memory across calls and rescheduling by voice ("call me at 6 tomorrow to wake me up").
3. Inbound calls from registered people are recognized and continue from memory, with a light identity check before any health information is repeated.
4. Graceful handling of interruptions, slow or failing LLM providers, silence and unclear speech.
5. A human handoff that a coordinator answers in the browser, with the reason and summary on screen; graceful fallback when nobody is on duty.
6. After each call: a summary, extracted check-in data, a status (ok / attention / urgent) with quoted evidence, updated memory, and the next call scheduled.
7. A coordinator dashboard with a live call view (transcript, tool calls, per-turn latency, which LLM served each turn, fallbacks), call history, alerts, a weekly report per person, and an editable memory.
8. A public "Try it" page: phone number, call-from-browser button, and a request-a-callback form.
9. Stays up and within budget through 2027-02-16.

## 3. Non-goals

- Integration with EHR/FHIR systems or sending reports to real clinicians.
- SMS or messaging (US A2P 10DLC registration is slow and may be refused).
- A family/relatives app, mobile apps, multi-organization accounts, real login and roles.
- Voice biometrics.
- HIPAA compliance. The README states the data is fictional and the product is not a medical device.
- Vietnamese-language calls (possible stretch goal only if everything else is done).
- Answering-machine detection (stretch goal).

## 4. Anti-goals (failure even if it technically works)

- The agent gives medical advice or sounds like a clinician.
- Long silences: the caller waits with nothing said because an LLM is slow or rate-limited.
- A crisis statement (self-harm, fall, chest pain, can't breathe) handled like small talk.
- The callback feature used for toll fraud, or the Twilio balance drained during judging.
- A judge reaches a dead number or a sleeping server.
- Scope creep that leaves no time for a good video.

## 5. Constraints

- Hackathon rules: real-time voice agent on a Twilio phone number using ConversationRelay (chosen), public repo with an open-source license visible in the repo's About section, YouTube video under 3 minutes showing a live call on a real phone early (first 10 to 15 seconds), phone number in the submission, all materials in English, judges get free unrestricted access until judging ends (login credentials must be given if anything is behind a login). Rules allow "a trigger for an outbound call from the project to a judge's provided phone number".
- Language: the agent speaks English.
- Twilio: upgraded (paid) account, so calls to unverified numbers work and there is no trial preamble. US local number, voice enabled, $25 hackathon credit that does not expire. Owner's hard ceiling: $20 of Twilio spend for the whole project, including development, the video and judging. Geographic permissions: US, Canada, Vietnam enabled for outbound; everything else disabled.
- Hosting: Render, paid with an existing Render credit (about $41, valid until 2027-10-01). Keep spend low: suspend when not in use during development; run full time from go-live through 2027-02-16.
- Spending approval (development): every real phone call and every paid DeepSeek request made while building is announced to the owner first, with what it tests and why a cheaper path (text fake, browser call, free model) is not enough. Free models need no approval. Each real test call is planned to collect as much as possible (latency, interruption, tools, memory) so it is not repeated.
- LLM: no budget for premium models. Available: Google AI Studio key (free tier), OpenRouter key (free models), a few dollars of DeepSeek credit.
- Measured Gemini free-tier limits on the owner's project (AI Studio, 2026-12-11): Gemini 3.8 Flash 5 RPM / 20 RPD, which rules it out for conversation. Flash-Lite limits still to be read from AI Studio (community readings: about 15 RPM / 500 RPD). Limits are config values, not code.
- Approximate costs: ConversationRelay $0.07/min plus voice ($0.0085/min inbound US, about $0.014/min outbound US/CA, about $0.18/min outbound to Vietnamese mobiles, about $0.004/min browser leg), number $1.15/month.

## 6. Approaches considered

### 6.1 Voice transport

| Option | Trade-off | Decision |
|---|---|---|
| ConversationRelay | Twilio handles STT, TTS, interruption and turn-taking; we exchange text over WebSocket; works with any text LLM | Chosen |
| Agent Connect | Recommended by Twilio, best when the agent already lives on AWS/Google/Azure/OpenAI; adds a platform we do not use | Rejected |
| Media Streams + speech-to-speech model | Potentially lower latency, but we own the audio pipeline and lose built-in interruption handling; paid realtime models | Rejected |

### 6.2 LLM provider strategy

| Option | Trade-off | Decision |
|---|---|---|
| A. Gemini Flash-Lite free for conversation, DeepSeek as fallback and for post-call work | Near zero cost; depends on a free quota Google can change | Starting point |
| B. DeepSeek primary, Gemini as fallback | More stable quota; DeepSeek latency from the US unmeasured; peak pricing | Kept available |
| C. OpenRouter free models only | 50 requests/day, erratic latency | Rejected as primary; dev and last-resort use only |

The choice between A and B is not hard-coded: the router (6.3) ranks providers by measured time to first token and remaining quota. Week 1 spike measures real latency.

### 6.3 Routing layer

| Option | Trade-off | Decision |
|---|---|---|
| Own voice-aware router in TypeScript on top of Vercel AI SDK | A few hundred lines; can do TTFT-based hedging, per-call stickiness, mid-stream continuation | Chosen |
| LiteLLM Proxy | Fallbacks, cooldowns and RPM limits out of the box, but a separate Python service to host; latency routing measures full response time, not TTFT; no documented hedging; supply-chain incidents in 2026 | Rejected |
| Plain provider SDKs with try/catch fallback | Simplest, but switches only after an error, which means silence on the call | Rejected |

### 6.4 Hosting

| Option | Trade-off | Decision |
|---|---|---|
| Render web service (Starter), US East | TLS and wss on `*.onrender.com`, deploy on push, always-on when paid, covered by existing credit, can be suspended | Chosen |
| VPS (Hetzner/DigitalOcean) + Caddy | A little cheaper, more operations work | Rejected |
| Vercel | WebSocket functions close at max duration (about 5 minutes), no long-running scheduler, no persistent disk | Rejected |

## 7. Architecture

One Node.js 22 TypeScript process does everything:

```
Phone / browser ──PSTN/WebRTC──> Twilio Voice ──webhook──> HTTP routes (TwiML)
                                     │
                                     └─ ConversationRelay ──wss──> /relay WebSocket
                                                                     │
                     ┌───────────────────────────────────────────────┤
                     │ Call session: prompt builder, tools, safety    │
                     │ LLM router ──> Gemini | DeepSeek | OpenRouter  │
                     └───────────────────────────────────────────────┘
Scheduler (60 s tick) ──> Twilio Calls API (outbound)
Post-call worker ──> LLM (DeepSeek) ──> SQLite (memory, alerts, reports)
Dashboard + Try-it page (React/Vite static) <──SSE── live events
```

Components:

1. HTTP server (Fastify, matching Twilio's ConversationRelay tutorials) with routes:
   - `POST /twiml/inbound`: Twilio number voice webhook. Looks up the caller, creates the call record, returns `<Connect action="/twiml/after-relay"><ConversationRelay url="wss://…/relay" …/></Connect>` with call context passed as custom parameters.
   - `POST /twiml/outbound`: TwiML for calls the scheduler places (same shape, outbound context).
   - `POST /twiml/after-relay`: ConversationRelay action callback. Reads `SessionStatus` and `HandoffData`; on handoff returns `<Dial timeout="20" action="/twiml/after-dial"><Client>coordinator</Client></Dial>`; otherwise hangs up.
   - `POST /twiml/after-dial`: if the coordinator did not answer, reconnects ConversationRelay in "nobody on duty" mode so the agent takes a message and closes politely.
   - `POST /twilio/status`: call status callbacks (ringing, answered, no-answer, busy, completed, duration).
   - `POST /api/voice-token`: Voice JS SDK access tokens (identity `guest-<random>` for the Try-it page, `coordinator` for the dashboard).
   - `POST /api/callback-request`: Try-it form (Turnstile-protected).
   - `GET /api/events`: Server-Sent Events stream for the dashboard.
   - REST endpoints the dashboard needs (people, calls, turns, alerts, reports, memory edits, "call now").
   - Twilio request signature validation on every Twilio webhook.
2. Relay WebSocket handler: one session object per call. Handles `setup`, `prompt`, `interrupt`, `dtmf`, `error`. Streams LLM tokens to Twilio as `text` messages (with `last` on the final token). On `interrupt`, cancels the in-flight LLM stream and records how much of the reply was actually spoken (`utteranceUntilInterrupt`) so history reflects what the caller heard. Ends with an `end` message carrying `handoffData` JSON when transferring.
3. Call engine: builds the system prompt (persona, rules, person profile, memory, open items, call purpose), keeps turn history in a provider-neutral format, runs tools, enforces call duration, runs safety checks.
4. LLM router (section 9).
5. Scheduler: every 60 seconds finds due scheduled calls and places them through the Calls API with `timeLimit`, `statusCallback`, and the outbound TwiML URL. Handles retries and quiet hours.
6. Post-call worker: after hang-up, runs extraction and summary, updates memory and alerts, schedules the next default call. Runs in-process from a SQLite-backed job table (retries on crash).
7. Web app (React + Vite, built to static files and served by the same process): Try-it page and coordinator dashboard, including the coordinator softphone (Voice JS SDK).
8. Storage: SQLite (better-sqlite3) file. Seeded from fixture files on first boot if empty.

## 8. Call flows

### 8.1 Scheduled outbound check-in

1. Scheduler finds a due call, checks quiet hours and daily caps, places it.
2. On answer, ConversationRelay connects; `welcomeGreeting` greets by preferred name immediately (no LLM wait), e.g. "Hi Margaret, it's Wren from Sunrise Care, calling for our morning check-in. Is now a good time?"
3. Conversation follows open items first ("Yesterday you mentioned your knee. How is it today?"), then mood, sleep, meals, medication, and something personal from memory.
4. Tools as needed (section 10).
5. Around minute 5 the engine instructs the agent to wrap up; hard `timeLimit` 7 minutes.
6. Post-call worker runs.
7. No answer or busy: retry after 10 minutes, at most 2 retries, then an "unreachable" alert.

### 8.2 Inbound call from a registered person

1. Caller ID matches a person. Agent greets by name.
2. Before repeating any health information from memory, the agent asks the verification question (birth year or a 4-digit PIN set in the person's profile; fictional). Two failures: the agent stays polite, does not reveal profile information, and notes it for the coordinator. Small talk and new information from the caller are fine before verification.
3. Otherwise same as 8.1.

### 8.3 Inbound call from an unknown number (judges)

1. Guest onboarding: the agent introduces WarmCall, explains it is a demo with fictional data, asks the caller's first name, how their day is going, and something to remember (for example a plan for the week).
2. The agent offers a callback in about two minutes as a "first check-in". If the caller agrees and their number is +1 (US/CA) and passes abuse limits (section 13), the agent calls `schedule_call` for now + 2 minutes and confirms. If not eligible (for example a non-US number), the agent explains that callbacks work for US/Canada numbers and suggests the Try-it page.
3. The guest gets a lightweight person record (type `guest`) with memory from this call, so the callback continues the conversation ("You said you're baking for your niece on Saturday...").
4. Guest records are separate from the fictional care roster and expire after 7 days.

### 8.4 Callback requested from the Try-it page

Same as 8.3 step 2 onward, but the call starts outbound with guest onboarding.

### 8.5 Browser call from the Try-it page

Voice JS SDK call to a TwiML App whose voice URL is `/twiml/inbound` with a `guest` context. Same flow as 8.3; the callback offer asks for a phone number to dial (US/CA only).

### 8.6 Human handoff

1. The LLM calls `transfer_to_human(reason, summary)`, or the safety layer triggers it.
2. The agent says it is connecting a coordinator. The server sends `end` with `handoffData`.
3. `/twiml/after-relay` dials `<Client>coordinator</Client>` for up to 20 seconds. The dashboard rings and shows the person, reason and summary before the coordinator picks up.
4. No answer: reconnect ConversationRelay in "nobody on duty" mode; the agent says it has recorded the message and someone will call back; an alert is created.

## 9. LLM router

Uses Vercel AI SDK providers: `@ai-sdk/google`, `@ai-sdk/deepseek`, `@openrouter/ai-sdk-provider` (community). History is stored in the SDK's provider-neutral message format.

Per provider/model entry in config: id, model id, task classes it may serve (`conversation`, `postcall`, `dev`), known limits (RPM, RPD), daily spend cap for paid ones, priority.

Policy for each request:

1. Task class: conversation turns use the conversation pool; post-call extraction and summaries use DeepSeek first; developer text tests use OpenRouter free first to keep Gemini quota.
2. Filter out providers in cooldown (after 429, 5xx or timeout; honor `Retry-After`, default 30 s, exponential backoff on repeats; one probe request ends the cooldown) and providers near their limits (local counters per minute and per UTC day; keep a 15% daily reserve of the Gemini quota for real calls).
3. Stickiness: prefer the provider that served the previous turn of this call if healthy.
4. Rank the rest by rolling median TTFT over the last 20 requests (unknown counts as average).
5. Hedging: send to the first choice; if no first token after 700 ms (configurable), send the same request to the second choice; stream whichever produces a token first; abort the other.
6. Mid-stream failure: if a stream dies after part of the reply was sent to Twilio, send the spoken part to the next provider as the start of the assistant turn and ask it to continue; if no provider is available, end the sentence with a canned bridge line.
7. All providers fail: canned line ("Sorry, I missed that. Could you say it again?"), and after two consecutive failures in a call, a polite close with a promise to call back plus an alert.
8. Record per request: call id, turn, provider, model, TTFT, total time, tokens, fallback/hedge flags, cost estimate. Shown live on the dashboard.

Week 1 spike verifies: streaming tool calls work through the AI SDK for Gemini (Flash-Lite) and DeepSeek; real TTFT from Render US East; whether DeepSeek alone is fast enough (approach B).

## 10. Tools available to the agent during calls

| Tool | Effect |
|---|---|
| `schedule_call(when, reason)` | One-off call that overrides that day's default schedule. Agent reads back the time for confirmation. Rejects times in quiet hours unless the person explicitly asked. Interprets times in the person's timezone. |
| `add_note(text)` | Coordinator-visible note on the person. |
| `flag_concern(level, reason, quote)` | `attention` or `urgent` alert with the caller's own words as evidence. |
| `transfer_to_human(reason, summary)` | Handoff flow 8.6. |
| `verify_identity(answer)` | Checks the answer server-side; the model never sees the stored PIN or birth year. |
| `end_call(reason)` | Agent says goodbye and the server ends the session. |

While a tool runs, the agent may speak a short filler first ("Let me note that down."), which the prompt asks for.

## 11. Memory

Each person has:

1. Profile (fixed facts): preferred name, age, living situation, conditions, medications and times, interests, contacts, timezone, default call time, verification answer (stored outside the prompt).
2. Rolling summary: a few sentences about recent calls, rewritten after each call.
3. Open items: a short list of things to follow up ("knee pain for 3 days", "niece visiting Saturday"), added and closed by the post-call worker.

Profile, summary and open items go into the system prompt at call start. Full transcripts are never put in the prompt. Coordinators can edit memory in the dashboard.

## 12. After the call

The post-call worker sends the transcript to the post-call LLM and requests structured JSON (validated with zod):

- mood (1 to 5), loneliness signal (low/medium/high, based on a couple of naturally asked questions, inspired by the 3-item UCLA loneliness scale but never presented as a diagnosis), sleep, meals, pain (location, self-rated severity), medication taken (yes/no/unknown), social contact, notable events;
- concerns with level and supporting quotes;
- updated rolling summary, open items to add and close;
- one-paragraph summary for the coordinator.

Then: status for the call (ok / attention / urgent), alerts, memory updates, next default call scheduled. Weekly report page per person: 7-day trends of these fields, missed calls, alerts with quotes; printable to PDF from the browser.

## 13. Safety, abuse and limits

Safety:

- System prompt forbids medical advice, diagnosis, and medication changes; the agent suggests contacting their clinician or transfers.
- Crisis detection runs on every caller utterance with a keyword/regex list (no extra LLM request) plus the LLM's own `flag_concern`. On a crisis match the agent uses a fixed script: for self-harm it gives the 988 Suicide & Crisis Lifeline; for medical emergencies it advises calling 911; it then transfers to a human and creates an `urgent` alert. Scripts are reviewed text, not generated.
- The agent never repeats profile health information before verification (8.2).
- The README and the dashboard state: fictional data, not a medical device, not HIPAA compliant.

Abuse and cost:

- Twilio geographic permissions as in Constraints (done in Console).
- Callbacks only to +1 numbers; block premium prefixes (900, 976 and similar).
- One callback per phone number per day; global cap of 10 outbound guest calls per day; guest callbacks limited to 4 minutes (`timeLimit` 240 s, wrap-up at 3 min); per-IP limit on the Try-it form; Cloudflare Turnstile on the form.
- Spend-aware kill switch: the server reads the Twilio account balance every 10 minutes (and before each outbound call). Below $5 left of the $20 ceiling it turns off all outbound calls (guest callbacks and agent-scheduled calls) and keeps inbound working; the Try-it page then says callbacks are paused. A Twilio usage trigger also emails the owner at $15 spent.
- Call length: wrap-up prompt at minute 5; `timeLimit` 7 minutes on outbound calls; server-side timer ends inbound sessions at 7 minutes.
- Quiet hours 06:00 to 21:00 in the person's timezone unless the person requested otherwise.

## 14. Voice and conversation design

- Voice: chosen in the week 1 spike after listening to 5 or 6 English voices across Google, Amazon and ElevenLabs via ConversationRelay; criteria: warm, clear, slightly slow, good on phone audio.
- Agent persona name and the fictional care organization name: placeholders "Wren" and "Sunrise Care", final names left to the builder (must not resemble a real organization).
- Prompt rules: one question per turn, short sentences, no markdown or lists, numbers and times written as spoken, acknowledge before moving on, let the caller lead when they want to talk.
- STT hints with names of people and medications.
- Interruptions: `interruptible` on, stop speaking immediately, history keeps only what was heard.

## 15. Dashboard and Try-it page

Try-it page (public):
- What WarmCall is, in one screen.
- The phone number to call.
- "Call from your browser" button.
- "Have WarmCall call me" form (US/CA numbers).
- "Talk as Margaret" browser call (loads a seeded resident's memory).
- Link to the dashboard.

Coordinator dashboard: the whole care app (`/app` and its API) requires the admin key (owner decision 2026-12-13). Judges get the key with the submission. The Try-it page stays public.

Privacy (there is no public dashboard): everything in the care app, including call lists, transcripts and events, is readable only with the admin key. A browser-call guest gets an unguessable per-call link on the Try-it page that opens only their own live view and transcript, whether the call was a guest call or "Talk as Margaret". Phone guests have no such link (reading one aloud is impractical), so their transcripts stay admin-only. The coordinator softphone and the `coordinator` voice token require the admin key, so a visitor can never answer someone else's handoff. During judging nobody is expected to be on duty (the owner is in Vietnam), so the "nobody on duty" path in 8.6 is the normal path and must feel finished.

Sections:
- People list with status and next call.
- Live call view: streaming transcript, tool calls, per-turn TTFT and provider, interruptions, fallbacks.
- Call detail and history.
- Alerts queue.
- Weekly report per person.
- Memory editor.
- "Call now" button (admin only, to avoid abuse).
- Coordinator softphone that rings on handoff and shows the reason and summary.

Visual design is left to the builder; the dashboard should look like a finished product. The current visual specification is `docs/WEB_REDESIGN.md`.

## 16. Data model (SQLite)

`people` (incl. type `resident` or `guest`, timezone, default call time, verification secret hash), `memory` (profile JSON, rolling summary, open items), `scheduled_calls` (person, time, reason, source: default/agent/judge/manual, status), `calls` (Twilio SID, direction, person, status, start, end, duration, outcome, summary, check-in JSON), `turns` (call, role, text, spoken text, interrupted, provider, model, TTFT, total ms, tokens, fallback flags), `tool_events`, `notes`, `alerts`, `llm_usage`, `callback_requests`, `jobs`. Exact schema left to the builder.

## 17. Sample data

Resident calls (owner decision): the fictional residents have no real phone numbers and are never dialed automatically. Their default schedules show on the dashboard as simulated. One resident, Margaret, is mapped to the owner's Vietnamese mobile: she is called only by "Call now" from the admin view or by an agent-scheduled call she asked for, and an inbound call from that number is recognized as Margaret. The Try-it page also offers "Talk as Margaret" (browser call, cheap) so a judge feels memory at once: the agent follows up on her knee and her garden without waiting for a callback.

Six hand-written fictional residents (for example: a widow with knee pain who loves gardening; a man recovering from hip surgery; a retired teacher with mild memory issues; someone recovering from pneumonia; a socially isolated man whose mood trends down; a woman whose medication adherence slips), each with two or three past call summaries and open items, so the dashboard and memory look lived-in from the first boot. Synthea is not used.

The residents are Margaret Ellis (81, knee pain, gardening), Harold Brooks (77, hip surgery), Ruth Okafor (67, mild memory loss), Luis Ramirez (68, pneumonia recovery), Walter Kim (64, lives alone, mood trending down) and Denise Park (88, medication). The coordinator is Dana Ruiz. They have licensed stock portraits for the demo; credits and rules are in `docs/brand/PHOTOS.md`.

## 18. Deployment and cost plan

- Development: run locally, expose with ngrok (free static domain) for Twilio webhooks and the relay WebSocket. Test conversation logic with a text-only fake ConversationRelay client; use browser calls for listening tests; use the real phone sparingly.
- Render: one web service, Starter instance, region Virginia (US East, closest to Twilio US1). Deploy from GitHub. Suspend whenever not used during development; latency tests run against Render, not ngrok.
- Persistent disk (1 GB) attached only at go-live; before that, the database is seeded on boot and disposable.
- Go-live: about 2027-01-15, then full time until 2027-02-16 at least.
- Health endpoint plus a free uptime monitor alerting by email.
- Secrets only in environment variables; `.env.example` in the repo; git history checked before the repo goes public.
- License: MIT (builder's call, any OSI license works as long as GitHub detects it).

## 19. Demo video (under 3 minutes)

1. 0:00 to 0:15: the phone rings on camera; the agent opens with yesterday's knee pain; dashboard shows live transcript beside it.
2. The person asks to be called at 6 tomorrow to wake up; agent reschedules; dashboard shows the new call.
3. The caller interrupts mid-sentence; agent stops and follows.
4. A concern ("I fell yesterday and my hip hurts") triggers flag and transfer; the coordinator's browser rings with the summary.
5. After hang-up: summary, alert with quote, weekly report.
6. Quick look at latency and provider fallback per turn.
7. Closing: who it is for, how Twilio powers it (ConversationRelay, Voice JS SDK, Calls API), architecture diagram, call-the-number invitation.

Final script written in the last week. The owner plays the resident on a Vietnamese mobile (about $0.25/min; budget about 10 takes).

## 20. Milestones

| By | Milestone |
|---|---|
| 2026-12-20 | Spike: relay round trip on a real call, AI SDK streaming with tools on Gemini and DeepSeek, TTFT from Render, voice chosen |
| 2027-01-03 | Inbound and outbound calls with memory, tools, router with fallback and hedging, scheduler |
| 2027-01-10 | End to end: guest callback, handoff, post-call pipeline, dashboard live view |
| 2027-01-15 | Go-live on Render full time, abuse controls, weekly report, polish |
| 2027-01-22 | Video recorded, README, architecture diagram, English description |
| 2027-01-25 | Submit (deadline 17:00 PT = 2027-01-26 08:00 Vietnam) |
| 2027-02-04 to 02-16 | Keep running, watch alerts and balance |

## 21. Left to the builder

- Exact SQLite schema, file layout, module boundaries, test strategy.
- Fastify plugin choices, SSE vs WebSocket for the dashboard (SSE preferred unless a need appears).
- Dashboard visual design and component library.
- Exact prompt wording, crisis keyword list, canned lines (reviewed for tone).
- Hedge timeout, cooldown defaults, TTFT window size (start with the numbers above and tune from measurements).
- Persona and organization names.

## 22. Open items to confirm

- Gemini Flash-Lite model id and its free-tier limits on the owner's AI Studio project (AI Studio, Rate Limit page, turn on "All models").
- Whether Vercel AI SDK streams tool calls reliably for both Gemini and DeepSeek (spike).
