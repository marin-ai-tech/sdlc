---
id: build
title: "SDLC: Build"
description: Implement an SDLC change from its approved plan (Stage 3, Build) with a continuous feedback loop - work through tasks.md, run the project's checks after each step, keep plan.md in sync. Use when the plan gate is approved and the user asks to implement, build, or apply the change.
command-description: Stage 3 (Build) - implement the approved plan with a test feedback loop
argument-hint: "[change-id]"
---
Implement the approved plan - Stage 3 (Build). Every step checks its own work before a person sees it.

A change in a sensitive zone, or to an enforcement rule, lives on its own branch until its review is approved.

{{contract}}

**Input**: {{input}}

**Steps**

1. **Check the gate.** `sdlc status --change <id> --json`: the `plan` gate must be `approved` (or `waived`). If it is `stale`, the plan changed after approval: stop and ask the engineer to re-approve. If it is pending, stop - do not implement an unapproved plan.
2. **Load context from disk**: intent.md, proposal.md, specs/, design.md, plan.md, tasks.md. Put the `tasks.md` items into {{tool:todo}} at the start and keep it in step as tasks are checked. `tasks.md` stays the source of truth. Run `sdlc verify --list` to learn the project's checks.
   For each artifact you write or update, use `sdlc instructions <artifact> --change <id> --json` and write to its `resolvedOutputPath`.
3. **Parallel streams.** If plan.md marks independent steps `[parallel]` and they touch different files, suggest running them in separate worktrees/sessions; tasks that share files stay sequential in this session.
4. **Bug-fix protocol** (`kind: bugfix`): the first task writes a test that reproduces the bug. Run it, confirm it
   fails for the expected reason and present the concrete baseline commit draft. Complete that checkpoint under
   the project's commit rules before running `sdlc tests lock --change <id>` - from then on the harness blocks
   edits to test files, so the fix has to change the code.
5. **Work the tasks in order.** For each pending task:
   - make the smallest change that satisfies it
   - run the most targeted check first (the test for this behavior), then the group's checks
   - fix the code until the checks pass - never skip, weaken or delete a test to get green
   - a test that fails once and passes alone is unstable: never skip it or make it optional. Propose it for
     `verify.unstable` in `openspec/sdlc.yaml` with the item that fixes it (`sdlc config propose`; a person
     applies it). Rerun only the failed checks with `sdlc verify --failed --change <id>`
   - mark `- [ ]` -> `- [x]` only when the task's behavior is fully implemented and its check passed
   - when the implementation must depart from plan.md, stop and propose the plan.md change: a changed plan.md makes the plan approval stale, and the hook blocks code until the engineer approves the plan again; after approval only tick tasks.md boxes
   - end each commit message with the trailers `SDLC-Change: <id>` and `SDLC-Task: <n.m>` (the task number from tasks.md), so `sdlc trace <id>` links the task to its commit
   - present the literal `git add -- <paths>` and `git commit -F <message-file>` draft for that checkpoint, following
     the contract's quoting and project commit policy; a reserved commit waits for the person to run or confirm it
6. **Pause** when a task is unclear, when the design turns out wrong (propose an artifact update), when the work grows beyond the spec, or on any error you cannot resolve. Do not absorb scope silently.
7. **Finish.** When every implementation task is checked, run the {{cmd:verify}} workflow.
   The verify gate records the checks and needs no task of its own.

**Output while working**: `Working on task N/M: <task>` ... `✓ done (<check> passed)`; on pause, the issue and options.
