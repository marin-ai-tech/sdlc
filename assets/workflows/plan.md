---
id: plan
title: "SDLC: Plan"
description: Produce the implementation plan (Stage 3, Build) from an approved spec - plan.md (files that change, order of work, risks, proof, rollback) and tasks.md - for engineer approval before any code is written. Use after the spec gate is approved or when the user asks for an implementation plan.
command-description: Stage 3 (Build) - plan-mode implementation plan (plan.md + tasks.md) for engineer approval
argument-hint: "[change-id]"
---
Produce the implementation plan - Stage 3 (Build). Nothing is implemented without an accepted plan: the plan is reviewed while changing course is still a matter of editing a document.

{{contract}}

**Input**: {{input}}

**Steps**

1. **Check the gate.** `sdlc status --change <id> --json`: the `spec` gate must be `approved`, `waived` or `n/a` (a `lite` change skips intent and spec). Otherwise stop and report.
2. **Stay read-only while planning.** {{plan-mode}} Read intent.md, proposal.md, specs/ and design.md from disk; explore the codebase (use the `sdlc-researcher` subagent for broad searches).
3. **Draft `plan.md`**: `sdlc instructions plan --change <id> --json`, then fill every section - files that change,
   order of work (mark independent steps `[parallel]`), risks, alternatives considered, proof (tests per spec scenario,
   the `sdlc verify` checks, visual evidence), rollback. Under "Files that change", write paths in backticks, one per
   list item. Write the artifact to `resolvedOutputPath` from that JSON response.
4. **Interrogate the plan with the engineer.** Ask: what could this change break? Which step is riskiest? Which options were rejected and why? Iterate until an engineer who never saw this conversation could implement the change from plan.md alone.
5. **Write `tasks.md`**: `sdlc instructions tasks --change <id> --json`. For a bug fix, name the reproducing
   test in the plan; the first build task writes and runs it after a person approves the plan. Write tasks to that
   response's `resolvedOutputPath`. Manual, browser and device checks and screenshots that only the verify stage can
   do belong under Proof, not in tasks.md; record them in plan.md.
6. **Stop at the gate.** Present the plan and give the engineer the approval command: `sdlc approve plan --change <id>` (`risk: high` also needs `--as tech-lead`). Implementation starts with {{cmd:build}} only after approval.

**Guardrails**
- In solo mode, use the developer role's planning responsibilities and the architect skill for a deliberate design
  review. Announce each switch; neither role grants gate authority. Offer a concrete artifact commit draft when
  the plan is ready, following the project's commit policy and without beginning implementation before approval.
- Do not edit project code in this workflow.
- A change in a sensitive zone, or to an enforcement rule, lives on its own branch until its review is approved.
- Plans name concrete files and concrete tests; "explore the codebase" or "figure out X" is not a task - do that discovery now.
- If the plan reveals the spec is wrong, stop and propose a spec revision (the spec gate will need re-approval) rather than planning around it.
