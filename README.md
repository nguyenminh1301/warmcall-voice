<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/warmcall-horizontal-reversed-1200.png">
  <img alt="WarmCall" src="docs/brand/warmcall-horizontal-1200.png" width="360">
</picture>

# WarmCall Voice

<p align="center">
  <a href="#try-it">Try it</a> ·
  <a href="#features">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#running-it-yourself">Running it yourself</a> ·
  <a href="docs/DESIGN.md">Design</a>
</p>

WarmCall Voice is a phone agent for care organizations. It calls people who live alone or are recovering at the times their coordinator sets, answers when they call back, remembers what they said last time, and hands the call to a person when something is wrong.

Status: in development for the Twilio Voice AI Hackathon. All people and data in the demo are fictional. It is not a medical device.

## Contents

- [Try it](#try-it)
- [Features](#features)
- [How it works](#how-it-works)
- [Running it yourself](#running-it-yourself)
- [Documentation](#documentation)
- [License](#license)

## Try it

Phone number and demo links will be published at go-live.

## Features

To be written as features land.

## How it works

See [docs/DESIGN.md](docs/DESIGN.md) until the architecture section is written.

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

Outbound calls stop by themselves when the Twilio spend reaches the budget minus `TWILIO_OUTBOUND_STOP_REMAINING_USD`, when the balance cannot be read, or when the start balance is unset. Inbound calls keep working. Before making the repository public, scan the full Git history for committed keys. The command prints the commit, file and kind of each hit, never the secret, and exits with 1 on a hit:

```bash
npm run check-secrets
```

## Documentation

- [Design](docs/DESIGN.md)
- [Master plan](docs/MASTER_PLAN.md)
- [Brand](docs/brand/README.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE)
