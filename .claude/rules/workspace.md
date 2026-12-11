---
trigger: always_on

description: Always active. Establishes .workspace/ as the agent working directory, with the first-action checklist and tracked-tooling boundary.
---

# Workspace Rule - WarmCall Voice

## What is `.workspace/`

`.workspace/` exists at the repository root and is mandatory for all agent work.
It is the agent's working directory for every task: plans, reports, progress files, worker prompts and logs, one-off scripts and scratch work all go here.
Working content is not tracked by Git. Only the README, ignore policy and baseline directory placeholders are tracked.

## First action - every session, every task

1. Read `.workspace/README.md`.
2. Read `.workspace/progress/project_progress.md`, then the current task's `*_progress.md` if one exists.
3. Check `.workspace/plans/` for pending work. Pending plans and other tasks' progress files are context, not permission to resume them.

## All working output goes to `.workspace/`

Do not write plans, reports, scripts or intermediate files to the project root or to any project-owned directory unless the file belongs to the project: source code, tests or official documentation.
A script a future session must be able to run goes in tracked root `scripts/`; `.workspace/scripts/` holds one-off scripts.

## Default subdirectories

| Folder | Contents |
|--------|---------|
| `plans/` | Upcoming work: one detailed plan per phase, `phase-NN-<name>_plan.md`, written when the phase starts |
| `progress/` | `project_progress.md`, `project-status.html` and per-task progress files |
| `reports/` | Completed outputs: research, latency measurements, PR text |
| `scripts/` | One-off scripts for the current task |
| `tmp/` | Scratch work; worker prompts and logs in `tmp/workers/` |

## Status page

`progress/project-status.html` is how the owner follows the project. Its `STATUS` data block is the single place to record phase and task state, blockers, decisions the owner must make, actions the owner must take, and spend.
Update it whenever any of those change, and at the end of every session. Keep entries short and in Vietnamese.

## Multi-session continuity

Write completed work, pending steps, verification results and the current branch in the task's progress file before handing work over.
On resume, verify interrupted operations against actual files and Git state before repeating them.

## Checklist

- [ ] `.workspace/README.md`, project progress and current task progress read before acting
- [ ] Plans, progress, reports and scratch files kept in their folders
- [ ] Status page updated when state changed
- [ ] File names and handover notes understandable without the current conversation

Load `skill-workspace` from the active agent directory for the folder guide and naming conventions.
