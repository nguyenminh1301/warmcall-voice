# WarmCall Voice: Master Plan

Each phase has a goal, a task list and a definition of done (DoD). A phase is complete only when its DoD is met.
Every phase follows [DESIGN.md](DESIGN.md). A detailed, test-first task plan is written when a phase starts.

Phases are ordered to reach one real end-to-end call as early as possible, then deepen each part.
Submission deadline: 2027-01-25 17:00 PT.

Markers on tasks:

- `[call]`: needs one or more real phone calls; the owner approves each before it is placed.
- `[paid]`: sends requests to the paid LLM provider; the owner approves first.
- `[owner]`: only the owner can do it (consoles, accounts, recording).

| Phase | Name | Target date |
|---|---|---|
| 0 | Repository foundation | 2026-12-13 |
| 1 | Spike: one real call through the whole chain | 2026-12-20 |
| 2 | Conversation engine and LLM router | 2026-12-28 |
| 3 | Call flows: inbound, outbound, callbacks, handoff | 2027-01-03 |
| 4 | After the call: extraction, memory, alerts | 2027-01-08 |
| 5 | Dashboard and Try-it page | 2027-01-10 |
| 6 | Safety, spend guard and go-live on Render | 2027-01-15 |
| 7 | Polish and conversation quality | 2027-01-20 |
| 8 | Video and submission | 2027-01-25 |

Phases 4 and 5 touch different files and can run in parallel.

## Twilio budget

Hard ceiling: $20 for the whole project. The server stops outbound calls with $5 of the ceiling left.

| Use | Planned |
|---|---|
| Phone number, about three months | $3.50 |
| Development test calls (Phases 1 to 7) | $4.00 |
| Video takes | $4.00 |
| Judging (inbound calls, guest callbacks) | $3.50 before outbound stops |
| Buffer kept for inbound calls after outbound stops | $5.00 |

Browser calls cost far less than phone calls, so listening tests use them; real phone calls are for what only a phone shows (caller ID, carrier audio, ringing, voicemail).

---

## Phase 0: Repository foundation

- **Goal:** a repository with rules, tooling and a runnable empty server.
- **Tasks:**
  1. Rules, `.workspace/`, Git policy, `.env.example`, design and this plan. (done in setup)
  2. GitHub repository (private until go-live), `develop` and `main` branches, PR lint workflow. `[owner]` approves creating it.
  3. Node 22 + TypeScript project: Fastify server with `GET /health`, Vitest, ESLint, `npm run typecheck|test|lint|build` scripts.
  4. CI workflow running typecheck, lint, tests and the repository checks on every PR.
  5. Graphify: install its GitHub App on the repository and index it. `[owner]`
  6. README in its final structure with "in development" status.
- **DoD:** CI green on the first PR into `develop`; `npm run dev` serves `/health`.

## Phase 1: Spike

- **Goal:** prove the chain on one real call and choose the LLM setup with measurements.
- **Tasks:**
  1. `[owner]` Fill `.env`: Twilio keys, number, Google, OpenRouter, DeepSeek keys; read Gemini Flash-Lite limits in AI Studio.
  2. ngrok static domain; number's voice webhook points at `/twiml/inbound`; Twilio signature check.
  3. Minimal ConversationRelay WebSocket handler that streams an LLM reply token by token.
  4. Text fake of ConversationRelay (CLI) for testing conversations without calls.
  5. TTFT probe script: same prompts, streaming with tools, against Gemini Flash-Lite, OpenRouter free models and DeepSeek. `[paid]` for the DeepSeek part (a few cents).
  6. TwiML App and browser call page for cheap listening tests; pick the TTS voice and transcription provider by ear.
  7. One real phone call end to end, measuring turn latency and interruption. `[call]`
- **DoD:** a real call holds a short conversation; a report in `.workspace/reports/` gives TTFT per provider and the chosen setup (approach A, B or C from DESIGN §6.2).

## Phase 2: Conversation engine and LLM router

- **Goal:** the agent talks well, uses tools and survives provider failures, all testable on the text fake.
- **Tasks:**
  1. SQLite schema, seed of six fictional residents with past calls and open items, boot-time seeding.
  2. Conversation engine: system prompt from profile and memory, streaming with the `last` flag, interrupt handling (trim history to what was heard), DTMF, relay errors.
  3. LLM router: quota counters with Gemini reserve, cooldown honoring `Retry-After`, rolling TTFT ranking, hedging, per-call stickiness, mid-stream continuation, task classes, daily paid-spend cap, per-turn metrics.
  4. Tools: `schedule_call`, `add_note`, `flag_concern`, `transfer_to_human`, `verify_identity` (secret checked server-side), `end_call`.
  5. Crisis keyword detection with fixed reviewed scripts (988, 911) and urgent alerts.
  6. Scenario runner (`npm run scenarios`): scripted conversations on the text fake, checking tool calls and safety lines, on free models.
  7. Canned fallback lines when every provider fails.
