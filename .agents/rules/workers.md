---
trigger: model_decision

description: Load before writing, dispatching or reviewing a worker task. Defines the orchestrator and worker roles, the Kiro CLI invocation and the review gate.
---

# Workers - WarmCall Voice

## Roles

- **Orchestrator**: the agent session the owner talks to. It writes the phase plan, splits it into worker tasks, writes each worker prompt, reviews every result, runs verification, commits, opens PRs, asks the owner for spending approval and keeps the status page current. Only the orchestrator commits or pushes.
- **Kiro worker** (default): a headless Kiro CLI run that implements one task from the phase plan. Most implementation tasks go here.
- **Second worker**: a subagent of the orchestrator's own tool, used for tasks that need design judgment across many files, or for a task a Kiro worker failed twice.

## Kiro CLI invocation

Run from the repository root, in the background, with the prompt in a file:

```bash
kiro-cli chat --no-interactive --trust-all-tools \
  "$(cat .workspace/tmp/workers/<task-name>_prompt.md)" \
  > .workspace/tmp/workers/<task-name>.log 2>&1
```

- Do not pass `--model`: the default automatic model selection is used.
- Run several workers at once only when their tasks touch disjoint files.
- A run that has produced nothing after 20 minutes is stopped by its process id and reported.

## Worker prompt contents

Every prompt file contains, in this order:

1. "Read AGENTS.md and the rules it lists before doing anything."
2. The task: goal, files to create or modify, exact interfaces (names, signatures, types) and the tests that prove it, copied from the phase plan.
3. Constraints: stay inside the listed files; no new dependencies unless the task names them; no live LLM, Twilio or network calls in tests; never read or print `.env`.
4. Forbidden: `git commit`, `git push`, branch changes, placing phone calls, calling DeepSeek, deploying.
5. Done means: the task's tests and `npm run typecheck` pass. End with a short report: files changed, commands run with their results, anything left open.

## Review gate (orchestrator)

A worker's report is a claim, not evidence.

1. Read the diff (`git diff`, `git status`) and check it stays inside the task's files and matches the plan's interfaces.
2. Run the verification for the changed area yourself.
3. Fix small defects directly; send larger ones back to a worker with a focused prompt; after two failed rounds, take the task over.
4. Commit only at the end of a logical unit (see `git_workflow.md`), never per worker run.
5. Update the task's progress file and the status page.
