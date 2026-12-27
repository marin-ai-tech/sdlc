---
title: Backlog and epics
summary: Planned work in openspec/backlog.md, starting an item, order and removal.
---
# Backlog and epics

`openspec/backlog.md` holds the planned work: epics with a goal, and items, each a future change. The order of the items
is their priority.

## Commands

```bash
sdlc backlog epic add "Checkout" --goal "Customers pay without calling support"
sdlc backlog add "Card payments" --epic E1 --outcome "Customers pay by card" --accept "a declined card shows why"
sdlc backlog list
sdlc backlog next               # the next ready item (its dependencies are done)
sdlc backlog start B3           # creates the change and links it to the item
sdlc backlog link B3 --change add-export  # links an existing active change
sdlc backlog edit B3 --outcome "…"
```

- The agent may add and refine items and start the next one.
- An epic can carry a source with `--source-type` and `--source-ref`, like `sdlc backlog add`; adding a
  second open epic with the same source is refused with `duplicate_epic` and names the first.
- **Order and removal are a person's decisions**: `sdlc backlog move B3 --top`, `sdlc backlog drop B3 --note "…"`. The
  agent proposes them and gives the command.
- Archiving the change closes its item; an item that depended on it becomes ready.
- Dropping the change with `sdlc drop <change> --note "why"` returns its linked item to open.
- An archived change id cannot be reused by `sdlc new` or `sdlc backlog start`.
- With no active change, `sdlc next` proposes the next ready item.

## Mandates

A person can hand a bounded part of ordering and removal to one named agent ahead of time:

```bash
sdlc mandate grant --agent coordinator --decision move --decision drop --epic E5 --count 10 --expires 7d
sdlc mandate list
sdlc mandate revoke M1 --note "epic replanned"
```

- Only a person grants and revokes (with `openspec/roles.yaml`, a product-owner); a revoke note is optional.
- The decisions are `move`, `drop` and `epic-status`. The count is 1 to 100; the expiry is required, 30 days at most.
- The grant prints a token once; sdlc keeps only its digest. Pass it as `SDLC_MANDATE_TOKEN` to the agent's
  mandate commands only: a launcher sets it for the one agent process; a shell agent puts it before the one command
  (it is then in the transcript); PowerShell sets `$env:SDLC_MANDATE_TOKEN` just before and removes it after.
  Never export it for a whole session. Processes the sdlc CLI starts never see it.
- The named agent (its `SDLC_AGENT`, or the name sdlc records for it, such as `claude-code`) runs
  `sdlc mandate move B7 --after B3` or `sdlc mandate drop B8 --note "…"`.
  Each use needs an open item of a covered epic and spends one of the count.
- A move must also end in a covered epic (named by `--epic`, or the epic of the item beside it); else it is refused.
- The log record of each use names the mandate, the person who granted it and the agent.
- A revoked, spent or expired mandate stops at once and stays in `sdlc mandate list` with its state.
- `sdlc backlog move` and `sdlc backlog drop` stay a person's commands, with or without a mandate.

## Epic status

`sdlc backlog epic status E5 --state at-risk --note "…"` (a person; `on-track`, `at-risk` or `blocked`) records how
an epic is going with its item counts (an agent: `sdlc mandate epic-status`). `backlog list --json` shows the
latest and the history.

## Remembering epic size

Set the owner's explicit choice with `sdlc backlog epic edit E1 --granularity package` (or `feature` / `small`).
The backlog workflow reuses a recorded or already explicit choice. Without one, it shows its proposed split for
confirmation before adding items. An absent property keeps legacy behavior.

## Importing

- `sdlc import bmad <path> --to-backlog` turns BMAD epics and tickets (or a PRD/SPEC) into epics and items.
- `--source-type`/`--source-ref` on `backlog add` and `new` link an item to a ticket or an incident.

## Exploring first

`sdlc explore <slug>` pressure-tests an idea in `openspec/explorations/`; a later change can cite the note.
