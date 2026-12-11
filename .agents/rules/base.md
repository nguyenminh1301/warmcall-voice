---
trigger: always_on

description: Always active. Sets communication, scope, spending approval and verification standards for WarmCall Voice.
---

# Base Rule - WarmCall Voice

## 1. Communication and scope

- Chat with the owner in Vietnamese.
- Write code identifiers, comments, documentation and GitHub content in English.
- WarmCall Voice is a hackathon entry: a voice agent on Twilio ConversationRelay that makes scheduled check-in calls, answers inbound calls, remembers past calls and uses tools mid-call. `docs/DESIGN.md` is the binding source of truth and `docs/MASTER_PLAN.md` orders the phases.
- This is a hackathon project, not a production system. Prefer the simplest thing that works and demos well; say so when a request goes beyond what judging needs.
- Before working on a phase, read DESIGN.md, that phase in MASTER_PLAN.md and its detailed plan in `.workspace/plans/`. Stop and ask before going against a design decision.
- Implement only the requested scope; do not add speculative application code, dependencies or abstractions.

## 2. Spending approval (mandatory)

The owner pays for real calls and for one LLM provider. These actions need the owner's explicit yes in chat before each one:

| Action | Why it needs approval |
|--------|-----------------------|
| Any real phone call through Twilio, inbound or outbound, including test calls placed by code | Twilio spend has a hard ceiling of $20 for the whole project |
| Any request to DeepSeek (paid) from scripts, tests or a running server | Small paid balance |
| Deploying or resuming the Render service | Uses hosting credit |

When asking, say what the call or request tests, why a cheaper path (text fake of ConversationRelay, browser call, free model) is not enough, and what it will measure. Plan each real call to collect as much as possible (latency, interruption, tools, memory) so it does not need repeating. Record spend in the status page budget block afterwards.

Free models (Google AI Studio free tier, OpenRouter `:free` models) need no approval, within their rate limits.
Unit tests never reach a live provider or Twilio: they mock the LLM, Twilio REST and the relay socket.

## 3. Working standards

- Read `workspace.md` and the current task's progress before acting.
- Apply `naming.md` to every tracked name and explanation.
- Inspect applicable rules, current files and Git state; preserve unrelated user changes.
- Use the main checkout, never Git worktrees.
- Follow `workers.md` for delegating implementation.
- Never read, print or copy values from `.env`; reference variable names only.

## 4. Verification

Run checks that cover the changed area; mark unrelated checks as N/A with a reason.
Use Node.js 22 LTS and npm.

| Changed area | Required verification |
|--------------|-----------------------|
| Documentation, rules and repository configuration | `python3 scripts/check_repository.py` and `python3 scripts/check_git.py --range origin/develop..HEAD` |
| Server or shared TypeScript source, tests or dependencies | `npm ci`, `npm run typecheck`, `npm test` and `npm run lint` |
| Web dashboard source | the row above plus `npm run build` |
| Conversation behavior (prompts, tools, router, memory) | the fake relay scenarios (`npm run scenarios`, from Phase 2) on free models |
| GitHub Actions workflows | `actionlint` when available, otherwise report it as unavailable and inspect the CI result |

- Report actual command results and unavailable checks.
- Update CHANGELOG.md for each logical change.
- Keep secrets server-side and out of Git; `.env` is ignored and `.env.example` lists names only.

## 5. Instruction mirrors

`.agents/` and `.claude/` carry identical rule and skill content for their respective entry points.
Update both copies in the same change.

## 6. No AI tool attribution

- Never credit or mention AI assistants, AI coding tools or their vendors as authors, helpers, reviewers or sources of anything tracked or published from this repository: code, comments, tests, documentation, commit messages, branch names, PR titles and descriptions, issues, review replies, release notes, the README, the Devpost text and the video.
- This forbids "Generated with" lines, co-author trailers, tool or model names given as authors or helpers, and statements that work was written, reviewed or suggested by an AI tool.
- Remove such text immediately wherever it is found; when a template or tool default adds it, delete it before publishing.
- The product's runtime components (LLM providers, models, the router) are architecture, not attribution, and stay documented.
- The `AGENTS.md`/`.agents/` and `CLAUDE.md`/`.claude/` entry points are paths that tools load by name; keep these names, but keep their content tool-neutral.
- If the hackathon submission form asks how AI tools were used, the owner answers it; agents do not draft that answer into the repository.

## 7. Pull requests

- Open a PR targeting `develop` for every branch once local verification passes, and merge it with a merge commit once every CI check on its latest head passed.
- A failing check is investigated first; never merge over a red check.
- Promotion from `develop` to `main` (which Render deploys) needs the owner's authorization.
- Do not change repository visibility, push to `main` or contact other people without authorization.
