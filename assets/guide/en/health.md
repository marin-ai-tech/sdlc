---
title: Project health and explaining a change
summary: sdlc health findings, thresholds, the health workflow, and sdlc explain.
---
# Project health and explaining a change

## sdlc health

`sdlc health` looks at the whole project and lists findings about the process and its practices:

```bash
sdlc health
sdlc health --json
```

- Each finding has an area (flow, quality, discipline, config, delivery), a level (`bad`, `warn`, `info`), the facts and a
  recommended improvement. There is no single score: a number hides what to do.
- Flow: gates that wait too long or are overdue, changes with no activity, deferred work that never closes.
- Quality: verification that rarely passes the first time, the most common rework reason, plan drift, open review
  findings, spec scenarios without a verification row, repeated gate rejections.
- Changes on other branches appear as hints as of the last fetch. Health counts only the checked-out branch.
- Discipline: frequent waivers, the lite track on behaviour changes, forced archives, gates approved again and again,
  repeated hook denials of one rule, long test locks.
- Configuration: no verification commands, enforcement off or warn, one person holding every role, signing off, stale
  context packs, `sdlc doctor` problems.
- Configuration also reports a test file that has been on `verify.unstable` for longer than `unstable_days`.
  The finding is a warning. It names the file, the backlog item and the days listed.
  Fix the test and ask a person to remove the file with a config proposal. Nothing removes it by itself.
- Delivery: releases slower than the project's own pace while changes wait, an unfinished change on the base
  branch blocking a release, review rounds that keep finding new problems, and process work crowding out ready
  features. Each names the person's choices. The `pace` object of `sdlc next --json` shows the delivery numbers.
- It always exits 0: it advises, it never blocks.

Thresholds live under `health` in `openspec/sdlc.yaml`; every key has a default:

```yaml
health:
  window_days: 90      # how far back the log and histories count
  wait_hours: 48       # a gate waiting longer is a finding
  stalled_days: 14
  deferred_days: 30
  first_pass_rate: 0.5
  rework_share: 0.5    # one rework reason this common is a finding
  waiver_share: 0.3
  reapprovals: 3
  rejections: 2        # repeated rejections of one gate on one change
  denials: 5           # denials of one hook rule in the window
  lock_days: 7
  unstable_days: 14    # a file listed in verify.unstable for longer is a finding
```

When a `bad` finding appears, the agent's session start says so in one line, `health.degraded` is logged and sent to
event receivers, and `health.recovered` follows when it is gone. The dashboard (`sdlc report --format html`) has a
health section.

Day thresholds compare fractional ages, and facts show one decimal when needed. `quality.rejections` counts
rejections of each gate on each change within the window. Bring the reviewer in earlier, record lessons in the
conventions, and sharpen acceptance criteria when a gate repeatedly fails.

## The health workflow

`/sdlc:health` explains the findings in plain words and, for the improvements you choose, drafts backlog items with
`--source-type health --source-ref <finding id>`. Ordering the backlog stays a person's decision (`sdlc backlog move`),
and configuration changes are proposed for you to make.

## sdlc explain

```bash
sdlc explain --change add-export
```

One answer to "why is this change here": the stage, the open gate and its reason, what it waits for (an artifact, a
person, a check, review findings, a rework, a takeover), the steps that unblock it with their commands, and the latest
decisions. It writes nothing; anyone may run it.

With no active change, `sdlc explain` points to the ready backlog item when one exists.
