# Agent Instructions

This file is the entry point for all agent sessions.

All project rules and coding conventions are maintained in `.claude/`.
Current application status is documented in README.md.
The binding design is `docs/DESIGN.md`; delivery order is `docs/MASTER_PLAN.md`.

Read `.claude/rules/workspace.md`, `.claude/rules/base.md` and `.claude/rules/naming.md` before performing any task.
Read `.claude/rules/workers.md` before writing, dispatching or reviewing a worker task.
Read `.claude/rules/git_workflow.md` before creating branches, writing commits or opening pull requests.

## Hosting cost policy

- `warmcall-voice` on Render (Starter plan plus a 1 GB disk) stays suspended by default to save cost.
- Resume it only when the owner starts a development or demo session, and suspend it again when the session ends.
- Never resume it without asking the owner first.
- While it is suspended, calls to the Twilio number fail; that is expected.
- Resuming takes about a minute: wait for `/health` to return OK before testing calls.
