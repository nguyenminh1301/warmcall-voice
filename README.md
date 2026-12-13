<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/warmcall-horizontal-reversed-1200.png">
  <img alt="WarmCall" src="docs/brand/warmcall-horizontal-1200.png" width="360">
</picture>

# WarmCall Voice

<p align="center">
  <a href="#try-it">Try it</a> ·
  <a href="#features">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="#running-it-yourself">Running it yourself</a> ·
  <a href="docs/DESIGN.md">Design</a>
</p>

WarmCall Voice is a phone agent for care organizations. It calls people who live alone or are recovering at the times their coordinator sets, answers when they call back, remembers what they said last time, and hands the call to a person when something is wrong. It is built on Twilio ConversationRelay for the Twilio Voice AI Hackathon.

All people and data in the demo are fictional. WarmCall is not a medical device, is not HIPAA compliant, and the agent never gives medical advice. Do not tell it real health information.

## Contents

- [Try it](#try-it)
- [Features](#features)
- [How it works](#how-it-works)
- [Running it yourself](#running-it-yourself)
- [Deploying](#deploying)
- [Documentation](#documentation)
- [License](#license)

## Try it

You can be talking to Wren, the agent, in under a minute:

| Way in | Where |
|--------|-------|
| Phone | Call the demo number given in the hackathon submission (a US number; US and Canadian callers can also get a callback). |
| Browser | Open the service URL (the Try-it page at `/`) and press the call button. No account needed. |
| Coordinator dashboard | `/app` on the same URL. The whole care app needs the admin key from the submission; only the Try-it page is public. |

Things to say:

- "Call me back in two minutes." Wren asks for your first name and something to remember, then calls you back (US and Canadian numbers) and picks up from what you said.
- "I fell and can't get up." A fixed safety script plays, the call is handed to a coordinator and an urgent alert is raised.
- "Can I talk to a person?" Wren hands the call to the coordinator's browser. The coordinator hears who is calling and why before being connected. If nobody answers, Wren takes a message.

To see the coordinator side, open `/app/handoff` in a second window with the admin token before you ask for a person.

## Features

- Scheduled outbound check-in calls, with retries for no answer or busy and an alert when a person cannot be reached.
- Inbound calls recognized by caller ID. An identity check (birth year) comes before any health detail is repeated.
- Memory across calls: a profile, a rolling summary and open items that the next call follows up on.
- Voice tools: reschedule ("call me at 6 tomorrow"), take a note, flag a concern with the caller's own words, transfer to a human, end the call.
- Warm handoff to a coordinator in the browser, with the reason read aloud before the caller is bridged.
- Interruptions, with history that keeps only what the caller heard.
- An LLM router over Gemini, DeepSeek and OpenRouter that picks the fastest healthy provider, hedges slow ones and continues a reply on another provider if a stream dies.
- Post-call analysis: summary, mood, sleep, meals, pain, medication, concerns with quotes, an ok/attention/urgent status and the next check-in.
- Coordinator dashboard: live transcript with per-turn latency and the model that answered, call history, alerts, residents with editable memory, schedule, weekly report, model health and spend status.
- Guardrails: crisis phrase detection, US/Canada-only callbacks, daily caps and a spend guard that stops outbound calls before the Twilio budget runs out.

## How it works

One Node.js 22 TypeScript process (Fastify) serves everything. Twilio sends call webhooks to `/twiml/*`, and ConversationRelay connects to the `/relay` WebSocket, where each call gets a session that streams LLM text back for Twilio to speak. A scheduler places due outbound calls, and a post-call worker turns each transcript into memory and alerts. SQLite holds all state, and the React dashboard is served as static files by the same process.

```mermaid
flowchart LR
  P[Phone or browser] --> T[Twilio Voice and ConversationRelay]
  T -->|webhooks| H[HTTP routes]
  T <-->|wss /relay| S[Call session]
  S --> R[LLM router]
  R --> G[Gemini]
  R --> D[DeepSeek]
  R --> O[OpenRouter]
  H --> DB[(SQLite)]
  S --> DB
  SC[Scheduler] -->|Calls API| T
  W[Post-call worker] --> R
  W --> DB
  DB -->|events over SSE| UI[Dashboard and Try-it page]
```

Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Running it yourself

Requirements:

- Node.js 22 LTS (the version is pinned in `.nvmrc`) and npm.
- Python 3 for the repository checks.
- Twilio and LLM provider keys in `.env` for calls and conversations; `/health` and the tests run without them.

Install and configure:

```bash
npm ci
cp .env.example .env   # fill in values as features need them; never commit .env
```

Run the development server (reloads on change; `PORT` defaults to 3000):

```bash
npm run dev
curl http://localhost:3000/health   # {"status":"ok"}
```

Run the web app with hot reload on port 5173 (proxies `/api` to the server on 3000): `npm run dev:web`.

Check and build:

```bash
npm run typecheck
npm run lint
npm test
npm run build && npm start   # runs the compiled server from dist/
python3 scripts/check_repository.py
```

Talk to the agent in text, without a phone call. Text sessions use the free providers only (Gemini, then OpenRouter), never the paid one. `TWILIO_AUTH_TOKEN` and `PUBLIC_BASE_URL` must be in `.env` to sign the connection like Twilio does. `--person 1` talks as Margaret, one of the seeded residents:

```bash
npm run dev
npm run fake-relay -- --person 1 --purpose checkin   # type a line to speak, /interrupt to cut the agent off, /quit to hang up
```

Replay the scripted conversations in `scenarios/` against a free Gemini model (`--provider openrouter` for the other free provider; `--only <name>` runs one; `--delay-ms` keeps the free-tier rate limit): `npm run scenarios`.

The same checks run in CI on every pull request.

## Deploying

The service runs on Render from `render.yaml` (Node 22, Virginia, Starter plan, a 1 GB disk at `/var/data` holding the SQLite database, health check on `/health`). The server shuts down cleanly on SIGTERM and SIGINT: it stops the scheduler and the post-call worker, closes the relay sockets and the database.

1. Create a Blueprint service from the repository on Render and enter the values for every variable marked `sync: false`, using the names in `.env.example`. Set `TWILIO_BALANCE_AT_START_USD` to the Twilio balance when spend counting starts, and leave `TWILIO_BALANCE_OVERRIDE_USD` blank.
2. Set `PUBLIC_BASE_URL` to the Render URL, then point Twilio at it. Preview first, then apply:

```bash
npm run point-webhooks -- --base https://your-service.onrender.com --dry-run
npm run point-webhooks -- --base https://your-service.onrender.com
```

   This sets the phone number's voice URL and the TwiML App's voice URL to `<base>/twiml/inbound` and prints each change.
3. Add an uptime monitor on `/health`.

### Hosting cost policy

To save cost the Render service stays suspended by default and runs only during development or demo sessions. Resume it when a session starts and suspend it again when it ends; resuming takes about a minute, so wait for `/health` to return OK before testing calls. While it is suspended, calls to the Twilio number fail, which is expected. Suspending keeps the service, its environment variables and its disk.

Outbound calls stop by themselves when the Twilio spend reaches the budget minus `TWILIO_OUTBOUND_STOP_REMAINING_USD`, when the balance cannot be read, or when the start balance is unset. Inbound calls keep working. Before making the repository public, scan the full Git history for committed keys. The command prints the commit, file and kind of each hit, never the secret, and exits with 1 on a hit:

```bash
npm run check-secrets
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Design](docs/DESIGN.md)
- [Master plan](docs/MASTER_PLAN.md)
- [Brand](docs/brand/README.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE)
