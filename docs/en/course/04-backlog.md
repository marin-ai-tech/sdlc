# Module 4. Backlog and planning

This module shows how planned work becomes a change. It is for **Megan**, the product owner, who plans the
`tasklet` backlog with Claude Code and decides the order. Oliver and Ethan watch the first two lessons to see where
their changes come from.

The outputs come from a trial run of `tasklet`.

## On this page

- [Lesson 4.1: create and assess backlog items](#s4-1)
- [Lesson 4.2: plan with Claude Code](#s4-2)
- [Lesson 4.3: import GitHub issues](#s4-3)
- [Lesson 4.4: order and start work](#s4-4)
- [Lesson 4.5: explore and defer work](#s4-5)
- [Lesson 4.6: import BMAD plans](#s4-6)
- [Terms](#terms)
- [See also](#see-also)

This diagram shows how a backlog item becomes an active change and returns to open if that change is dropped:

```mermaid
flowchart LR
    A[Open item] -->|start or link| B[Active change]
    B -->|archive| C[Done item]
    B -->|drop| A
```

---

<a id="s4-1"></a>
## Lesson 4.1 — The backlog: epics, items and when an item is ready            (video: ~6 min)

To attach an active change to a ready open item, run `sdlc backlog link B1 --change add-export`.
Archiving completes the item. Dropping a mistaken change with `sdlc drop add-export --note "Created by mistake"`
returns the item to open. An archived change id cannot be reused.

**Role:** Megan   **Project:** tasklet   **You need:** sdlc initialized (Module 1); a terminal in `tasklet`

**Goal.** Create an epic and its items with the CLI, read `openspec/backlog.md`, and tell a ready item from one that
is not ready.

### Steps

1. Explain the model. The backlog lives in one file, `openspec/backlog.md`.
   - An **epic** (`E<n>`) groups items under a goal.
   - An **item** (`B<n>`) is one future change.
   - **The order in the file is the priority.**
   - The status is in the item heading: `open`, `in-progress`, `done`, `dropped`.
   - Ids are never reused.

2. Megan adds an epic:

   ```bash
   sdlc backlog epic add "Task planning" --goal "People plan their week in tasklet without a spreadsheet"
   ```

   ```text
   E1 Task planning
   ```

3. She adds the first item with everything a change needs:

   ```bash
   sdlc backlog add "Add due dates to tasks" --epic E1 --kind feature --risk medium \
     --outcome "A task can carry a due date, and overdue tasks are easy to find" \
     --accept "a task created with a due date returns it in GET /tasks/:id" \
     --accept "GET /tasks?overdue=true lists only open tasks whose due date has passed" \
     --accept "an invalid date is refused with 400"
   ```

   ```text
   B1 Add due dates to tasks
   ```

   `--accept` can be repeated: one criterion each time. `--depends B<n>` names an item that must be done first.

4. She adds three more items quickly, with only a title, and one that depends on the due-dates item:

   ```bash
   sdlc backlog add "Reminders for overdue tasks" --epic E1 --kind feature --depends B1 \
     --outcome "Owners get one reminder per overdue task"
   sdlc backlog add "Export tasks as CSV" --epic E1 --kind feature
   sdlc backlog add "Dark mode for the web client" --epic E1 --kind feature
   ```

5. She lists the backlog:

   ```bash
   sdlc backlog list
   ```

   ```text
   E1 Task planning  ░░░░░░░░░░  0/4
   ID  Status  Ready  Title                         Change
   B1  open    ✓      Add due dates to tasks        -
   B2  open    -      Reminders for overdue tasks   -
   B3  open    -      Export tasks as CSV           -
   B4  open    -      Dark mode for the web client  -
   ```

6. Explain readiness. sdlc computes it every time; nobody sets it. An open item is **ready** when it has:
   - an outcome,
   - at least one acceptance criterion,
   - and every `Depends on` item is `done`.

   `sdlc backlog list --json` says what is missing for each item:

   ```json
   { "id": "B2", "ready": false, "missing": ["no acceptance criteria"], "blockedBy": [] }
   ```

7. Open `openspec/backlog.md` in the editor. This is what sdlc wrote:

   ```markdown
   ## E1 Task planning
   Goal: People plan their week in tasklet without a spreadsheet

   ### B1 [open] Add due dates to tasks
   - **Kind**: feature
   - **Risk**: medium
   - **Outcome**: A task can carry a due date, and overdue tasks are easy to find
   - **Acceptance**:
     - a task created with a due date returns it in GET /tasks/:id
     - GET /tasks?overdue=true lists only open tasks whose due date has passed
     - an invalid date is refused with 400
   ```

   People may edit this file by hand: notes under items, extra fields and sections stay when a command rewrites the
   file. Agents may not edit it directly (lesson 4.2).

### Check yourself

- `sdlc backlog list --ready` shows only the due-dates item.
- `sdlc backlog next` prints `B1 Add due dates to tasks`.
- You can say why the reminders item is not ready (no acceptance criterion, and the due-dates item is not done).

### Pitfalls

- `--accept` and `--depends` on `sdlc backlog edit` **replace** the list. Use `--add-accept` to append one criterion.
- `sdlc backlog edit` changes the text of an item, never its place or status. The place is changed with `move`
  (lesson 4.4).
- Kind and risk set here travel into the change when it starts. `--risk high` later adds the tech lead's approval to
  the spec and plan gates.

### On screen (for the video)

- The terminal and `openspec/backlog.md` side by side; each command adds a block to the file.
- Highlight the `Ready` column, then the `missing` field of the JSON.

---

<a id="s4-2"></a>
## Lesson 4.2 — Planning with Claude Code: `/sdlc:backlog`            (video: ~7 min)

**Role:** Megan, with Claude Code   **Project:** tasklet   **You need:** lesson 4.1

**Goal.** Let the agent break an epic into ready items and refine an item, while every write goes through the
`sdlc backlog` commands and every decision stays with Megan.

### Steps

1. Megan opens Claude Code in `tasklet` and asks for the backlog with no input:

   > /sdlc:backlog

   The agent runs `sdlc backlog list` and `sdlc backlog next`. It names the due-dates item as next.
   The reminders item has no acceptance criterion and waits for the due-dates item.
   The export and dark-mode items have no outcome or criterion.

2. She asks the agent to decompose an idea:

   > /sdlc:backlog Shared task lists: a list owner shares a list with teammates

   The agent reads the code and the specs first (`sdlc openspec list --specs`). It proposes items small enough for one
   change each, every one with a title, an outcome, at least one criterion and its dependencies. It sizes them to the
   epic's granularity (`package`, `feature` or `small`) from `sdlc backlog list --json`. An explicit choice is kept
   with `--granularity` on `sdlc backlog epic add` or `epic edit`, so the agent does not ask the sizing question
   again. It asks Megan to confirm with a choice: all, a subset, or revise. Only after her answer does it run, for
   example:

   ```bash
   sdlc backlog epic add "Shared task lists" --goal "Teams plan together in one list instead of copying tasks" \
     --granularity feature
   sdlc backlog add "Share a list with a teammate" --epic E2 --outcome "..." --accept "..."
   ```

3. She asks the agent to bring an item to ready:

   ```text
   > /sdlc:backlog B3
   ```

   The agent asks what is missing, then writes her answers with `sdlc backlog edit`:

   ```bash
   sdlc backlog edit B3 --outcome "Team leads open their tasks in a spreadsheet" \
     --accept "GET /tasks.csv returns one row per task with a header row"
   ```

   ```text
   B3 Export tasks as CSV
   ```

   It then offers to start the item (`sdlc backlog start B3`). Megan says "not yet".

4. Show the guard. Megan asks the agent to "just fix the typo in backlog.md". The agent tries to edit the file and the
   hook denies it (real reason, wrapped):

   ```text
   [sdlc:state-integrity] openspec/backlog.md is changed through the CLI: refine items with `sdlc backlog add` or
   `sdlc backlog edit`; the order and removal of items are a person's decision (`sdlc backlog move`,
   `sdlc backlog drop`). Why, and what to do: `sdlc guide denials#state-integrity`.
   ```

   The agent fixes the title with `sdlc backlog edit B3 --title "…"` instead.

5. Megan asks the agent to put the export item before the reminders item. The agent does not run the command.
   It gives her the command for her
   own terminal (lesson 4.4).

### Check yourself

- `sdlc backlog list` shows the export item as ready.
- `git diff openspec/backlog.md` shows only changes the commands made.
- The agent never ran `sdlc backlog move` or `sdlc backlog drop`.

### Pitfalls

- "Yes, add them" in the chat is a confirmation of the agent's proposal, not a priority decision. The order is still
  set by `sdlc backlog move`, in Megan's terminal.
- An item the agent adds goes to the end of its epic. A new item is not the most important one just because it is
  new.
- Denials in this lesson: `sdlc guide denials#state-integrity` and `denials#separation-of-duties`.

### On screen (for the video)

- `/sdlc:backlog` with no input: highlight the agent's list of "what blocks the others".
- The confirmation question with three choices.
- The denied direct edit, then the same fix done with `sdlc backlog edit`.

---

<a id="s4-3"></a>
## Lesson 4.3 — GitHub issues into the backlog            (video: ~7 min)

**Role:** Megan, with Claude Code   **Project:** tasklet
**You need:** lesson 4.2; the `github` MCP server in `mcp.servers` (Module 2)

**Goal.** Bring the open GitHub issues of `northwind/tasklet` into the backlog, each one linked to its issue, and
close that link when the change is archived.

### Steps

1. Say it plainly first. sdlc can import open GitHub issues into the backlog through the team's GitHub
   MCP server. Steven names the server and the repository once; Megan (or anyone) runs the import. The agent still
   helps with the outcome and acceptance of each item. A person orders the backlog.

2. Steven adds the `issues` setting next to the `github` server in `openspec/sdlc.yaml`:

   ```yaml
   mcp:
     servers:
       github:
         type: http
         url: https://api.githubcopilot.com/mcp/
         headers: { Authorization: "Bearer ${GITHUB_TOKEN}" }
         stages: [plan, build, test, deploy]
   issues:
     server: github
     repo: northwind/tasklet
   ```

   `github` is the name of the team's GitHub MCP server in `mcp.servers`. sdlc holds no token; the server uses
   `${GITHUB_TOKEN}` as in Module 2. Without `issues`, the import is refused (`issues_not_configured`).

3. Megan imports the open issues:

   ```bash
   sdlc backlog import --issues
   ```

   ```text
   Imported 2 issues.
   ```

   One backlog item per open issue that is not linked yet. Pull requests are skipped. The item carries the field
   `Issue: GH-<n>` (for example `Issue: GH-12`). A second import adds nothing. Use `--json` in a script.

4. The agent still adds value on the wording. Megan opens `/sdlc:backlog B1` and asks the agent to draft an outcome
   and acceptance criteria from the issue text. The agent proposes text; Megan confirms; then the agent runs
   `sdlc backlog edit` (it cannot edit `backlog.md` by hand). Megan sets the order herself:

   ```bash
   sdlc backlog move B1 --top
   ```

5. Show the stage rule. The `github` server is allowed at the stages `plan, build, test, deploy`. While an active
   change is at the design stage, an agent's call to it is denied in `block` mode (real reason):

   ```text
   [sdlc:mcp-stage] The MCP server github is for the stages plan, build, test, deploy; the active changes are at
   design. Call it once a change reaches one of them, or ask a person to add the stage to mcp.servers.github.stages.
   Why, and what to do: `sdlc guide denials#mcp-stage`.
   ```

   The import itself is a CLI command, so the stage rule does not block it. Plan agent calls to the issue tools when
   no change is in design, or ask Steven to add `design` to the server's stages.

6. Close the loop on archive. When the change started from that item is archived, sdlc marks the backlog item
   `done`, comments on the linked GitHub issue and closes it (through the event outbox). A failing
   server does not fail the archive; `sdlc events flush` delivers the comment and the close later. An item without
   `Issue: GH-<n>` calls nothing.

### Check yourself

- Each imported item shows `Issue: GH-<n>` in `openspec/backlog.md`.
- A second `sdlc backlog import --issues` adds no new item.
- After archive of a linked change, the GitHub issue is closed (or waits in the outbox until `events flush`).

### Pitfalls

- There is no two-way sync. An issue edited in GitHub after the import does not change the backlog item.
- `sdlc backlog add` still has no `--source-url`. The import uses the `Issue: GH-<n>` field instead of a free-form
  source ref.
- Write access to issues through MCP is a real write. Keep the token's permissions narrow, and keep servers that can
  write files out of the registry (`sdlc mcp check` warns about them).
- Never paste a token into `sdlc.yaml`: use `${GITHUB_TOKEN}` (`mcp_secret_literal` otherwise).

### On screen (for the video)

- The `issues:` block next to `mcp.servers.github`.
- `sdlc backlog import --issues` then `backlog.md` with `Issue: GH-12`; a second import that adds nothing.
- Archive of the change; the GitHub issue closed (or the outbox entry until flush).

---

<a id="s4-4"></a>
## Lesson 4.4 — Order, drop and start: the product owner's commands            (video: ~6 min)

**Role:** Megan (person commands), Oliver's agent (start)   **Project:** tasklet   **You need:** lessons 4.1 and 4.2

**Goal.** Megan sets the order and removes work in her own terminal. The agent starts the next ready item as a change.

> [!IMPORTANT]
> Megan chooses the order in her terminal. The agent may start a ready item after she decides.

### Steps

1. In the chat, Megan asks the agent to move the export item before the reminders item.
   The agent may not decide the order. If it tries, the hook
   denies the call; the CLI refuses as well:

   ```text
   error: Backlog priority is a product decision. Ask a person to run this command.
   fix: Run it yourself in your own terminal, not in the agent chat (a `!` command there runs in the agent's shell):
   sdlc backlog move B3 --before B2
   ```

2. Megan runs it herself, in her own terminal:

   ```bash
   sdlc backlog move B3 --before B2
   ```

   ```text
   B3 Export tasks as CSV
   ```

   Other forms: `--top`, `--after B<n>`, `--epic E<n>` (move into another epic).

3. She drops an item that is no longer needed. `--note` gives the reason:

   ```bash
   sdlc backlog drop B4 --note "tasklet has no web client yet"
   ```

   ```text
   B4 Dark mode for the web client
   ```

   The item stays in the file as `[dropped]` with the date and the reason. Its id is never reused.

4. She checks the result:

   ```bash
   sdlc backlog list
   ```

   ```text
   E1 Task planning  ░░░░░░░░░░  0/3
   ID  Status   Ready  Title                         Change
   B1  open     ✓      Add due dates to tasks        -
   B3  open     ✓      Export tasks as CSV           -
   B2  open     -      Reminders for overdue tasks   -
   B4  dropped  -      Dark mode for the web client  -
   ```

5. Show what comes next. With no active change, `sdlc next` proposes the next ready item:

   ```bash
   sdlc next
   ```

   ```text
   B1: Start backlog item B1: Add due dates to tasks.
   $ sdlc backlog start B1
   ```

6. Oliver asks his agent to start it. Starting is not a decision, so the agent may run it:

   ```bash
   sdlc backlog start B1 --change add-due-dates
   ```

   ```text
   Started B1 as add-due-dates.
   Next: agent — Write intent (intent.md) for the intent gate.
   ```

   This creates the change folder with a draft `intent.md` built from the item (outcome and acceptance criteria) and
   sets the due-dates item to `in-progress`. The agent continues with `/sdlc:intent add-due-dates`.
   That completes the intent (Module 5).

7. Show the end of the loop. When the change is archived, the due-dates item becomes `done` and the epic bar moves:

   ```text
   E1 Task planning  ███░░░░░░░  1/3
   ID  Status   Ready  Title                         Change
   B1  done     -      Add due dates to tasks        add-due-dates
   ```

   An item that depended on the due-dates item can now become ready.

### Check yourself

- The export item is above the reminders item in `openspec/backlog.md`.
  The dark-mode item shows `[dropped]` with Megan's note.
- After `backlog start`, `openspec/changes/add-due-dates/intent.md` exists and the due-dates item is `in-progress`.
- `git log` shows the move and the drop committed by Megan, not by the agent.

### Pitfalls

- After `backlog start`, the draft intent goes to the agent. Megan approves it after `/sdlc:intent` completes it.
- With `roles.yaml`, `sdlc backlog move` and `drop` need the `product-owner` role. Without the file any
  person may run them, as before; an agent never may. At Northwind only Megan holds `product-owner`; anyone else is
  refused with `missing_role`, and the message names who may.
- To hand part of the ordering to an agent, Megan grants a mandate in her own terminal:
  `sdlc mandate grant --agent <name> --decision move --epic E1 --count 5 --expires 7d`. The agent, holding the token
  the grant printed once, then runs `sdlc mandate move` on open items of `E1`, at most five times, for a week. Each
  use is logged with Megan as the granter. `sdlc mandate revoke M1` ends it; see `sdlc guide backlog`.
- `sdlc backlog done B<n> --note "…"` marks an item done without a change. Use it for work that was finished another
  way, and say how in the note.
- Denial in this lesson: `sdlc guide denials#separation-of-duties`.

### On screen (for the video)

- Split screen: the agent's refusal on the left, Megan's terminal on the right.
- `backlog.md` before and after the move: highlight the block that moves.
- The new change folder after `backlog start`.

---

<a id="s4-5"></a>
## Lesson 4.5 — Explore an idea before intent, and defer work for later            (video: ~6 min)

**Role:** Megan, with Claude Code   **Project:** tasklet   **You need:** lesson 4.1

**Goal.** Pressure-test an unclear idea before anyone writes an intent, and record work the team chose to postpone so
that it is not lost.

### Steps

1. Explain when to explore. Exploration is optional and decides nothing. Use it when an idea is not clear enough to
   write acceptance criteria. Skip it when the idea is clear: add the item instead.

2. Megan is not sure what "reminders" should mean (the reminders item). She asks the agent:

   > /sdlc:explore Reminders for overdue tasks: email, chat, or both? How often?

   The agent creates a note and fills it section by section:

   ```bash
   sdlc explore due-date-reminders
   ```

   ```text
   Created exploration openspec/explorations/due-date-reminders.md
   ```

   The note has fixed sections: Problem, What exists, Research, Alternatives, Pressure test, Open questions,
   Recommendation. The agent delegates research to the `sdlc-researcher` subagent, compares two or three options
   (including "do nothing"), and tests each through four lenses: user, technical, cost and risk. It does not edit
   code.

3. The agent recommends **proceed**, **reshape** or **stop**, and asks Megan to choose. She chooses "reshape: email
   only, one reminder per task". The agent brings the reminders item to ready:

   ```bash
   sdlc backlog edit B2 --outcome "Owners get one reminder per overdue task, by email" \
     --accept "one email per overdue open task, sent once" --accept "no email for a task that is done"
   ```

   For a new idea that should proceed, the agent adds an item linked to the note instead:

   ```bash
   sdlc backlog add "<title>" --outcome "<outcome>" --accept "<measure>" \
     --source-type exploration --source-ref openspec/explorations/<slug>.md
   ```

4. List the notes:

   ```bash
   sdlc explore list
   ```

   ```text
   due-date-reminders  openspec/explorations/due-date-reminders.md
   ```

5. Now the second half: **deferred work**. While planning the due-dates item, Megan decides that time zones are
   out of scope for the
   first version. She does not want the decision to be lost. She (or the agent) records it:

   ```bash
   sdlc defer add "Time zones for due dates" --why "First version stores dates in UTC only" \
     --revisit "When a customer outside UTC asks"
   ```

   ```text
   D1 Time zones for due dates
   ```

   The registry is `openspec/deferred-work.md`. During a review, the agent links a postponed finding to its change
   with `--change <id> --finding F<n>` (lesson 5.8).

6. List and close deferred work:

   ```bash
   sdlc defer list --open
   sdlc defer close D1 --status dropped --note "Covered by D2"
   ```

   ```text
   D1 dropped Time zones for due dates
   ```

   `--status` is `done` or `dropped`. Reports and the dashboard show the registry; `sdlc health` warns about deferred
   items that stay open too long.

### Check yourself

- `openspec/explorations/due-date-reminders.md` has a Recommendation section and Megan's choice.
- `sdlc backlog list` shows the reminders item as ready once the due-dates item is done.
- `sdlc defer list` shows D1 with its reason.

### Pitfalls

- An exploration is not a gate and not an approval. Proceeding still needs an intent and Megan's approval.
- If the agent stops to wait for an answer, it marks unfinished sections `_pending: …_` in the note. Run
  `/sdlc:explore` again with the same idea and it continues from the first pending section.
- A deferred item is not a backlog item. When the team decides to do it, add a backlog item for it and close the
  deferred item with a note.

### On screen (for the video)

- The exploration note filling up, section by section; highlight the four pressure-test lenses.
- The choice question: proceed, reshape, stop.
- `openspec/deferred-work.md` with D1.

---

<a id="s4-6"></a>
## Lesson 4.6 — Import planning documents from BMAD            (video: ~5 min)

**Role:** Megan, with Ethan   **Project:** tasklet   **You need:** lesson 4.1; BMAD output in the repository

**Goal.** Turn BMAD planning artifacts into backlog epics and items, or into the artifacts of one change, without
approving anything.

### Steps

1. Explain the two modes. Give exactly one of them:

   - `--to-backlog` turns BMAD epics and tickets into backlog epics and items.
     It can also use a PRD or SPEC without tickets.
   - `--change <id>` turns a PRD, SPEC and architecture spine into change artifacts:
     `intent.md`, `proposal.md`, `specs/` and `design.md`.
     Deferred bullets go to `openspec/deferred-work.md`.

2. The team planned "Shared task lists" in BMAD. The output is in `_bmad-output/epic-sharing/` inside the repository:
   `epic-sharing.md` and `tickets.toml`. Megan previews the import first:

   ```bash
   sdlc import bmad _bmad-output/epic-sharing --to-backlog --dry-run --json
   ```

   Use `--json` to request this JSON preview:

   ```json
   {
     "epics": [ { "key": "1", "title": "Shared task lists",
                  "goal": "Teams plan together in one list instead of copying tasks." } ],
     "items": [
       { "key": "1.1", "title": "Share a list with a teammate", "kind": "feature", "risk": "medium", ... },
       { "key": "1.2", "title": "Can we reuse the existing auth tokens for invites", "kind": "chore", ... },
       { "key": "1.3", "title": "Shared list shows the owner's private tasks", "kind": "bugfix",
         "dependsOnKeys": ["1.1"], ... }
     ],
     "unmapped": [],
     "warnings": []
   }
   ```

3. Explain the mapping:

   | BMAD | Backlog |
   |---|---|
   | epic | epic; the epic's Outcome becomes the goal |
   | `story` / `bug` / `spike` | item of kind `feature` / `bugfix` / `chore` |
   | `description` | outcome |
   | the story's criteria, else `verify` | acceptance |
   | `after` | `Depends on` |
   | the ticket | source (`bmad <path>#<key>`) |

4. She runs the import:

   ```bash
   sdlc import bmad _bmad-output/epic-sharing --to-backlog
   ```

   ```text
   Imported 1 epics and 3 backlog items.
   ```

   ```bash
   sdlc backlog list --epic E2
   ```

   ```text
   E2 Shared task lists  ░░░░░░░░░░  0/3
   ID  Status  Ready  Title                                              Change
   B5  open    ✓      Share a list with a teammate                       -
   B6  open    ✓      Can we reuse the existing auth tokens for invites  -
   B7  open    -      Shared list shows the owner's private tasks        -
   ```

   The private-tasks item is not ready because it depends on the sharing item.

5. For one change built from a PRD, Ethan uses the other mode, then validates:

   ```bash
   sdlc import bmad _bmad-output/prd-sharing.md --change share-lists --dry-run
   sdlc import bmad _bmad-output/prd-sharing.md --change share-lists
   sdlc validate --change share-lists
   ```

   The source copies are kept under `openspec/changes/share-lists/sources/bmad/`. Nothing is approved: Megan still
   approves the intent and the spec.

### Check yourself

- `sdlc backlog list --epic E2` shows three items with BMAD sources.
- `openspec/backlog.md` shows `- **Source**: bmad _bmad-output/epic-sharing/tickets.toml#1.1` under the sharing item.
- No gate of any change changed state because of the import.

### Pitfalls

- The path must be inside the project. An outside path
  or a link to one is refused with `path_outside_project` (`Path outside project: …`), also with `--change`.
- `--dry-run` prints a text summary unless `--json` is given. Read it before importing.
- Repeating the import skips matching BMAD epics and items and reports `Already imported: …`.
- In `--change` mode, sdlc recognises the documents by their content: a PRD starts with `# PRD:`, an architecture
  spine with `# Architecture Spine —`, a SPEC has `id: SPEC-…` in its front matter.
- Imported items keep the BMAD order. Megan reorders them with `sdlc backlog move` afterwards.

### On screen (for the video)

- `tickets.toml` on the left and the dry-run JSON on the right; draw lines for the mapping table.
- The epic bar of the shared-lists epic after the import.

## Terms

- [Change](../glossary.md): the working record for one proposed piece of work.
- [Intent](../glossary.md): the first artifact for a change.
- [Gate](../glossary.md): a decision point before a change advances.

## See also

- [The user guide](../05-guide.md) follows a change through its gates.
- [Process health](../13-process-health.md) helps you inspect work that gets stuck.