- **DoD:** scenarios pass on free models; forced provider failures (unit tests) fall back without a silent turn longer than the hedge timeout.

## Phase 3: Call flows

- **Goal:** every call path in DESIGN §8 works.
- **Tasks:**
  1. Inbound from a registered number with identity check (8.2), including the demo resident.
  2. Inbound from an unknown number: guest onboarding and the 2-minute callback offer, US/CA only (8.3).
  3. Scheduler: 60-second tick, quiet hours, caps, retries, `timeLimit` and status callbacks; outbound TwiML (8.1).
  4. Try-it callback request endpoint (8.4) and browser guest calls (8.5).
  5. Handoff: dial the coordinator client for 20 s, then the "nobody on duty" path that feels finished (8.6).
  6. Server-side session timer and wrap-up prompts (5 min; guest callbacks 3 min wrap-up, 4 min limit).
  7. Real-call test pass covering inbound guest, callback, handoff and demo resident, planned as few calls as possible. `[call]`
- **DoD:** each flow works on the text fake or browser call; the real-call pass is logged with latency per turn.

## Phase 4: After the call

- **Goal:** each call leaves useful, structured follow-up.
- **Tasks:**
  1. Job table and worker for post-call processing with retries.
  2. Zod-validated extraction: summary, mood, wellbeing check-in fields, concerns, open items opened or closed.
  3. Memory update: rolling summary and open items fed to the next call.
  4. Alerts for concerns and missed calls; weekly report per resident.
- **DoD:** after a scenario conversation, the next call's prompt carries the new memory; extraction runs on free models and retries on invalid JSON.

## Phase 5: Dashboard and Try-it page

- **Goal:** a finished-looking product that judges can use without credentials.
- **Tasks:**
  1. React + Vite app served by the same server; SSE event stream.
  2. Live call view: transcript as it happens, interruptions, tool events, per-turn latency and provider.
  3. Calls list, resident pages with memory and schedule (simulated for fictional residents), alerts, router metrics.
  4. Try-it page: number, browser call, "Talk as Margaret", callback form with Turnstile, callbacks-paused state.
  5. Privacy rules from DESIGN §15: masked guest numbers, per-call links for browser guests, admin token for coordinator actions and softphone.
- **DoD:** a judge with no login can call, watch the live view and read a seeded resident's history; admin-only actions are refused without the token.

## Phase 6: Safety, spend guard and go-live

- **Goal:** the deployed service runs unattended through judging without draining credit.
- **Tasks:**
  1. Spend guard: balance check every 10 minutes and before each outbound call; outbound off with $5 of the ceiling left; usage trigger email at $15. `[owner]` creates the usage trigger in the Console.
  2. Abuse limits: per-number and global callback caps, per-IP form limit, premium prefix block; geographic permissions confirmed. `[owner]`
  3. Render web service in Virginia from `main`, 1 GB disk, health check, free uptime monitor. `[owner]` approves the deploy.
  4. Latency tuning against Render (hedge timeout, cooldowns) with a short real-call check. `[call]`
  5. Repository goes public with the MIT license visible; secret scan of the full history first. `[owner]`
- **DoD:** service live on Render; a forced low balance turns outbound off and the Try-it page shows it; repository public.

## Phase 7: Polish and conversation quality

- **Goal:** calls feel natural and every error path sounds intentional.
- **Tasks:**
  1. Tune prompts, greetings and canned lines with scenario runs; review tone.
  2. Error paths: provider outage, relay error, silence, voicemail, hang-up mid-turn.
  3. README final, architecture diagram and short architecture document.
  4. Final real-call check of the judge path on the deployed service. `[call]`
- **DoD:** scenarios and the judge path pass on the deployed service; README explains how to try it in under a minute.

## Phase 8: Video and submission

- **Goal:** a submission that shows a live call in the first 15 seconds.
- **Tasks:**
  1. Video script (DESIGN §19) and shot list.
  2. Recording takes: phone call as Margaret, dashboard live view, callback. `[call]` `[owner]`
  3. Edit and upload to YouTube (under 3 minutes). `[owner]`
  4. Devpost text: what it does, who it is for, how Twilio is used; phone number for judges. `[owner]` submits.
- **DoD:** submitted before 2027-01-25 17:00 PT; service and number stay live through judging.
