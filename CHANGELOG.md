# Changelog

All notable changes to this project are documented here.

## Unreleased

### Added

- Repository rules, agent workspace, Git policy checks, design document and master plan.
- Ember logo, colour palette, app and web icons, and brand usage guidelines in `docs/brand/`.
- Redrawn Ember mark whose ring ends curve around the bead, with the wordmark set in DM Sans to match the interface.
- Licensed demo portraits for the fictional residents, the coordinator and the public page hero, with credits in `docs/brand/PHOTOS.md`.
- Node.js 22 TypeScript server on Fastify with a `GET /health` route, zod-validated environment configuration, Vitest tests, ESLint and npm scripts for development, build, type checks, tests and lint.
- CI workflow that runs type checks, lint, tests, the build and the repository checks on every pull request and on pushes to `develop` and `main`.
- `POST /twiml/inbound` answers calls with ConversationRelay TwiML after checking the Twilio request signature; voice, transcription and language come from configuration.
- `/relay` WebSocket that streams LLM replies (Gemini, OpenRouter or DeepSeek through the AI SDK) to ConversationRelay token by token, stops and trims history on interruption, falls back to a spoken bridge line when a stream fails, and logs time to first token per turn.
- `npm run fake-relay`: a text client that stands in for ConversationRelay, for testing conversations without phone calls.
- `npm run ttft-probe`: measures time to first token, total time and tool-call behavior of LLM candidates on fixed check-in scenarios; paid providers run only with `--include-paid`.
- Browser call page at `/call` for voice listening tests: an admin-token-protected `POST /api/voice-token` issues short-lived Twilio Voice tokens, and the caller can pick a text-to-speech voice from a fixed allowlist.
- SQLite database (better-sqlite3) with migrations for people, memory, scheduled calls, calls, turns, tool events, notes, alerts and LLM usage, seeded on first boot with six fictional residents and their past calls; the demo resident takes `DEMO_RESIDENT_PHONE`, and verification answers are stored as scrypt hashes.
- LLM provider registry and health tracking for the router: per-minute and per-day request counters with a reserve of the Gemini daily quota kept for real calls, cooldowns that honor `Retry-After` and double on repeated failures with a single probe request afterwards, a rolling median time to first token, and a daily spend cap that also keeps the paid provider out of developer tests.
- LLM router streaming: ranks providers by stickiness within a call, rolling time to first token and priority; starts a second provider when the first gives no token within `LLM_HEDGE_MS` and keeps whichever answers first (a losing attempt can never run a tool); continues a reply on the next provider when a stream dies mid-sentence; and reports per-attempt latency, tokens and cost.
- Call agent building blocks: a system prompt built from the person's profile and memory that withholds all health details and earlier calls until an inbound caller passes the birth-year check; call tools `schedule_call` (local time with DST, quiet hours unless explicitly requested, up to 14 days ahead), `add_note`, `flag_concern`, `transfer_to_human`, `verify_identity` (checked server-side, locked after two failures, answer never logged) and `end_call`, each recorded as a tool event; crisis phrase detection with fixed 988 and 911 scripts; and canned lines for provider failures.
- Calls now run through the LLM router, the call tools and the database: the relay `setup` frame creates the call record and context (person from `personId` or caller ID), every turn, tool event and LLM request is stored, crisis phrases get the fixed script, an urgent alert and a handoff `end`, tool-requested handoffs and hang-ups end the session, and two failed replies in a row close the call politely with an alert. Text sessions from `npm run fake-relay` (new `--person`, `--purpose`, `--direction` flags) use free models only.
- `npm run scenarios`: runs nine scripted conversations (check-in memory, wake-up reschedule, identity check and lockout, fall and self-harm scripts, no medication advice, goodbye) against a free model through the real session, tools and an in-memory database, checking spoken text, tool calls, handoff and hang-up; exits non-zero on any failure.
- Call-flow groundwork: configuration for outbound dialing (off unless `OUTBOUND_CALLS_ENABLED=true`), scheduler tick and retries, call wrap-up and time limits, handoff ring time, guest browser call limits and the speech-to-text model; a schema migration for outbound dialing state and guest expiry; guest person records that expire after seven days; and the guest callback policy (US/Canada numbers only, Caribbean, premium and toll-free codes blocked, one callback per number and a global cap per UTC day).
- Guest calls and call length: an unknown caller becomes a guest who is onboarded as a demo, asked for a first name and something to remember (`save_guest_details`), and offered a check-in callback in about two minutes (`schedule_guest_callback`, US/Canada only, with the daily limits; a caller from another country is told up front); outbound guest callbacks follow up on those notes; a `no_one_available` mode takes a message after an unanswered handoff; the agent is told to wrap up at 5 minutes (guests 3) and the call ends at 7 (guests 4); and the session waits for the goodbye, crisis script or closing line to be spoken before it ends the call. When both the caller and the agent said goodbye, the call ends even if the model forgot `end_call`.

### Changed

- `LLM_SPIKE_PROVIDER` and the single-provider reply streamer are removed; replies come from the router.
- The default call voice is Google `en-US-Chirp3-HD-Leda`, chosen in browser listening tests over Amazon and ElevenLabs voices.
- The relay WebSocket logs each incoming frame (type, and the recognized text of prompts) and the socket close code, so a call that gets no replies shows whether speech reached the server.
- Local Graphify index output in `graphify-out/` is ignored by Git; it holds machine-specific paths and caches.
