# 5. User guide

Use this guide to set up sdlc, move a change through its gates, and find the commands you need.
Start with installation and the change lifecycle. Return to the configuration and CLI tables as your project grows.

## On this page

- [Configuration proposals](#configuration-proposals) — review a settings change before applying it.
- [Installation](#51-installation) — install the CLI and choose tools.
- [Start with a backlog](#52-working-with-sdlc-from-init-to-an-empty-backlog) — prepare and order work.
- [Lifecycle of a change](#53-lifecycle-of-a-change) — follow gates, evidence, and decisions.
- [Configuration](#54-configuring-openspecsdlcyaml) — set project policy.
- [CI and headless mode](#55-ci-and-headless-mode) — run checks without prompts.
- [Dashboard](#56-keeping-the-dashboard-current) — watch progress.
- [Updating and uninstalling](#57-updating-and-uninstalling) — manage generated files.
- [Reference](#58-reference) — look up commands and generated files.
- [Terms](#-terms) — check the process vocabulary.
- [See also](#-see-also) — continue with related guides.

## Configuration proposals

Use a proposal to inspect a configuration change before a person applies it.

An agent or person runs `sdlc config propose --set <key>=<yaml> --reason <text>` and then
`sdlc config show <id>`. The show command presents the proposed diff, validation and weakening warnings.
Use one proposal per change: pass several `--set` options for related settings, then apply one id.
The diff shows only changed lines and keeps the file's line endings and untouched formatting. An open proposal
for the same file is named when another is proposed; applying one makes the other stale. For roles, use one
OpenSSH public key line in each `signing_key`. When turning signing on, include `signing_since` to keep earlier
approvals pre-signing; without it, the proposal warns how many unsigned approvals will fail verification.
Applied and dismissed proposals retain the diff at the decision; older records without a saved diff
compare with the current file and say so. Config log events identify the proposer and decision maker by name and email.
Use `--target roles` for `openspec/roles.yaml`. Only a person runs `sdlc config apply <id>` or
`sdlc config dismiss <id> --note <text>` in their own terminal; applying requires the `maintainer` role when
`roles.yaml` exists. A changed target makes the proposal stale. Weakening changes, such as lower enforcement,
removed checks or lite `auto_waive`, require `--yes` after reviewing the warning.
Proposals reject unknown keys in MCP servers, event receivers and context sources, and a context source without
`server`. `sdlc doctor` names unknown keys in an installed config without stopping other commands.
`sdlc config show` warns when an `args`, `env` or `headers` value is empty, often because a shell expanded `${VAR}`.
Put `${VAR}` values in single quotes when using `--set`; an empty-value warning does not require `--yes`.

## 5.1. Installation

Install the CLI, then check the setup with `sdlc doctor`. Without a git repository, the setup wizard offers
`git init`.

```bash
# CLI, the latest release (the required OpenSpec version is installed with it)
npm install -g https://github.com/marin-ai-tech/sdlc/releases/latest/download/sdlc.tgz
sdlc --version

# in the project root (a git repository)
sdlc init --tools claude,opencode      # any comma-separated set of: claude, opencode, cursor, codex, qwen, gigacode
sdlc doctor                            # check the installation
```

`sdlc doctor` also checks "mcp variables": if a `${VAR}` in a registry server's `env` or `headers`,
or an event receiver's `args`, is unset,
it warns with the server and variable names, never the value.

On Windows with Claude Code selected, `sdlc doctor` also checks whether Claude Code can find Git Bash. If it cannot,
the `claude hooks` check explains the blocked tool calls and how to set `CLAUDE_CODE_GIT_BASH_PATH`.

`sdlc doctor` also reports:

- stuck writers of the project log, the board and each plugin's store, with their owner process and whether it is
  alive;
- pending plugin events: their count, size and the oldest one;
- approval records it cannot parse, with their change and gate;
- an `openspec/sdlc.yaml` that exists but cannot be read, as an error rather than the defaults.

For a stuck board it shows `sdlc board recover --expect-owner <digest>`, and for a plugin `sdlc plugins recover`.
Both are a person's commands.

`sdlc doctor --fix` repairs only what sdlc owns:

- missing generated files;
- an outdated stamp;
- a missing or older sdlc git hook;
- a missing starter `REVIEW.md`.

It keeps edited generated files and leaves other findings to you. JSON output separates `fixed` from `manual`.

### Choose tools

Choose the agents that will use the project. Examples: `--tools cursor`, `--tools claude,codex`, `--tools qwen`,
`--tools gigacode`. Without `--tools`, `sdlc init`
uses the tools it finds in the project (for example a `.claude/`, `.cursor/`, `.codex/` or `.qwen/` folder), else
Claude Code and OpenCode. The tools are compared in [Supported tools](#supported-tools) at the end of this section.

For Cursor, see [15. Cursor IDE](15-cursor.md): `sdlc init --tools cursor --mcp` sets up skills, commands, subagents,
a rule, the MCP server and Cursor's own hooks. For Codex CLI, see [16. Codex CLI](16-codex.md):
`sdlc init --tools codex --mcp`, then trust sdlc's hooks once in Codex's `/hooks`. For Qwen Code and GigaCode, see
[17. Qwen Code and GigaCode](17-qwen-gigacode.md): `sdlc init --tools qwen --mcp` (or `gigacode`, experimental); if you
turned Qwen Code's folder trust on, trust the project folder.

From git, install the `release` branch, which carries the built code:
`npm install -g github:marin-ai-tech/sdlc#release`.
Never `npm install -g sdlc`: the registry package of that name is unrelated.

### Use the setup wizard

With no flags in a terminal, `sdlc init` guides you through setup and shows a summary before writing.
You choose:

- tools and enforcement mode;
- the status line and /opsx workflows;
- language and roles;
- MCP registration and the solo or team execution profile.

The wizard also offers to install the OpenSpec CLI and codegraph when they are missing. When OpenCode is selected and
missing, it offers to install OpenCode 1 (default no) and never replaces another installed major. Only the tools in
your final selection are set up: a detected `CLAUDE.md` or `AGENTS.md` does not add its tool to an explicit choice.
Scripts, `--json`, non-terminals and agent sessions never prompt.

`sdlc init --roles` creates the starter `openspec/roles.yaml` using the current git identity for
every role. It keeps an existing file and reports created or kept in text and JSON. Only a person may run this option:
the CLI returns `agent_cannot_edit_roles` in an agent session, and the hook denies it as it does `roles migrate`.

**AI-ready from the start.** In an empty folder (nothing but `.git`, `.gitignore`, `LICENSE`, `README`),
the wizard creates agent documents and offers `git init` when there is no repository.
In an existing project, it shows missing documents and documents under other names. You can:

- build the AI-ready project in a named new git worktree. Setup happens there in one commit on the
  `sdlc/ai-ready` branch, leaving your working copy untouched;
- adapt in place with `layout adapt`;
- skip layout changes.

Without the wizard, use `--layout scaffold|adapt|worktree|none` with `--worktree <path>` and `--git-init`.
Without `--layout`, init only reports differences. Only a person may create the worktree because it commits for them.

### Generated project files

`sdlc init` prepares the project:
- creates `openspec/` by running `openspec init` if it does not exist, and makes `sdlc` the default schema. In an
  existing OpenSpec project, the default schema does not change;
- copies the schema to `openspec/schemas/sdlc/` and creates `openspec/sdlc.yaml`. Verification commands are detected
  automatically from `package.json`, `Makefile`, `pyproject`, `go.mod` or `Cargo.toml`;
- on a later `init` or `update`, edits only changed settings in `openspec/sdlc.yaml`; other lines keep their spacing,
  comments, flow collections and line endings;
- generates, for each chosen tool, the workflows (skills, commands), the subagents and what holds the gates: hooks for
  Claude Code, a plugin for OpenCode, the tool's own hooks and rules for Cursor, Codex CLI, Qwen Code and GigaCode
  ([Supported tools](#supported-tools)); plus `REVIEW.md` if it does not exist.

### Setup flags

Use these flags to choose how init integrates with your tools:

| Flag | Use |
|---|---|
| `--mode block` | Strict enforcement. |
| `--cli "npx --no-install sdlc"` | Use the CLI installed locally in the project. |
| `--opsx` | Install OpenSpec's `/opsx:*` workflows too. |
| `--delivery skills|commands|both` | Choose workflow delivery. |
| `--no-hooks` | Skip hooks. |
| `--statusline` | Install the Claude Code status line. |
| `--mcp` | Register the sdlc MCP server for the chosen tools. See [integrations](10-integrations.md#101-another-ai-system-reads-the-process). |
| `--tools all` or `--tools none` | Choose every supported tool or none. |
| `--team-mode solo|team` | Execution profile. Solo installs five `sdlc-role-*` skills and names the active role in each workflow; roles are guidance only, approvals and `roles.yaml` are unchanged. |
| `--roles` | Create a starter `roles.yaml` (refused in an agent session). |

For a local CLI, install with
`npm i -D https://github.com/marin-ai-tech/sdlc/releases/latest/download/sdlc.tgz`.
The `--no-install` flag keeps npx from fetching the unrelated registry package.

**Claude Code plugin (organization-wide):**
```text
/plugin marketplace add marin-ai-tech/sdlc
/plugin install sdlc@sdlc
```
After you install the plugin, it is enough to run `sdlc init --tools none` in the project (or name only the other
tools, for example `--tools opencode,cursor`), so that skills are not duplicated. To make the plugin installation
mandatory, use `extraKnownMarketplaces` and `enabledPlugins` in `.claude/settings.json` or in managed settings.

After `init`, commit the generated files: they are shared by the team.

**License.** By default, a project uses sdlc under the free Community License. It covers noncommercial use, open source
projects and a 30-day evaluation. `sdlc init` and `sdlc doctor` warn you if the project has no OSI-approved license.
Commercial use requires a commercial license. After signing, record it:
`sdlc license set commercial --agreement <id> --licensee "<company>"`.

### Supported tools

sdlc works the same way in every supported tool: the same workflows, subagents, gates, checks and CLI. Several tools
can share one project: a change started in one continues in another. What differs is how you call a workflow, what
holds the gates inside the tool, and how the CLI knows the agent's shell (the agent marker; `sdlc approve` refuses
where it is set).

| Tool | `--tools` id | A workflow is called | What holds the gates | Agent marker | Main limit | Chapter |
|---|---|---|---|---|---|---|
| Claude Code | `claude` | `/sdlc:next` (as a skill: `/sdlc-next`) | hooks in `.claude/settings.json`: SessionStart, PreToolUse, Stop | `CLAUDECODE=1` | without the `sdlc` CLI on the PATH the hooks let calls through (`sdlc doctor` warns) | [4.5](04-architecture.md#45-deterministic-enforcement-hooks-and-plugin) |
| OpenCode | `opencode` | `/sdlc-next` | the plugin `.opencode/plugins/sdlc.js` | `OPENCODE=1` or `AGENT=1`; the plugin adds `SDLC_AGENT` | no Stop hook, so no check of verification before the agent stops | [4.5](04-architecture.md#45-deterministic-enforcement-hooks-and-plugin) |
| Cursor | `cursor` | `/sdlc-next` | hooks in `.cursor/hooks.json` and the rule `.cursor/rules/sdlc.mdc` | `CURSOR_AGENT=1` | the marker is documented for the Cursor CLI, not confirmed for the IDE | [15](15-cursor.md) |
| Codex CLI | `codex` | `$sdlc-next` | hooks in `.codex/hooks.json` and command rules in `.codex/rules/sdlc.rules` | `CODEX_CI=1`, `CODEX_SESSION_ID` | the hooks run only after you trust them in `/hooks` | [16](16-codex.md) |
| Qwen Code | `qwen` | `/sdlc-next` | hooks and `permissions.deny` in `.qwen/settings.json` | `QWEN_CODE=1` | all folders trusted when folder trust is off; trust this folder when enabled | [17](17-qwen-gigacode.md) |
| GigaCode (experimental) | `gigacode` | `/sdlc-next` | hooks and `permissions.deny` in `.gigacode/settings.json` | `QWEN_CODE=1` (GigaCode's own is not documented) | folder trust semantics not verified on a live installation | [17](17-qwen-gigacode.md) |

In every tool, the CLI itself refuses a person's decision in the agent's shell, the agent cannot edit the guard's
configuration, and commits made in the agent's shell carry `SDLC-Agent: <agent>`.

## 5.2. Working with sdlc: from init to an empty backlog

Use this path to prepare an existing project, order its work, and complete the first change.

An existing active change can be attached to an open backlog item with
`sdlc backlog link B1 --change add-export`. The item becomes in progress and archiving the change marks it done.
An archived change id cannot be reused by `sdlc new` or `sdlc backlog start`.
A folder under `openspec/changes/` whose name is not a change id (lowercase letters, digits and hyphens) is not listed
as a change: `sdlc doctor` names it, and `sdlc status` and `sdlc next` warn about it. Such a folder only adds
restrictions. Its locked tests, takeover and stop reminder still apply, but its approved plan, its approved release
and its stage grant nothing. Hook messages name it as a quoted string and suggest no command with it; they ask a
person to rename it. `--change` with its name answers that the folder was skipped. `sdlc approvals verify`, the
audit, the evidence export and `sdlc validate --all` still read it, so an unsigned approval there fails CI and
`validate --all` fails until the folder is renamed.
To close a mistaken change without merging its delta specs, a person runs
`sdlc drop add-export --note "Created by mistake"`. Its linked backlog item returns to open. The archived record
retains the drop reason, and reports and audits identify it as dropped.
Approving unchanged content twice as the same person and role records one approval. After a rework, the agent
first revises the gate's artifacts; after they change, the person approves. A waived plan with no tasks.md needs
fresh passing verification, while any open tasks still block the verify gate.

The usual path for an existing project. Workflows are shown as Claude Code (`/sdlc:adopt`) and as OpenCode, Cursor,
Qwen Code and GigaCode call them (`/sdlc-adopt`); in Codex CLI they are `$sdlc-adopt` and so on
([Supported tools](#supported-tools)).

| # | Step | Workflow | Who decides |
|---|---|---|---|
| 1 | Set up: `sdlc init` in the project root. The wizard compares the project with the AI-ready layout and offers to build the AI-ready project in a new git worktree, to adapt in place, or to skip. | — | you, in the wizard |
| 2 | Prepare the project for agents: the documents are filled from the code (architecture, conventions, build and test commands, glossary, sensitive areas) with a file reference for every statement, then a draft of the settings and roles. | `/sdlc:adopt` / `/sdlc-adopt` | you apply the settings: `sdlc adopt --apply` |
| 3 | Optional, per idea: research an idea before deciding. A note in `openspec/explorations/<slug>.md` with a recommendation (proceed, reshape, stop); on proceed, a backlog item linked to the note. | `/sdlc:explore <idea>` / `/sdlc-explore <idea>` | nobody: no decision is taken here |
| 4 | Plan the backlog: items with an outcome and acceptance criteria, added after you confirm them. | `/sdlc:backlog` / `/sdlc-backlog` | you set the order: `sdlc backlog move`, `drop` |
| 5 | Take the next ready item: `sdlc backlog start B<n>` creates the change with a draft intent; then the lifecycle of a change (5.3). | `/sdlc:intent`, then `/sdlc:next` | you approve each gate in your terminal |
| 6 | Close: `sdlc archive` merges the deltas into the living specs and marks the item `done`. With no active change, `/sdlc:next` proposes the next ready item. | `/sdlc:archive` / `/sdlc-archive` | — |

Repeat steps 3–6 until the backlog is empty. A new idea goes through step 3 at any time; an alert or an incident through
`/sdlc:triage` (`/sdlc-triage`). `sdlc triage intake` turns an alert into a backlog item.
`sdlc backlog import --issues` brings in GitHub issues ([Backlog and epics](#backlog-and-epics)).

- In an empty folder step 1 already creates the agent documents (and offers `git init`), so step 2 mostly drafts the
  settings and roles.
- Step 3 is not a study of the whole project (that is step 2) and not a gate: skip it when the idea is clear and add the
  item in step 4.
- Commit after steps 1 and 2: the generated files and documents are shared by the team.
- With several approvers, check `openspec/roles.yaml` after `sdlc adopt --apply`: roles without a better holder go to
  you, marked to check.
- Approve gates in your own terminal: a `!` command in the agent chat runs in the agent's shell and is refused.

## 5.3. Lifecycle of a change

A change moves through planning, implementation, verification, and a person's decisions.
The table shows the usual path and the corresponding workflows.

| Step | Who | Claude Code | OpenCode, Cursor, Qwen Code, GigaCode | CLI |
|---|---|---|---|---|
| Idea → intent.md | agent + idea author | `/sdlc:intent "customers call to check the status of their request"` | `/sdlc-intent …` | `sdlc new <id>` |
| Before a person approves: the judge checks the gate's artifacts (if `gates.<gate>.judge`) | agent | | | `sdlc judge --gate <gate> --change <id>` |
| Approve the intent | product owner | | | `sdlc approve intent --change <id>` |
| proposal, deltas, design | agent | `/sdlc:spec` | `/sdlc-spec` | `sdlc validate` |
| Approve the spec | product owner (+ tech lead if high risk) | | | `sdlc approve spec --change <id> [--as tech-lead]` |
| plan.md + tasks.md (plan mode) | agent + engineer | `/sdlc:plan` | `/sdlc-plan` | |
| Approve the plan | engineer (+ tech lead if high risk) | | | `sdlc approve plan --change <id> [--as tech-lead]` |
| Implementation with a feedback loop | agent | `/sdlc:build` | `/sdlc-build` | |
| Evidence + independent verification | agent + verifier subagent | `/sdlc:verify` | `/sdlc-verify` | `sdlc verify`, `sdlc verify --check` |
| Accept the evidence (if `gates.qa.required`) | QA | | | `sdlc approve qa --change <id>` |
| Review against REVIEW.md, fixing findings | agent + reviewer subagent | `/sdlc:review` | `/sdlc-review` | `sdlc review context\|check\|suggest` |
| Approve the review | code owner | | | `sdlc approve review --change <id>` |
| Release (if enabled) | agent → release manager | `/sdlc:release` | `/sdlc-release` | `sdlc approve release --change <id>` |
| Archive: deltas → living specs | agent | `/sdlc:archive` | `/sdlc-archive` | `sdlc archive <id> --yes` |
| Alert/incident → new intent | agent | `/sdlc:triage <alert>` | `/sdlc-triage` | |

In Codex CLI, call the same workflows as `$sdlc-intent`, `$sdlc-spec` and so on.

At any point, `/sdlc:next` (`/sdlc-next`, `$sdlc-next` in Codex) runs the next step or tells you who must do it and with
which command. `sdlc status` shows all changes, and `sdlc status --markdown` produces a report for a PR or a wiki.

**A human runs approvals in their own terminal.** Inside an agent session, `sdlc approve` refuses to run. This is by
design.



### Getting around

- Language: help, hints, `status`, the init wizard, hook reasons and reports follow `--locale`, `SDLC_LOCALE`, `locale:`
  in `sdlc.yaml` or the system locale, in that order; English when there is no translation (other languages ship). JSON
  never changes with the locale.
- `sdlc help [topic] [--json]` and `/sdlc:help` (`/sdlc-help`, `$sdlc-help`) list workflows and CLI commands and say who
  runs each one (agent or person).
- **Ask the agent how sdlc works.** "How do I send this back?", "why did the hook say no?", "who approves the plan?":
  the agent answers for your project with the guide workflow (`/sdlc:guide`, `/sdlc-guide`, `$sdlc-guide` in Codex, or
  just ask). The material ships with sdlc in English and other languages, so it matches the installed version.
  `sdlc guide` lists the topics (start, lifecycle, gates, roles, team, tracks, bugfix, backlog, rework, verify, review,
  health, mcp, config, plugins, denials, faq), and `sdlc guide <topic>` prints one. Every hook denial ends with the section that
  explains it, for example `sdlc guide denials#plan-gate`. The sdlc MCP server offers the same as its `guide` tool.
- **What is waiting for me:** `sdlc next --me` lists every gate, across the active changes, that you (your git identity,
  matched in `roles.yaml`) may take now, with the command. Without `roles.yaml` it lists every gate waiting for a
  person.
  Use `sdlc next --me --no-branches --json` for frequent UI refreshes: it skips other-branch discovery and omits
  `otherBranches`. Without the option, the output stays the same.
  A change that cannot be evaluated, for example with an unreadable artifact, is reported once with its error code,
  and the other changes are still listed. JSON adds an `errors` list only when there is one. `sdlc board list` does
  the same, and the statusline adds a count of such changes.
- **What am I approving:** `sdlc approve <gate> --change <id> --preview` shows the gate's artifacts, what changed since
  the last approval, the approvals so far and needed, open findings and verification for review and release, and whether
  you may approve. It writes nothing.
- **Approve the version you read:** `sdlc approve <gate> --change <id> --expect-digest <digest>` approves only while the
  gate still has that digest. If the artifacts changed after you read them, the approval is refused and nothing is
  recorded. The preview prints the gate's full `sha256:…` digest and suggests the approval with `--expect-digest`
  already filled in; `sdlc next --me --json` gives the same digest. Only the full digest is accepted.
- **Read the exact approved texts:** `sdlc gate read <gate> --change <id> --json` returns `snapshot.digest` and
  `snapshot.files`, with each file's path and normalized text from the same evaluation. Plan snapshots normalize
  task checkboxes. Review and release snapshots also include the code fingerprint; QA includes the recorded run.
  The command writes no decisions, observations or checkpoints, and sends no queued events. Files opened separately
  can still differ from that snapshot; use the returned texts when presenting an approval.
- **Versions in the JSON reads:** in `sdlc report --json` each gate has its `digest`, its `approvals` and its
  `staleApprovals`, each approval with the digest it binds. In `sdlc next --me --json` an approval carries the gate's
  `digest`. The `gate.<g>.approved` and `gate.<g>.rejected` entries of `sdlc log --json` carry the digest of the version
  decided. These reads write nothing.
- After a state-changing command, the CLI prints a `Next:` hint (who acts next and how; the exact command when a person
  must act) and adds `next` to JSON. With no active change, session-start context names the next ready backlog item.
- `sdlc status --change <id>` draws a stage stepper and a task bar; `sdlc backlog list` draws a bar per epic. Markdown
  reports include Mermaid diagrams with sanitized labels.

```text
intent ● ─ spec ○ ─ plan ○ ─ build ○ ─ verify ○ ─ review ○ ─ archive ○
tasks      █████░░░░░  2/4
```

- Claude Code status line: `sdlc statusline` prints one line (`change · stage · who acts`).
  Opt in with `sdlc init --statusline`. A user-defined status line is never replaced;
  `sdlc uninstall` removes only the sdlc one.

### Backlog and epics

Planned work lives in `openspec/backlog.md` before an OpenSpec change exists. Epics group items under a goal; each item
is one future change. File order is priority. Status is in the heading (`open`, `in-progress`, `done`, `dropped`).
Readiness is computed: an open item is ready when it has an Outcome, at least one Acceptance criterion, and every
`Depends on` item is `done`. Ids (`B<n>`, `E<n>`) are never reused.

```markdown
# Backlog

## E1 Claims self-service
Goal: policyholders see claim status without calling support.

### B1 [open] Show claim stage in the portal
- **Kind**: feature
- **Risk**: medium
- **Outcome**: policyholders see the stage of each open claim
- **Acceptance**:
  - a claim in review shows "in review"
  - another policyholder's claim is never listed
- **Depends on**: B4
```

Use these commands to manage the backlog:

| Command | What it does |
|---|---|
| `sdlc backlog epic add <title> [--goal] [--granularity package\|feature\|small] [--source-type --source-ref]` | Add an epic, with the owner's chosen size and its source. |
| `sdlc backlog epic edit <E-id> [--title --goal --clear-goal --granularity]` | Change its title, goal or remembered size, never its order. |
| `sdlc backlog epic status <E-id> --state <on-track\|at-risk\|blocked> [--note <text>]` | Record how the epic is going with the item counts of that moment; person only. `backlog list --json` shows the latest as `status` and every one as `statusHistory`. |
| `sdlc backlog add <title> [--epic --kind --risk --outcome --accept --depends --source-type --source-ref --allow-duplicate]` | Add an item. |
| `sdlc backlog list [--epic --status --ready]` | List items. |
| `sdlc backlog next` | Show the next ready item. |
| `sdlc backlog edit <B-id> [--title --outcome --accept --add-accept --depends --clear-depends --kind --risk]` | Edit an open or in-progress item's text. |
| `sdlc backlog start <B-id> [--change <id>]` | Create a change and draft `intent.md`; mark the item `in-progress`. |
| `sdlc backlog move <B-id> (--top | --before <B-id> | --after <B-id> | --epic <E-id>)` | Move an item; person only. |
| `sdlc backlog drop <B-id> --note <text>` | Drop an item; person only. |
| `sdlc mandate grant --agent <name> --decision <move|drop|epic-status> --epic <E-id> --count <n> --expires <when>` | Let one agent move or drop items of these epics, or record their status; person only; prints the token once. |
| `sdlc mandate revoke <M-id> [--note <text>]` | End a mandate at once; person only. |
| `sdlc mandate list [--json]` | List mandates with their bounds, count left and state. |
| `sdlc mandate move <B-id> …`, `sdlc mandate drop <B-id> --note <text>` | The named agent, with `SDLC_MANDATE_TOKEN`, moves an open item of a covered epic within the covered epics, or drops one. |
| `sdlc mandate epic-status <E-id> --state <state> [--note <text>]` | The named agent, with `SDLC_MANDATE_TOKEN`, records how a covered epic is going; one use. |
| `sdlc backlog done <B-id> --note <text>` | Mark an item done by hand; note required. |
| `sdlc backlog import --issues` | Import GitHub issues as described below. |

Editing an item never changes its place or status. `--accept` and `--depends` replace their lists.
A done or dropped item cannot be edited. A ready item goes through `backlog start` and the change lifecycle.
`sdlc archive` then marks it `done`. With no active change, `sdlc next` proposes the next ready item.

This diagram shows how a ready item becomes a completed change:

```mermaid
flowchart LR
    A[Ready backlog item] -->|start| B[Change lifecycle]
    B -->|archive| C[Done item]
```

People may edit `openspec/backlog.md` by hand. Commands preserve notes, extra fields, and sections.
Agents change it through backlog commands only; the hook denies direct edits. Order and removal remain your decisions.

The backlog workflow is `/sdlc:backlog`, `/sdlc-backlog`, or `$sdlc-backlog` in Codex. It can:

- show the list, the next ready item, and what blocks others when called without input;
- propose items for an epic or idea, then add only those you confirm;
- prepare an item named by `B<n>` and offer to start it;
- give you the command for a reorder or drop.

`sdlc backlog add` refuses a second open item with the same `--source-type` and `--source-ref`.
The `duplicate_item` error names the existing item. Use `--allow-duplicate` when one source needs several items.
`sdlc backlog epic add` refuses a second open epic with the same source in the same way, with `duplicate_epic`.

The backlog can also take work from two outside sources. Neither sets the order: a person still orders
the backlog (`sdlc backlog move`).

- **GitHub Issues.** With `issues: { server: github, repo: owner/name }` in `openspec/sdlc.yaml` (5.4),
  `sdlc backlog import --issues [--json]` adds one item per open issue that is not linked yet: the issue's title and
  the field `**Issue**: GH-<n>` (JSON `issue: "GH-<n>"`). Pull requests are skipped, and a second import adds nothing.
  Without the `issues` setting the command is refused with `issues_not_configured`. When a change whose item has an
  issue is archived, sdlc comments on the issue (the comment names the change) and closes it. The calls go through
  the event outbox: if the server fails, the archive still succeeds, and `sdlc events flush` delivers them later. An
  item without an issue never causes a GitHub call. See
  [10.11](10-integrations.md#1011-github-issues-and-the-team-chat).
- **Alerts.** `sdlc triage intake [--json]` reads one alert as JSON on stdin (`{ id, title, severity?, url? }`) and
  adds a backlog item with the source `alert:<id>`. The same alert again adds nothing and answers `duplicate: true`.
  Input that is not JSON, or an alert without an id or a title, is refused with `invalid_alert`, and nothing is added.
  Anyone may run it, so a monitoring job can pipe its alerts in. `/sdlc:triage` turns an alert into a new intent.

### Explore before intent

Step 3 of the path in the previous section. Use `/sdlc:explore` (`/sdlc-explore`) to research and pressure-test an idea.
`sdlc explore <slug>` creates `openspec/explorations/<slug>.md`; `sdlc explore list` lists notes. Start a linked change
with `sdlc new <id> --source-type exploration --source-ref openspec/explorations/<slug>.md`. Exploration is optional and
does not approve intent.

### Track suggestion and confirmation

`sdlc new` suggests `lite` for eligible small changes from their kind and risk and records `track_suggestion` in
`.sdlc.yaml`. Read the reason, then run `sdlc track set <full|lite> --change <id>` yourself. The CLI refuses agent
sessions and changes after the plan is approved; the hook also denies agents.

### Lite track (small edits)
```bash
sdlc new fix-null-name --kind bugfix --risk low --track lite [--skip-specs]
```
The intent and the spec are optional: the change starts with plan.md and tasks.md, followed by the same verify and
review steps. Run by a person, `--track lite` applies the track; from an agent session it is only recorded as a
suggestion until a person runs `sdlc track set lite`. `--skip-specs` sets `skip_specs: true` for a change that does not
alter external behavior.

### Bug-fix protocol
The plan names the reproducing test and files to change. A person approves it with
`sdlc approve plan --change <id>` before the agent writes any test.
1. The first task is a test that reproduces the bug. Make sure it fails for the right reason, and commit it.
2. `sdlc tests lock --change <id>` — from then on, hooks do not let the agent change the tests.
3. Fix the code. Only a human can remove the lock: `sdlc tests unlock --change <id>`. The optional
   `--note "reason"` records why in the change record, log and audit.

Artifact instructions return `outputPath` relative to the project root with forward slashes and an absolute
`resolvedOutputPath`; write each artifact at either destination from the project root. OpenSpec's original
`outputPath` is relative to the change directory; sdlc replaces that field in its JSON response with the
project-relative path. If an artifact such as `plan.md` is
at the repository root while the change folder lacks it, `sdlc next` and `sdlc status` show its destination under
`openspec/changes/<id>/`.

### Review with lenses and coverage

`review.passes` and `review.lenses` in `openspec/sdlc.yaml` define the perspectives to check. In `review.md`, record
each under `## Coverage`, including work checked when no finding was made:

```md
## Findings

### F1 [important][adversarial] Replayed token is accepted
- **Where**: src/auth/session.ts:88
- **Status**: open

## Coverage
- bugs: none found — checked: changed error paths
- adversarial: 1 finding
```

`sdlc review check --change <id>` checks missing entries, mismatched finding counts, empty `checked:` evidence, and
deferred links. The review gate uses that result. `review.require_lens_coverage: true` requires lens coverage;
`sdlc init` writes it for new projects. In a config without the key, missing coverage only warns. An accepted extension pack adds its lenses as `<pack>-<id>`, and their
coverage is required in the same way ([Extension packs](#extension-packs)).

Each check on a new state of the code or of review.md is a review round. The check records it in the project log as
`review.round`, with the round number and the finding counts, never the findings' text. Running the check again on
the same code and review.md adds nothing. `sdlc audit --change <id>` prints the count ("review rounds N"; JSON
`metrics.reviewRounds`), and the change page of `sdlc report` shows it under "Review rounds". The count is a lower
bound: a round without a check is not counted, and an edit of review.md between checks adds a round. In a worktree
on branch `change/<id>`, `sdlc review check` without `--change` checks that change.

### Defer a finding

Record postponed work with `sdlc defer add <title> --why <text> [--change <id>] [--finding <F-id>] [--revisit <text>]`,
inspect it with `sdlc defer list [--open] [--change <id>]`.
Close it with `sdlc defer close <D-id> --status done|dropped --note <text>`.
The registry is `openspec/deferred-work.md`; each `### D<n> [open] Title` entry has
`**Change**`, optional `**Finding**`, `**Why**`, `**Revisit when**`, and `**Created**` fields. Mark the review finding
`deferred (D<n>)`; the review check requires a link to an open item. Reports and dashboards show the registry.

### Send a change back, take it over

[Gate decisions and tracks](34-gate-decisions-and-tracks.md) compares approve, reject, waive and rework, and the
full and lite tracks, with examples of when to use each.

`sdlc rework <gate> --change <id> --reason <category> --note "<what has to change>"` sends work back
to the intent, spec, plan, qa, or review stage. The gate counts as rejected until approved again.
Approvals before the rework stop counting, including later gates' approvals.

`rework.reasons` in `sdlc.yaml` sets the categories that audit counts. By default they are:

- `missing-requirement` and `wrong-assumption`;
- `design-flaw` and `implementation-bug`;
- `test-gap`, `scope-change`, and `other`.

Approving a gate records a checkpoint at `refs/sdlc/<change>/<gate>`; branches and HEAD stay.
`--reset` restores only the plan's "Files that change" and the change folder from that checkpoint.
It refuses files with uncommitted edits and does not undo external actions.
If nothing changed since the earlier approval, approving again needs `--note` to explain why.
`--preview` shows `unchangedSinceRework`. After `rework.max_cycles` reworks of one gate (default 3),
`sdlc next` asks a person to take over or review the scope.

A loop can also run without any rework: verify, review, fix, verify again. The owner can set a budget for it in
`sdlc.yaml`, through `sdlc config propose`:

```yaml
loops:
  review_rounds: 3   # recorded review rounds of one change
  verify_runs: 10    # full sdlc verify runs of one change, finished or not; --only runs do not count
```

When a budget is reached and the next step would be the agent's, `sdlc next` and `sdlc status` show a person's step
(`action: loop-budget`) instead. It names the counts, the runs repeated on unchanged code and the people of the open
gate. It offers three choices:

- split the change: `sdlc backlog add`, then `sdlc takeover --change <id>`;
- accept the known limits: `sdlc defer add` for what stays open, then the gate's approval;
- extend the budget: the `sdlc config propose` command the step prints, applied by a person.

A person's own step, such as an approval, stays first; `sdlc next` adds a warning instead. The step is a signal like
the rework limit: it approves, refuses and waives nothing. A bad value in `loops:` is ignored, `sdlc doctor` reports
it, and the hook keeps working. `sdlc audit --change <id>` prints the verify repeats next to the review rounds.

Without any budget, `sdlc health` still warns about loops inside its window:

- `quality.repeat_runs`: one source verified `loops.repeat_runs` times or more (default 3), with passed and failed;
- `quality.review_rounds`: `loops.round_warn` review rounds or more on one change (default 3).

Both thresholds are whole numbers of at least 2 and change through `sdlc config propose`.

The cost of a large change can be weighed before its build starts. The owner sets a budget of full-verification
minutes per change:

```yaml
loops:
  verify_minutes: 300   # full sdlc verify minutes one change may cost
  comparable_min: 3     # archived changes an estimate needs (default 3)
```

A change counts as a package when it covers two or more backlog items: its own item plus the item ids (`B12`) its
intent, proposal, design, plan, tasks or specs name. Before its first finished verify run, sdlc looks at archived
packages with recorded full runs and multiplies two medians: minutes per run and runs per change. When the estimate
is above the budget, `sdlc status`, `sdlc next` and `sdlc approve plan` show a split proposal. It names the inputs
and how many archived changes they come from ("one data point" for one). When all the items share an epic, it gives
the command a person can run, `sdlc backlog epic edit <E> --granularity feature`. With fewer archived packages than
`comparable_min`, the line says how many there are and gives no number. sdlc never splits, reorders or drops items
itself. Raising or removing `verify_minutes`, or raising `comparable_min`, is a weakening.

After a rework, `sdlc next` first asks the agent to revise. Once the agent has changed the gate's artifacts,
the gate waits for a person again: `sdlc next` names them, `sdlc next --me` lists it, and the
`gate.<g>.awaiting` event is sent. A rejected review works the same way: the agent fixes what review.md asks,
then the reviewer decides again. An open rejection remains on its row in `sdlc status` even while an earlier
gate blocks it; `sdlc next` carries the person's note until that gate is approved.

`sdlc takeover --change <id> --note "<why>"` takes a change from the agent.
Until `sdlc release-control --change <id> --note "<for the agent>"`, the hook denies agent edits.
It protects the change folder and the plan's files, and `next` says to
wait for you. The agent sees the hand-back note. Both commands, like rework, are a person's.

The plan's files are every path listed under "Files that change" in plan.md.
This includes paths in backticks, plain list items (`- src/greet.js (modified)`), and globs (`src/legacy/**`).
Without plan.md, or when that list names no path, the takeover
holds the whole project. The takeover, `rework --reset` and the warning about planned files the change did not touch
read this list in the same way. In `sdlc review context`, both the unplanned and the untouched lists read
"Files that change". The change's own `openspec/` files are not reported untouched.
A path with a space, such as `src/my file.ts`, is not read under "Files that change".
An entry like `src/a.ts: text` is not read there either. The plan gate and drift share these limits.

When a change is committed directly on the default base branch, `sdlc review context` compares HEAD with the
parent of the oldest commit of the change's `.openspec.yaml`, following renames. An explicit `--base` or configured
`review.base` wins. This base can show more than the change: other commits on the branch since then, and an older
change that used the same id.

The plan gate holds code edits until a plan is approved. With one active change, its approved plan opens code edits.
With several active changes, the agent may edit code, or write it through the shell, only in files that an approved plan
lists; any other file meets the plan gate (denied in `block` mode, a reminder in `warn` mode). An approved plan that
lists no file opens nothing while another change is active. Editing plan.md after its approval voids the approval.

### Evidence, changelog and agent commits

`sdlc audit --export <dir> [--since <date>] [--change <id>]` writes the evidence bundle for auditors: `index.json` and
`index.md` with every approval, its signature status (as `sdlc approvals verify` checks it, `not-checked` without
signing) and its trailer, the change folders and the log of the period; only files inside openspec/.
`sdlc audit --since <date>` without `--export` gives the plain audit for that period: changes with history from that date,
agent commits
from that date, and JSON `since`. `sdlc audit --change <id>` includes commits made while an archived change was active
and the agents' share of commits bearing its `SDLC-Change: <id>` trailer (JSON `agentCommits: { agent, total }`);
`--since` limits it. `sdlc changelog [--change <id> | --since <date>]` lists the requirements the delta specs add,
change and remove; `/sdlc:release` puts it into release.md. `sdlc init` and `sdlc update` install a `prepare-commit-msg`
git hook that marks commits made in an agent session with `SDLC-Agent: <agent>`; the audit and the dashboard show the
agents' share. A project's own hook is kept (`sdlc doctor` shows the line to chain sdlc's), and a `core.hooksPath`
outside the project is left alone. With `design: { debate: true }`, the spec workflow has two `sdlc-advocate` subagents
argue the key decision and records `## Debate` in design.md; the spec gate waits for it. An example script
(`assets/examples/daily-summary.mjs` in the package) writes a daily summary file for a scheduler. `sdlc events summary`
sends the summary as an event ([Events and the daily summary](#events-and-the-daily-summary)). Use cases: [14.
Traceability and audit](14-traceability.md).

> [!TIP]
> Export the bundle outside the project or to a folder in `.gitignore`.

An unignored folder inside the project changes the working tree. `sdlc audit --export` warns that active changes'
verification becomes stale. Run `sdlc verify` again.

### Verification process requirements

Windows checks need Windows PowerShell, `Add-Type` and permission to create a kill-on-close Job Object.
PowerShell is resolved absolutely. Initialization has a separate 30000 ms startup bound; the command's timeout
starts when the wrapper starts the actual command. Missing PowerShell, blocked execution policy, Constrained
Language and Add-Type/job failures are diagnosed; an unrun command never passes.

POSIX cleanup needs `ps -A -o pid=,ppid=,pgid=`. Handled `SIGINT` and `SIGTERM` reach only the owned group,
then bounded cleanup kills or resumes known frozen descendants and cancellation stops the remaining checks.
A known shell exit keeps its own code after bounded process and pipe cleanup. Lingering pipes alone are not
a timeout; failure to clean up a required check still fails verification. The accepted limit remains explicit:
an already detached, reparented POSIX orphan outside the owned group may survive; unhandled `SIGKILL` has no
cleanup guarantee.

### Remote checks

A suite that is too heavy for your machine can run on a server of the project.
Mark its command with `remote: true` in `openspec/sdlc.yaml`.
The command is the project's own script; it owns the transport: ssh, locks and retries.
sdlc never connects to the server and never runs the check twice.

```yaml
verify:
  commands:
    - name: suite
      run: node scripts/remote-suite.mjs
      remote: true
      timeout_seconds: 3600
```

A remote check runs only on a commit.
Before it starts, the files on disk outside `openspec/` must be the commit at HEAD.
Otherwise the check fails with `remote_dirty` and the output names up to ten files that differ.
With no commit at all it fails with `remote_no_commit`.
A refused check never starts.

The script receives three variables:

- `SDLC_VERIFY_COMMIT` is the full id of the commit to test.
- `SDLC_VERIFY_ANSWER` is a path in a fresh temporary folder. The file does not exist when the script starts.
- `SDLC_VERIFY_LOG` is a file under `verification/remote/` in the change folder. Write the full log there.

The kept log is one file per check, named after the check.
Each run overwrites it, so it always belongs to the recorded result.
When it is larger than 8 MiB, sdlc keeps only its last 8 MiB and says so in its first line.
The kept log may hold secrets of the server, such as keys or passwords.
Your script must redact them before it writes the log.
If the log folder is a link or cannot be created, the check still runs and no log is kept.

sdlc sets them last, so an inherited value never reaches the script.
When the script is done, it writes a JSON object to the answer path:

```json
{ "commit": "<the value of SDLC_VERIFY_COMMIT>", "status": "passed" }
```

The check passes only when the script exits 0 and the answer names the same `"commit"` with `"status"` `passed`.
The answer must be a regular file of at most 64 KiB.
It is UTF-8 JSON; a byte order mark at the start is tolerated.
An answer about another commit, or with the status `failed`, fails the check like a code failure.
Two outcomes are not about the code:

- `remote_unavailable`: the answer names the commit with the status `busy` or `unavailable`.
- `remote_no_answer`: there is no valid answer, or the check timed out.

When every failed required check has one of these reasons, the run records it too.
Then `sdlc verify`, `sdlc next` and `sdlc explain` tell you to check the server and the script log.
When every failed required check was refused for its tree, the run records `remote_dirty`.
Then the advice is to commit or revert the changes and run `sdlc verify` again.
A code failure in another check keeps the usual advice to fix the code.
The evidence row of a remote check names its kept log file, or says that no log was written.

A connection can drop during a long run.
Let the wrapper on the server start the run detached and write its answer when the run is done.
After a drop, the client asks for that answer again instead of starting a second run.
Here is a server wrapper, `/srv/ci/run-suite.sh`.
It reads `start <commit>` or `answer <commit>` from the ssh command line:

```bash
#!/bin/sh
set -eu
set -- $SSH_ORIGINAL_COMMAND
action=$1
commit=$2
case "$commit" in *[!0-9a-f]*|'') echo "bad commit" >&2; exit 2 ;; esac
run="$HOME/runs/$commit"
case "$action" in
  start)
    mkdir -p "$run"
    if [ ! -e "$run/started" ]; then
      touch "$run/started"
      setsid sh -c "/srv/ci/test-commit.sh $commit > $run/log 2>&1; echo \$? > $run/exit" < /dev/null &
    fi ;;
  answer)
    if [ ! -e "$run/exit" ]; then echo '{"status":"running"}'; exit 0; fi
    status=failed
    [ "$(cat "$run/exit")" = 0 ] && status=passed
    printf '{"commit":"%s","status":"%s"}\n' "$commit" "$status" ;;
  log) cat "$run/log" ;;
  *) echo "unknown action" >&2; exit 2 ;;
esac
```

The client script, the command in `sdlc.yaml`, sends `start`, then asks for `answer` every minute.
A dropped connection only ends one request, so the next request reaches the same run.
When the answer is no longer `running`, the client fetches the log into `SDLC_VERIFY_LOG`,
writes the answer to `SDLC_VERIFY_ANSWER` and exits 0.
When the server is busy, the client writes `{"commit": "...", "status": "busy"}` and exits.
Give the key of the client one fixed command on the server, with a line like this in `authorized_keys`:

```text
command="/srv/ci/run-suite.sh",restrict ssh-ed25519 AAAA... verify-client
```

The `remote` field needs a version of sdlc that knows it on every machine that runs `sdlc verify`.
An older version ignores the field and runs the command as an ordinary check: no commit check and no answer check.

### Partial runs and the merged gate

`sdlc verify --only <names>` runs only the named checks, with commas between the names.
An unknown name stops verify before any check runs, and the message lists the names there are.
The gate passes when every required check has a passed result on the current fingerprint with an unchanged command.
A check with `required: false` runs and is recorded, but its failure does not stop the gate.
It still needs a result on that fingerprint, and a cancelled run of it does not count.
The results may come from several runs on that fingerprint.
Each result keeps its own fingerprint, run id and attempt.
A run replaces only the results of the checks it ran.
Results of the same fingerprint and command stay, and the others are dropped.
A run that leaves out a configured check is partial and never passes on its own.
Its results join the passed results of earlier runs on the same code, and then the gate can pass.
Changing a file, a command or a check's `required` flag makes the older results stale.
The fingerprint reads every tracked file on disk again.
It no longer trusts git's cached file times or index flags.
So an edit of the same size within the same second, an `assume-unchanged` file or a restored modification time
changes the fingerprint.
A sparse checkout gets a fingerprint too.
An archived change keeps the verify state it was archived with.

### Rerun only what failed

`sdlc verify --failed` reruns the checks that did not pass.
It keeps the passed results of earlier runs on the same code.
It is refused, and no check runs, in these cases:

- it is combined with `--only`;
- the change has no verify record;
- the code is not the code of the record (the fingerprint differs);
- a recorded check changed since: its command or `required` flag, or an MCP check's server, tool or arguments;
- nothing failed, so there is nothing to run.

A check that gained `remote: true` since the record is rerun, not refused.
The result of a rerun records the attempt number, and the evidence row names it.
The rerun gets a new run id and two log entries like any run.
When the reruns make every required check pass on the same code, the gate can pass.
A `sdlc verify` task in tasks.md is ticked only by a full run, so such a task still needs one.

### The unstable group

Some projects have a few test files that fail now and then for reasons outside the code.
List them in `verify.unstable` in `openspec/sdlc.yaml`.
Each entry has a `file` (a relative path inside the project with `/`, no pattern), an `item` (the backlog id that
fixes it, such as `B12`) and `since` (the date it was listed, as `YYYY-MM-DD`).
A file appears once.

`sdlc verify` gives the list to every command in the variable `SDLC_UNSTABLE_TESTS`, one file per line.
The project's runner decides what to do with it.
A typical setup keeps those files out of the main test check and runs them in one required check of their own.
Then a flaky file fails only its own check, and `sdlc verify --failed` reruns that check alone.
sdlc never skips, retries or loosens a check itself, and the unstable check still has to pass.

The list changes only by a person's config proposal.
Adding a file to it is a weakening warning of `sdlc config show`, so it needs `--yes` to apply.
Removing a file raises no warning.
`sdlc health` reports a file that has been listed longer than `health.unstable_days` (14 by default).
A reuse of evidence needs the same list on both sides, so a changed list never reuses an older run.
An older sdlc refuses the key as unknown, and its hooks then cannot read the configuration.
Upgrade every machine that runs the hooks before a person applies it.

### Check names and `${HEAD}` MCP checks

A command without a `name` is named by what it runs, for example `typecheck`, `test` or `lint`.
The name comes from the script (`npm run build`), the tool (`npx eslint`),
the file (`node scripts/lint.js`) or the target (`make test`).
`npm test` is `test`. Any other command is named by its program.
A name that is taken gets a number: `test`, `test-2`.
Names written in the file and the names of `verify.mcp` checks are reserved first.
The others are named in file order.
Two equal explicit names, pack checks included, stop `sdlc verify`, and `sdlc doctor` reports them as an error.
An `--only` selector written for an old derived name needs the new one. `sdlc verify --list` shows the names.

A `${HEAD}` argument of a `verify.mcp` check, such as `ci-green`, is the last commit.
The check is called only when the tree that verify recorded is the tree of that commit.
With uncommitted code the check fails and asks you to commit (and push) first.
When the recorded tree still differs from the commit, the check fails and the evidence names up to ten files.
Replacement objects behind HEAD are ignored when the two trees are compared.

### Plugin slow close

A plugin worker has a cleanup budget to close after its operation.
When a worker closes later than the budget, the finished result is still returned.
The worker stays quarantined, and one line goes to standard error:

```text
plugin_slow_close: plugin "<name>", operation "<operation>": the worker did not exit within the cleanup budget ...
```

The line names the plugin and the operation.
A result that arrives after its deadline still fails as a timeout, most often under heavy load.
The older limit, a finished result lost because its worker closed late, no longer exists.

### The log spool

A log record must be appended under a writer lock.
When a record cannot take a busy lock, sdlc no longer drops it.
It writes the record to its own file in `openspec/.sdlc/log-spool`, and the next writer appends it to the log.
The folder is ignored by git, and the hook refuses agent writes there.
`sdlc doctor` reports how many spool records still wait, as a warning (`log_spool_pending`).
An unreadable spool file or folder is a doctor error that names it.
A spool file waits until a later log write appends it, so run any command that writes the log, then run doctor again.

### Open questions answered by a person

Open questions under `## Open questions` in intent.md, proposal.md or design.md need a person's answer before the intent
or spec gate can be approved. `sdlc answer --change <id> --list` shows them; `sdlc answer <n> --change <id> --text "…"`
writes the answer under the question and records it in `.sdlc.yaml`. Only that record counts: an answer typed into the
file by hand or by an agent does not, and a reworded question needs a new answer. Inside an agent session the command
refuses, and the hook denies it; the intent and spec workflows leave the questions to you and give you the command. Turn
the rule off with `questions: { required: false }` in `sdlc.yaml`.

### A judge before the person

A judge is an independent model that checks a gate's artifacts by the team's rubric before a person approves. Set it
on the gate, as a command or as an MCP tool of the registry:

```yaml
gates:
  spec:
    required: true
    approvers: [product-owner]
    judge: { run: node tools/judge.mjs, rubric: docs/rubrics/spec.md, max_loops: 3 }
    # judge: { server: judges, tool: judge, rubric: docs/rubrics/spec.md }
```

`sdlc judge --gate spec --change <id>` sends `{ change, gate, rubric, artifacts: [{ path, content }] }` (a command
reads it on stdin and prints the verdict as JSON; a tool gets it as arguments) and records the verdict
`{ pass, route, rework }`, bound to the digest of the artifacts. The JSON requires all three fields: `pass` is a
boolean, `route` is a string naming who or where the judge thinks work goes next, and `rework` is a string (empty
on a pass). The route is recorded as advice; `sdlc next` uses pass and rework. Anyone may run the judge, the agent
too: `sdlc next` asks the agent to. Until a verdict passes for the current artifacts, the gate is blocked; after
a failing verdict, `sdlc next` gives the agent the judge's rework instruction. A changed artifact makes the verdict
stale. A passing verdict is evidence only: a person still approves. After `max_loops` failing verdicts the
author-critic loop stops and `sdlc next` hands the gate to a person, who may approve. A command judge runs as an agent
(`SDLC_AGENT=judge`), so it can never approve or unlock. An answer that is not a verdict is refused
(`judge_invalid_answer`); a judge that fails or times out is an error, never a pass. The rubric must be a file inside
the project, and a judge has 60 seconds to answer. A failing verdict exits with code 1.

### Extension packs

A pack from git or npm (`packs` in `openspec/sdlc.yaml`, 5.4) may bring review lenses, workflows and gate checks,
next to roles and skills ([12.5](12-agent-team.md#125-packs-from-git-or-npm)):

- `lenses/<id>.md` becomes the review lens `<pack>-<id>`: `sdlc review context` gives its text, and
  `sdlc review check` requires its coverage line.
- `workflows/<id>.md` becomes the skill `sdlc-<pack>-<id>` for the project's tools. It never replaces a built-in
  workflow.
- `checks.yaml` holds `verify:` checks, named `<pack>/<name>`. `sdlc verify` runs them after `verify.commands`, as an
  agent (`SDLC_AGENT=pack-<name>`).

```bash
sdlc team sync                  # fetch the packs and report their problems
sdlc team accept --pack corp    # a person (with roles.yaml: a maintainer) accepts what the pack brings
```

Nothing a pack brings is in effect before a person accepts it with `sdlc team accept --pack <name>`. The acceptance
is bound to the digest of the pack's contents, so a new version waits for a new acceptance. An agent can never
accept. A pack with workflows or checks must be pinned to a git commit (40 hex digits) or an exact npm version
(`pack_not_pinned` otherwise). A check or a workflow that calls a person's sdlc command is refused
(`pack_forbidden_command`). A pack that `sdlc team sync` has not fetched yet is refused with `pack_not_synced`.

### Approvals in commits, evidence limits, gates that do not apply

`sdlc approve` prints a ready `git commit` with the trailer
`SDLC-Approval: <change>:<gate>:<digest>` (JSON `commitMessage`). `sdlc approve review` also answers
`reviewCommit`: the HEAD it bound when every file outside `openspec/` holds that commit's content, or `null`
with a warning. To bind it later, commit the work and run the same approve command again.
`sdlc approvals verify` reports `trailer: found | missing` for each approval. The evidence in `verification.md` warns about untouched files
listed under "Files that change" (`planDrift.untouched`, never a failure), has a `## Not run / limits` section,
and links the change's `verification/` folder (screenshots and browser results).

A verify run needs a worktree fingerprint, so outside a git repository it always fails. When the fingerprint is the
only cause, JSON and the stored record carry `reason: fingerprint_unavailable`. The text, the verify gate and the next
hint then say that the fingerprint could not be computed, instead of asking you to fix the code. Check that the
project is in a git repository and that git works, then run `sdlc verify` again. A failing check or a partial run
(`--only`) keeps the usual message and has no reason.

Every run leaves two entries in the project log with the same run id. `verify.started` comes before the first check.
`verify.passed` or `verify.failed` comes after the last and records:

- the duration, the source fingerprint and the commit;
- why the run happened: `first`, `repeat`, `after_review`, `after_rework` or `changed`;
- how long each check took and its exit code.

Command text and check output never reach the log. A run that was killed keeps its start entry and counts as
unfinished. Event receivers get only the finishing entry, as before. In a worktree on branch `change/<id>`,
`sdlc verify` without `--change` records the run on that change.

`sdlc audit --change <id> --json` sums the runs in `metrics.verifyLog`, and the change page of `sdlc report` shows
the same summary under "Verify runs":

- full runs that passed and failed, unfinished runs and partial (`--only`) runs;
- minutes;
- the same per source fingerprint, with the longest streak of passed runs.

Entries written before this version count as finished runs of an unknown source.

An approval record that sdlc cannot parse never counts, but it stays in `.sdlc.yaml` unchanged, byte for byte, through
unrelated writes, drop and archive. A decision on that gate is refused with `malformed_gate` before anything is
written. `sdlc doctor` names each one with its change, gate and position, so a person can restore it from trusted
history.

`gates.<gate>.auto_waive: { kinds, tracks }` waives intent, spec or plan when the kind **or** track matches.
It is logged once as `gate.<gate>.auto_waived` and counted as a policy waiver; an agent-chosen kind does not count.
`tracks: [lite]` waives every lite change, including features, and raises a doctor warning.
See [13. Process hygiene and project health](13-process-health.md).

### Limits of a static reading

The hook reads the text of one command. It stops mistakes and casual workarounds; it is not a security boundary.
Where an approval must hold, turn signing on and run `sdlc approvals verify --mode required` in CI.

What it follows: a literal assignment in the same command, so `T=openspec/roles.yaml; rm "$T"` is refused like
`rm openspec/roles.yaml`, also through `export`, a `for` list, PowerShell `$T = '...'` and cmd `set`. One list of
known writers feeds every check. A delete counts for the plan gate and locked tests. `git stash` in its writing forms,
`git reset --hard` and `git clean -f` count for those two checks as a write of the whole tree, in any folder, since
the hook cannot tell which tree another folder belongs to. An input redirect
before a git subcommand, a `cd` it cannot resolve and a variable prefix such as `$PWD/` do not hide a state, guarded,
protected or test path.

A command whose variables give more than 16 possible spellings is refused: split the loop or put the commands in a
script file. So is a long command when its spellings, counted with the command itself, times its words pass 512.
It is also refused when its spellings together hold more than 512 words or more than 32,768 characters; the words
of nested shell bodies count too. These budgets bound words and characters, not time. So the work that literal
values add also has a time limit, measured between steps. Building the spellings with values has half a second
from its start. The command as written is then checked with no limit and keeps its own refusal. Checking the
added spellings has 5 s, ending by 20 s after the check started. Past either limit the command is refused with
shell-parse. A command
substitution is refused; make a temporary file with plain `mktemp`. A variable set to an empty value is read as an
empty word, and a file argument set to it is refused as an empty path.
Text after a `#` is read like any other command text, so a path named in a comment can be refused; keep comments
out of commands.

Every line of a here-document body (`<<EOF`, `<<-EOF`) is read as a command by every check, the write check too.
A body that bash runs, or a write after a partly quoted delimiter such as `<<'E'OF`, can therefore not hide a write.
The price is that a harmless body can be refused, for example Markdown with a backtick code span or a script with
`rm` in a word. Write such a file with the editor tool instead of a here-document. `apply_patch` still reads its
body as a patch.

In an inline `node -e` script, an event name, a compared value, a `case` label and an object key are not files it
writes. A write whose path the hook cannot read from such a script is still refused. Put the script in a file.

What it does not follow:

- an assignment in an earlier shell call, or an export read by a script;
- a script or program given a protected path, or holding one, and any program the agent wrote;
- `source`, aliases and functions; `xargs`; `find ... -delete` for the plan gate and locked tests (the state and
  guard checks refuse it);
- a delete of a folder that holds protected paths or locked tests, such as `rm -rf src`;
- a variable prefix is read as the project root, so with tests locked `"$TMPDIR/test/out.log"` counts as a test path;
- values read at run time (`read`, `printf -v`, a substitution) and file names built by program logic;
- `mkdir`;
- `git stash`, `git reset --hard` and `git clean` after the plan is approved, and branch switches, merges, pulls and
  rebases, which rewrite tracked files without naming them;
- the plan gate after a directory that cannot be resolved, since any relative path would match it;
- a quoted or escaped `}` in the default text of a braced use, such as `${T:-'}'}`;
- a PowerShell assignment followed by a comment on its line;
- a write target after a quoted `#` or a `<# #>` block, and a whole-tree git write followed by a comment, such as
  `git clean -fd # -n`;
- a `cd` to a variable before a nested shell body, such as `cd $D; bash -c '...'`;
- one long step of the added checks: the time limit is checked between steps, so a write through a value after a
  `cd` into a folder hundreds of levels deep can still keep the hook past the host timeout, which then allows the
  call (a watchdog in the hook is planned).

### Project health and explaining a change

`sdlc health [--json]` lists findings about process flow, quality, discipline, configuration, and delivery:

- **Flow:** long or overdue waits, inactive changes, and old deferred work.
- **Quality:** first-pass verification, common rework reasons, plan drift, open review findings, and scenarios
  without a verification row.
- **Discipline:** frequent waivers, lite changes to behaviour, forced archives, repeated approvals, repeated hook
  denials of one rule, and long test locks.
- **Configuration:** missing verification commands, enforcement off or warn, one person in every role, signing off,
  stale context packs, `sdlc doctor` problems, and a test file listed in `verify.unstable` longer than
  `health.unstable_days` (default 14). Health only reports it; a person removes the file by a config proposal.
- **Delivery:** slow releases while changes wait, a release blocked by an unfinished change, review that does not
  converge, and process work crowding out ready features. See [Process health](13-process-health.md).

Each finding has a level (`bad`, `warn`, `info`), facts, and a recommendation. There is no single score.
The command always exits 0. `/sdlc:health` explains findings and drafts chosen improvements as backlog items
(`--source-type health`). While a `bad` finding exists, the agent's session start says so in one line.
`health.degraded` and `health.recovered` go to the log and event receivers. The dashboard has a health section.

`sdlc audit` and the change dashboard compare planned decisions with what happened.
The plan includes required gates and approvals, counting `min_approvals`. The actual record shows:

- approvals, reworks, takeovers, waivers, and answers;
- the hours gates waited for a person.

For a first tour, `sdlc guide tour` walks through the calculator demo in seven steps.

`sdlc explain --change <id> [--json]` says why a change is where it is: the stage, the open gate and its reason, what it
waits for, the steps that unblock it and the latest decisions. It writes nothing.

### Events and the daily summary

`events` in `openspec/sdlc.yaml` push process events to the team's MCP servers: a gate that waits for a person, an
approval, a verification, an archive ([10.10](10-integrations.md#1010-several-projects-and-process-events),
[11.3](11-mcp-use-cases.md#pushing-events-to-a-central-server)).

- **One wait, one id.** `gate.<g>.awaiting` and `gate.<g>.overdue` get an id from `project.name` (when set), the
  change, the gate, the event and the digest the gate waits on, not from the time. Every clone of the project and CI
  send the same id for the same wait, so a receiver keeps one. Other events keep an id of their own. A gate that
  needs several approvals starts a new wait after each one: the entry carries `approvals`, the number the gate
  already holds for that digest, and from the second wait on the id includes it, so the next approver's wait is
  never dropped as a repeat.
- **A wait starts when the work is ready.** The Stop hook records `gate.<g>.awaiting` when the agent's turn ends,
  and session start records it too, so the wait no longer starts at the next sdlc command. Recording never changes
  the hook's answer, with or without `verify_before_stop`. A hook records a policy waiver in the project log only,
  never in the change's `.sdlc.yaml`.
  OpenCode has no Stop hook: there a wait starts at session start or at the next sdlc command.
- **Chat handles.** A receiver with `chat: <channel>`, for example `chat: telegram`, also gets `waitingForChat`: the
  handles on that channel of the people in `waitingFor`, from `people.<id>.chat` in `roles.yaml`
  ([Roles and separation of duties](#roles-and-separation-of-duties)). With `message`, its text mentions them. A
  receiver without `chat` never gets a handle.
- **The daily summary.** `sdlc events summary [--since <date>] [--json]` records the event `summary.daily`: the counts
  of changes done, active, waiting for people and blocked, and the changes that wait. `--since` sets the start of the
  period (default: yesterday). The summary goes to the receivers whose `on` matches `summary.*` or `summary.daily`.
  It is not in the default patterns, so a receiver opts in. A receiver with `message` gets a short text that names
  the project and the waiting changes. One summary per project and day: a second run on the same day sends nothing
  new. Run it once a day from a scheduler or a CI job.
- **What left the outbox.** `sdlc events list` and `sdlc events flush` name the events that left the outbox, which
  command delivered them and when.
- **CI delivers.** The CI configuration from `sdlc ci init` ends with `sdlc events flush`, also when a check failed
  (5.5).

```yaml
events:
  - server: telegram                  # a Telegram MCP server in mcp.servers
    tool: send_message
    on: ["gate.*", "summary.daily"]
    args: { chat_id: "${TELEGRAM_CHAT_ID}" }
    message: text
    chat: telegram                    # mention the people by their telegram handles
```

sdlc has no chat API of its own: a Telegram MCP server is a receiver like any other.

### The sdlc MCP server over HTTP

`sdlc mcp serve` gives other AI systems read tools, including `board_list`, over stdio
([10.1](10-integrations.md#101-another-ai-system-reads-the-process)).
`sdlc mcp serve --http <host:port>` serves the same tools over MCP Streamable HTTP at `/mcp`, for a client on another
machine or in another process:

```bash
export SDLC_MCP_TOKEN="<a secret of at least 16 characters>"
sdlc mcp serve --http 127.0.0.1:8765     # port 0 picks a free port; the URL is printed on stderr
```

- A bearer token is always required, on localhost too. It comes only from the environment variable
  `SDLC_MCP_TOKEN` (at least 16 characters), never from a flag. Without it the server does not start
  (`token_required`).
- A client sends `Authorization: Bearer <token>`. A request without the token, or with another one, gets 401 and
  reaches no tool.
- A browser `Origin` of another host or port is refused with 403. Only `/mcp` is served (404 otherwise), and a request
  body is at most 1 MB.
- New tools in both transports: `health`, `report` and `explain` answer what `sdlc health --json`,
  `sdlc report --format json` and `sdlc explain --json` print. There is still no decision over MCP.

Stop the server with Ctrl+C. Connecting a remote client: [11.2](11-mcp-use-cases.md#112-connecting-a-client).

### Trace a change

`sdlc trace <change> [--json]` links an active or archived change's work:

- intent and delta specs;
- tasks and commits;
- verification evidence and review findings.

It names gaps:

- a requirement without a scenario;
- a scenario without evidence;
- a task without a commit;
- a finding without a status.

A commit belongs to a task through `SDLC-Change: <id>` and `SDLC-Task: <n.m>` trailers.
`/sdlc:build` asks the agent to add them.

### See where a change's time went

`sdlc timeline <change> [--json]` shows an active or archived change over time. `trace` links work to evidence;
`timeline` shows when each part happened. It reads what sdlc already records and writes nothing:

- stages between the last approvals of the gates, for example `build-verify-review` from plan to review approval;
- waits for a person, from the moment a gate was ready to its approval, or open;
- verify runs with their result, short source fingerprint, reason and length; a killed run stays open;
- review rounds.

Spans that overlap stay overlapping. The summary gives the change's wall time and the time covered by runs and by
waits, each counted once, never a sum and never "idle" time. The JSON gives a trace id and span ids derived from
the change id, so they stay the same on every run. Changes recorded before verify runs, rounds and waits were logged
show only their stages. Agent sessions are not in the timeline yet.

### Handing tasks to executors

The tasks of an approved plan can go to executors of any type: another agent, a script or a person. The
task contract says what an executor gets and what it must return.

- `sdlc task executors [--json]` lists the executors a person named in `openspec/executors.yaml` (empty list
  without a registry). Each entry has an id, a `type` (`representative`, `board`, `market`, `mesh`), the highest
  risk it may take (`max_risk`), optional `kinds` and `capabilities`; in JSON also `hasToken` — never the hash or
  a token. The registry is a state file: only a person edits it — the hook denies an agent's write. A broken
  registry (bad id, unknown type or field, missing or bad `max_risk`, a kind that is not a change kind, a
  `token_sha256` that is not 64 lowercase hex) is refused with `executors_invalid`.
- `sdlc task executors token <id> [--json]` — a person's command — issues the executor a new token for
  `sdlc mcp serve --http`. The token is printed once; only its SHA-256 goes into `token_sha256` of that executor.
  Issuing a new token, or removing the executor, revokes the old one at once — no restart. The command is refused
  in an agent session (`agent_cannot_issue_token`, and the hook denies it), and the `executor.token_issued` log
  entry records who issued it — never the token, never the hash.
- `sdlc task export --change <id> [--task <n.m>] [--executor <id>] --json` gives one work item per open task
  (contract `sdlc.task/1`): the task, the risk, the base commit, the plan's files, the spec scenarios, the verify
  checks, the paths the executor must not touch, and where the result goes: the branch `sdlc/<change>/<task>` and
  the trailers `SDLC-Change: <id>` and `SDLC-Task: <n.m>`. Work is handed out only while the plan gate is approved
  and fresh; otherwise the command is refused with `plan_not_approved`. `--task` picks one task (`unknown_task` for
  a task the change does not have). With a registry `--executor` is required (`executor_required`; without a
  registry a passed flag gives `no_executor_registry`, an unknown id `unknown_executor`): the work goes only to an
  executor allowed for the change — risk order `low < medium < high`, the change risk at most `max_risk`, the kind
  in `kinds` when given — else `executor_not_allowed`. A refused export logs nothing; an allowed one adds
  `executor` to every item, the trailer `SDLC-Agent: <executor>/<agent>`, and a `task.exported` log entry per task.
- `sdlc task check-result --change <id> --branch <ref> [--base <ref>] --json` checks a returned branch (the base
  defaults to the merge-base of the branch and HEAD). A commit without the trailers
  (`missing_trailer`), a task the change does not have (`unknown_task`) or a forbidden path (`forbidden_path`) is a
  problem, and the command exits 1. Files outside the plan are a warning (`outside_plan`). The files come from
  the branch's diff without rename detection. A moved file counts under its old and its new path, so moving a
  locked test away is a `forbidden_path`, and the old path may be an `outside_plan` warning. Paths keep their real
  names, non-ASCII ones too. A diff that cannot be read or parsed, for example after a missing object, is the
  problem `diff_unavailable`, never an empty change. With a registry every
  commit's first `SDLC-Agent` trailer must be `<executor>/<agent>` naming an executor the change allows:
  `missing_agent`, `unknown_executor` or `executor_not_allowed` otherwise; the result gains `executors` — the
  distinct executor ids the commits name — and each check is one `task.result_checked` log entry.

If a valid result branch is absent locally, `check-result` fetches only `refs/heads/<branch>` from `origin` into
a unique `refs/sdlc/fetched/` ref. It creates no local branch and never selects a caller-supplied remote or URL.
Invalid branch names are refused before fetching. If origin is unavailable or the fetch fails, push the branch
with `git push origin <branch>` and retry. The check still requires the same commit trailers and allowed executor;
the branch suffix does not change which commits are accepted.

Both commands merge nothing and approve nothing, and anyone, an agent too, may run them. Merging the
branch, verification and review stay the usual steps of the change. The contract is published as JSON Schemas:
`schemas/contracts/task.schema.json` and `schemas/contracts/result.schema.json`.

#### The task board

Market mode opens a timed auction with `sdlc board auction --change <id> --task <n.m> [--window <s>]`.
The default window is 300 seconds. An executor bids with
`sdlc board bid --change <id> --task <n.m> --executor <id> --agent <name> --minutes <n> [--cost <n>] [--note <text>]`.
While open, the board shows `auction`, `closesAt` and the bids. On the next board command after closing,
it reserves the winner for a default dispatch lease. Set `board.market.rule` in `openspec/sdlc.yaml` to
`fastest` (default), `cheapest`, or `first`, and `window_seconds` for the default window. Ties favor higher
`max_risk`, then the earlier bid. With no bids, the task returns to open. A person or lead agent can award
early or reassign with `sdlc board award --change <id> --task <n.m> --executor <id>`.

Claim, heartbeat, release, submit, and bid accept `--request <key>` for peer retries.
The key has 8–128 characters and may contain:

- letters and digits;
- `.`, `_`, `:`, or `-`.

A repeated key and identical arguments return the stored answer for
24 hours without a second state change or log entry; different arguments yield `request_conflict`.
The same write tools take `request` over MCP, and executor tokens can call `board_bid`. MCP accepts JSON numbers
or numeric strings for `board_claim.lease`, `board_bid.minutes`, and `board_bid.cost`, with the same CLI ranges.
MCP does not expose auction, award, or dispatch.

Placement: `sdlc board dispatch --change <id> --task <n.m> --executor <id> [--lease <s>] [--json]`
reserves one open task for an executor. The lease defaults to 900 seconds (range 1-86400). `board list` shows
`dispatched`, its executor and `expiresAt`. Only that executor can claim before expiry; expiry returns the task
to the pool and logs `task.dispatch_expired` once. Dispatch logs `task.dispatched`.

Every caller, stdio included, gets the read tools `board_list` and `task_export`. Over HTTP, an executor token adds
`board_claim`, `board_heartbeat`, `board_release`, `board_submit` and `board_bid`; accepted plugins add their
`<plugin>__<tool>` tools. The executor comes from the token, and
claim management checks that the claim belongs to it. A foreign claim id is `claim_unknown`. Calls are scoped
to the token's project. No MCP tool dispatches or makes a gate decision.

The open tasks of every active change whose plan gate is open sit on a board that the agents of the
registry's executors claim from, each claim under a lease. The board is `openspec/.sdlc/board.json`
(`{version: 1, claims, dispatches}`) — a state file, git-ignored through `openspec/.sdlc/.gitignore` next to the log's
`.gitattributes`, and off-limits to agents (the hook's `boardIntegrity` deny; it also lands in every work item's
`forbidden`). The committed trail is `openspec/.sdlc/log.jsonl`. Anyone may run the board commands, an agent too —
they decide no gate and approve nothing:

- `sdlc board list [--change <id>] --json` shows every task with `status` `open` | `dispatched` |
  `claimed` | `submitted`
  (and for a claim its executor, agent and lease end). A done task is never listed; the claim id never is either.
- `sdlc board claim --change <id> --task <n.m> --executor <id> --agent <name> [--lease <s>]` returns the work item
  of `task export` with `SDLC-Agent: <executor>/<agent>` filled in, plus a claim id — a random secret: whoever
  holds it may heartbeat, release or submit. The lease is 900 s by default, an integer 1–86400 (`invalid_lease`).
  The refusals of `task export` apply (`no_executor_registry`, `unknown_executor`, `executor_not_allowed`,
  `plan_not_approved`, `unknown_task`), plus `invalid_agent`, `task_done`, `task_claimed` (the message names the
  holder and the lease end) and `task_submitted`. One `task.claimed` log entry.
- `sdlc board heartbeat --claim <id>` pushes the lease end out by the claim's own lease; `claim_unknown`,
  `claim_expired`. It writes no log entry — heartbeats are too frequent to log.
- `sdlc board release --claim <id> [--note <text>]` opens the task again; one `task.released` entry (the note as
  detail).
- `sdlc board submit --claim <id> --branch <ref> [--base <ref>]` runs the `check-result` of above and, in
  addition, wants every commit's `SDLC-Agent` executor to be the claim's (`wrong_executor`). A pass closes the
  claim (`task.submitted` with branch and head sha, exit 0); a fail exits 1 with the problems and keeps the claim
  held. A rename, a non-ASCII path or an unreadable diff is refused the same way. It changes no `.sdlc.yaml` and
  approves nothing.
- `--expected-head <sha>` (MCP: `expected_head`) binds the submission to the commit the caller inspected. If the
  branch head is another commit, the submission is refused with `candidate_head_mismatch` and the claim stays held.
  A value that is not a full lower-case SHA is refused with `invalid_expected_head`. The head compared, and the
  one the claim records, is the commit git resolves for the branch, never an id read from commit messages.
- `sdlc board reopen --change <id> --task <n.m> --reason <text> [--escalate] [--json]` reopens a submitted
  claim. A blank reason is refused (`reason_required`); an unknown task or one without a submitted claim is
  `unknown_task` or `task_not_submitted`. The board shows the number of earlier attempts and the last reason;
  the next claim's work item includes `previousAttempts` in order, with each submitted branch and its head SHA
  when recorded. The first claim uses `sdlc/<change>/<task>`; claim n uses `sdlc/<change>/<task>-<n>`, including
  claims after release or expiry. Older board files without a head remain readable. With `--escalate`, the rejected
  executor joins `excluded` and cannot claim that task again (`executor_excluded`). The log records
  `task.reopened` with the reason and, for escalation, `task.escalated`. Anyone, including an agent, may reopen a
  result. Verification and review still decide the change's gates.

There is no expiry timer: board lease commands first drop held claims whose lease ran out and log one
`task.lease_expired` per dropped claim — exactly once per claim. Writes are exclusive across processes:
`openspec/.sdlc/board.lock` (also a state file) serializes them, so two agents cannot claim the same task. A lock left
by a dead or provably different process is reclaimed by the next writer, an abandoned partial lock after 120 seconds;
a live or unverifiable owner is never taken over by age. `sdlc doctor` names a stuck lock, and a person runs
`sdlc board recover --expect-owner sha256:<64-hex>` (refused to agents and over MCP). A broken `board.json` is
`board_invalid`, never silently reset. Who splits the work, retries or races executors
stays outside sdlc.

When unticked tasks already have commits in HEAD with matching `SDLC-Change` and `SDLC-Task` trailers,
`sdlc next` names them and asks you to mark them done in `tasks.md`. `sdlc board list` also warns when
`openspec/.sdlc/log.jsonl` has uncommitted entries; commit the board trail before pulling.

Queued `gate.<g>.awaiting` and `gate.<g>.overdue` notifications are discarded when the change no longer waits
for that gate and artifact digest. `sdlc events list` hides these ended waits. Reading commands keep missing
local queue and board ignore rules in Git's local `info/exclude`, leaving tracked `.gitignore` files untouched.

### Roles and separation of duties

With `openspec/roles.yaml`, approvals are tied to people in git. The rules require:

- an approver email belonging to a person with an accepted role;
- a different person from the code author for review and release;
- different people at listed gate pairs and any per-person limit.

`sdlc roles who <gate> --change <id>` shows the roles needed for that risk and who may approve.
Text omits people refused only for lacking a role. Without `--change`, it lists every role.
The `Next:` hint and workflows name eligible people. `gates.<g>.min_approvals: N` waits for N different people;
one person's repeated approval replaces only their own. With `signing: warn | required`,
`sdlc approvals verify` checks for a commit signed by each approver.
See [roles and signed approvals](08-roles-and-signing.md).

The file also decides who takes team decisions. `sdlc team accept` (including `--skill` and `--pack`)
needs the `maintainer` role. `sdlc backlog move`, `sdlc backlog drop`, `sdlc mandate grant` and
`sdlc mandate revoke` need `product-owner`.
A person without the role gets `missing_role` and a list of eligible people. Without the file, any person may run
these commands; an agent cannot. `sdlc team list` shows "a newer draft waits" (JSON `newerDraft: true`)
when a draft in `docs/agents/drafts/` differs from the accepted role.

A person in `roles.yaml` may list chat handles, one per channel:

```yaml
people:
  alice:
    name: Alice
    emails: [alice@corp.example]
    chat: { telegram: "@alice_tg", slack: U0ALICE }
```

A handle must be a non-empty string; anything else makes `roles.yaml` invalid (`sdlc roles check`). Only an event
receiver with `chat:` naming that channel gets the handles
([Events and the daily summary](#events-and-the-daily-summary)).

> [!IMPORTANT]
> Take decisions in your own terminal. In OpenCode and Claude Code, `!` runs in the agent's shell.

`!sdlc approve …` is refused like the agent's own attempt. An agent can also run custom commands.
The refusal gives the exact command to run in your terminal.

### Import BMAD planning

Run `sdlc import bmad <path> --change <id> [--dry-run]` on BMAD PRD, SPEC and architecture spine artifacts. The importer
keeps source copies under `sources/bmad/` and maps PRD vision to `intent.md`, SPEC purpose to `proposal.md`,
capabilities or PRD requirements to `specs/`, architecture decisions to `design.md`, and deferred bullets to
`openspec/deferred-work.md`. A dry run lists the files in text; use `--json` for JSON. Nothing is approved by the
import. Review the output and run `sdlc validate --change <id>`.

### BMAD epics and tickets into the backlog

Run `sdlc import bmad <path> --to-backlog [--dry-run]` to load BMAD into `openspec/backlog.md` instead of a change.
Supply exactly one of `--change` or `--to-backlog`. From `tickets.toml` / `bmad-ticket` output: each epic becomes a
backlog epic, each entry an item (`story` → `feature`, `bug` → `bugfix`, `spike` → `chore`); acceptance comes from the
story's criteria when present, otherwise `verify`; `after` becomes `Depends on`. From a PRD or SPEC without tickets: one
epic named after the document, requirements as items. A dry run lists epics, items and warnings in text; use `--json`
for JSON. Repeating an import skips matching BMAD sources and reports `Already imported: …` (JSON `skipped`). An
imported epic may record `Source: bmad <folder>#<key>` below its `Goal:` line; older backlog files remain valid. Nothing
is started or approved by the import.

## 5.4. Configuring `openspec/sdlc.yaml`

Use this example to find the settings for gates, verification, integrations, and reporting.

```yaml
version: 1
schema: sdlc                  # schema for sdlc new
cli: sdlc                     # or "npx --no-install sdlc"; see the launcher rule below
locale: <code>                # optional: language for people (default: the system locale, else en)
tools: [claude, opencode]   # also: cursor, codex, qwen, gigacode
delivery: both                # both | skills | commands (sdlc init --delivery)
statusline: false             # true: the Claude Code status line (sdlc init --statusline)
project: { name: claims }     # optional: the project's name in events and in sdlc mcp serve --project
gates:
  intent:  { required: true,  approvers: [product-owner] }
  spec:    { required: true,  approvers: [product-owner], high_risk_approvers: [tech-lead] }
  plan:    { required: true,  approvers: [engineer],      high_risk_approvers: [tech-lead] }
  review:  { required: true,  approvers: [code-owner], min_approvals: 2 }   # two different people (default 1)
  # spec:  { auto_waive: { kinds: [docs], tracks: [lite] } }   # kind OR track; lite waives all lite changes
  # spec:  { judge: { run: node tools/judge.mjs, rubric: docs/rubrics/spec.md } }   # a judge before the person (0.20.0)
  # plan:  { overdue_hours: 24 }   # a wait longer than this raises gate.plan.overdue (unset: never overdue)
  release: { required: false, approvers: [release-manager] }
  verify:  { required: true }
  qa:      { required: false, approvers: [qa] }   # true: the qa role accepts the evidence before review (0.18.0)
roles:                        # optional: who may approve for a role (openspec/roles.yaml replaces this)
  product-owner: [anna@example.com]
  code-owner: [lead@example.com, dev2@example.com]
verify:
  commands:
    - { name: build, run: npm run build }
    - { name: test,  run: npm test }
    - { name: lint,  run: npm run lint, required: false }
  mcp:                        # gate checks the CLI calls on an MCP server (chapter 10.3)
    - { name: ci-green, server: build, tool: pipeline_status, args: { ref: "${HEAD}" }, expect: { status: success } }
  timeout_seconds: 900
  output_lines: 40
  require_behaviour: false    # true: the gate also needs the behavioural table, one row per scenario (0.18.0)
  reuse: false                # true: record another change's passing run on the same tree instead of running the checks
  unstable:                   # known unstable test files, passed in SDLC_UNSTABLE_TESTS (a list of file, item, since)
    - { file: test/slow.test.ts, item: B12, since: 2026-11-01 }
review:
  policy: REVIEW.md
  passes: [bugs, security, compliance]
  lenses: [adversarial, edge-cases, verification-gaps]
  require_lens_coverage: true # sdlc init writes true; without the key, missing coverage only warns
  base: main                  # base for the diff (default: origin/HEAD)
  block_on: [important]
release:
  # default: deploy, kubectl, terraform and helm commands that name prod or production
  commands: ['\bdeploy\b.*\bprod(uction)?\b']   # regexes for the agent's production commands
enforcement:
  mode: warn                  # off | warn | block
  require_approved_plan: true
  exempt_paths: ['openspec/**', '**/*.md', '.claude/**', '.opencode/**']
  protected_paths: ['src/generated/**', 'db/migrations/**']
  secret_allow: ['test/fixtures/**']   # paths where test data may hold real-looking keys (chapter 10.6)
  test_paths: ['**/*.test.*', '**/tests/**']
  forbid_agent_approvals: true
  session_context: true
  verify_before_stop: false
license:
  type: community             # community | commercial (changed with sdlc license set)
  # agreement: ACME-2026-001  # for commercial
  # licensee: Acme Corp
stages:                       # what each stage uses (chapter 10.5); MCP servers come from mcp.servers.*.stages
  design: { skills: [architecture-review], agents: [sdlc-researcher] }
  build:  { skills: [test-driven-development], simplify: true }   # false: no sdlc-simplifier step (0.17.0)
mcp:                          # chapter 10
  serve: true                 # register `sdlc mcp serve` for the tools (sdlc init --mcp)
  servers:                    # the team's MCP servers, laid out into every tool's MCP configuration
    build: { type: stdio, command: [npx, -y, corp-build-mcp], env: { CI_TOKEN: "${CI_TOKEN}" }, stages: [build, test] }
    jira:  { type: http, url: https://mcp.corp.example/jira, headers: { Authorization: "Bearer ${JIRA_TOKEN}" }, stages: [plan, deploy] }
issues: { server: github, repo: acme/claims }   # GitHub Issues through a server of mcp.servers (0.19.0)
context:
  sources:                    # packs from the knowledge server, written by sdlc context pull (0.19.0)
    - { name: glossary, server: kb, resource: "kb://glossary", stages: [design], owner: docs-team, fresh_days: 30 }
questions: { required: true } # a person answers open questions before intent/spec approval (sdlc answer)
design: { debate: false }     # the debate lens; debate_sides: [simplicity and speed, robustness and safety]
rework: { max_cycles: 3 }     # also reasons: the categories of sdlc rework --reason (the defaults are in 5.3)
loops: { review_rounds: 3 }   # budgets: review_rounds, verify_runs, verify_minutes; health: repeat_runs 3, round_warn 3
team: { registry: team-roles } # the server of mcp.servers the roles and skills come from (chapter 12)
packs:                        # from git or npm; pin a commit or an exact version for workflows and checks (12.5)
  - { name: corp, git: https://git.corp.example/sdlc-pack.git, ref: 0123456789abcdef0123456789abcdef01234567 }
health:                       # thresholds of sdlc health; every key has a default
  wait_hours: 48              # also: window_days 90, stalled_days 14, deferred_days 30, first_pass_rate 0.5,
  rework_share: 0.5           #  waiver_share 0.3, reapprovals 3, rejections 2, denials 5, lock_days 7, unstable_days 14
log:
  enabled: true               # log in openspec/.sdlc/log.jsonl
  hook_decisions: true        # queue hook denials and warnings locally until the next log write
```

Two values go into the commands sdlc suggests, so they have a fixed shape:
- `cli` ends with the program: `sdlc`, `sdlc.js`, or a path ending in `/sdlc` or `/sdlc.js`. The program appears
  once. Words are separated by single spaces. Words after the program are refused, because they would ride along in
  every command. The first word is the program itself, alone, or exactly `npx`, `pnpm`, `yarn`, `bunx` or `node`.
  Only these options may stand between the launcher and the program: `--no-install`, `-y`, `--yes` and `--offline`
  after `npx`, and `exec` after `pnpm` or `yarn`. So `npx --no-install sdlc`, `pnpm exec sdlc` and
  `node C:/tools/sdlc.js` load. `true sdlc`, `npm exec sdlc`, `npx.cmd sdlc`, `node --version sdlc`, `pnpm dlx sdlc`
  and a launcher given by its path, such as `C:/nodejs/node ./bin/sdlc.js`, are refused. An option that runs no
  program would turn every hook into a silent allow. The refusal names the field and ends with "then run
  `sdlc update`".
- Hook commands written earlier from a value that is now refused keep running, because `true sdlc ...` never reaches
  sdlc. Set an accepted `cli` and run `sdlc update`, which rewrites every hook command. Until then `sdlc doctor` fails
  on the config and names the refused value.
- Role names in `roles:`, `approvers` and `high_risk_approvers` are plain tokens. A name starts with a letter and
  goes on with letters, digits and the signs `.` `_` `-`.

### Decisions and optional gates

The hook decision queue is `openspec/.sdlc/hook-log.jsonl`. Git ignores this local file, so denials do not dirty the
working copy. `sdlc log`, `sdlc health`, audit, reports and the dashboard read queued decisions immediately. The next
CLI command that writes the shared log moves them into `openspec/.sdlc/log.jsonl` in order. Set
`log.hook_decisions: false` to disable decision logging.

`sdlc validate --all` is safe to run in CI while a change is still at intent. It requires delta specs only for a
full-track change whose spec gate applies and whose intent is decided or proposal/spec artifacts exist. At that point
missing deltas fail validation; `sdlc approve spec` still refuses them.

The build workflow runs the `sdlc-simplifier` subagent after the last task and before `sdlc verify`.
You do not need to list it in `stages.build.agents`. `stages.build.simplify: false` turns this step off. Only the
build stage takes `simplify`; under another stage it is a configuration error. Run `sdlc update` to add the step to
an existing project.

`gates.qa: { required: true }` adds a `qa` gate between verify and review (default `required: false`,
`approvers: [qa]`). After verification passes, a person with the `qa` role accepts the evidence with
`sdlc approve qa --change <id>`; the review gate waits for it. The approval covers `verification.md` and the recorded
verify run, so a new `sdlc verify` makes it stale and `sdlc next` asks for it again.
`sdlc reject qa --change <id> --note "…"` sends the change back to the agent to fix and verify again. When the gate is
not required, it does not appear. An agent can never approve it.

`verify.require_behaviour: true` (default `false`) makes the verify gate also need the behavioural table
of `verification.md`: one row per spec scenario, as `sdlc verify --check --strict` checks it. Without the rows the
gate is not satisfied, its reason names the uncovered scenarios, and `sdlc next` asks the agent to fill the table.

`verify.reuse: true` (default `false`) lets `sdlc verify` record a passing run of another change instead of running
the checks. It does so only on the same code tree. Every configured check must have passed there with the same
command, timeout and unstable list, and that change's log must confirm the run. No check runs, so enabling it is a
weakening, and `sdlc config propose` warns about it. `sdlc verify --no-reuse` always runs the checks.
`--only` and `--failed` never reuse. A reused run is not counted as a run in summaries and metrics.
Reuse trusts the source change's log. With `enforcement.mode: off` an agent could plant a record and its log entry,
but that mode already lets an agent write any record. An older sdlc refuses the key as invalid configuration.

`issues: { server, repo }` links the backlog to GitHub Issues through the team's GitHub MCP server:
`server` is a name in `mcp.servers`, and `repo` is `owner/name`. sdlc holds no token; the server has it. See
[Backlog and epics](#backlog-and-epics).

### Context sources

`context.sources` lists the context packs that come from the team's knowledge server. Each source has a
`name` (a plain file name), a `server` (a name in `mcp.servers`), a `resource` or a `tool` with optional `args`, the
`stages`, the `owner` and an optional `fresh_days`. `sdlc context pull [--name <name>] [--json]` reads each source
(an MCP resource, or the text a tool answers) and writes `docs/context/<name>.md` with the usual header: `owner`,
`source: mcp:<server> <resource or tool>`, `updated:` today, `fresh_days` and `stages`. JSON lists `pulled` and
`failed`. A source that fails is listed under `failed` (exit code 1), and its file stays as it was. A name that is not
a plain file name, or a server that is not in `mcp.servers`, is a configuration error, and nothing is written. The
packs stay in git and go through review like any file, and `sdlc instructions` stays offline: it reads the files, not
the server. See [10.8](10-integrations.md#108-team-knowledge-at-the-right-stage).

Project context and rules for artifacts are set in the same place as in OpenSpec: `openspec/config.yaml` → `context:`
and `rules.<artifact>`. They are included in the instructions for intent, proposal, specs, design, plan and tasks.

## 5.5. CI and headless mode

Use these commands when a job needs to check a project without prompts.

```bash
sdlc validate --all --json            # deltas + cross-change overlaps
sdlc status --json                    # stages and gates of all changes
sdlc review check --change <id>       # exit 1 if important findings are open
sdlc audit --json                     # playbook metrics (lead times, first-pass, waits on people, rework reasons)
sdlc log --json                       # project log with the sdlc version and license of each entry
sdlc approvals verify --mode required # every approval in a commit signed by the approver (roles.yaml)
sdlc ci init --provider github        # a person: CI that runs validate and approvals verify (or --provider gitlab)
sdlc events flush                     # deliver the queued events now (the job from sdlc ci init ends with it)
```

Use `sdlc log --event hook.warned --json` to inspect warnings before switching enforcement to block.
`--event` accepts `*` as any text, for example `hook.*` or `gate.*.approved`.
`sdlc log --since <date>` filters by date; both filters work with `--change` and `--limit`.
CLI log entries made in an agent session include an optional `agent` name alongside the person's git identity in `by`.
`sdlc audit --change <id> --json` gives each approver's wait in `metrics.approverWaits`: per gate, a list of
`{ approvals, seconds }`, from the wait recorded with that many approvals to the next approval. `metrics.waits` per
gate stays as before. Waits recorded before this version count as `approvals: 0`.
`sdlc audit --json` includes `agentEvents: { agent, total, byAgent }` counted from the log in the audited period;
`agentCommits` remains the separate count of commits with an `SDLC-Agent` trailer.
In JSON, `total` counts the filtered entries.

For `claude -p`, allow the required tools in advance: `--allowedTools "Bash(sdlc *),Read,Write,Edit"`. In CI, it is
convenient to add `sdlc status --markdown` to the PR description.

A person writes the CI configuration with `sdlc ci init --provider github|gitlab [--check <server>]
[--force]`. GitHub gets `.github/workflows/sdlc.yml`; GitLab gets `.gitlab/sdlc.yml` and, when there is none, a
`.gitlab-ci.yml` that includes it. The job runs `sdlc validate --all` and `sdlc approvals verify` on a full clone.
With `signing: off`, the approval step checks no signatures; the generated CI files say so beside the step.
An existing file is kept; `--force` rewrites it. `--check <server>` adds a `ci-green` check to `verify.mcp`. The
command is refused in an agent session. See chapter 10.3.

The job ends with `sdlc events flush`, also when a check failed (`if: always()` on GitHub,
`after_script` on GitLab), so the events queued in CI reach the receivers. An existing file keeps its old job until
`sdlc ci init --force` rewrites it.

## 5.6. Keeping the dashboard current

Watch the dashboard while the project changes, or build it on a schedule.

`sdlc dashboard --watch [--out <file>] [--serve <host:port>] [--debounce <ms>] [--min-interval <ms>]`
builds the page, then rebuilds it when `openspec/` changes. The default output is
`reports/dashboard.html`. With `--serve`, it serves the page with auto-refresh; port 0 selects a free port.
Stop it with Ctrl+C. `scripts/examples/dashboard-watch.mjs` is available for Windows Task Scheduler setups.
See [the demo and automation](09-demo-and-automation.md).

When `openspec/executors.yaml` exists, the dashboard shows a task board grouped by change. It includes:

- each task's status, executor, agent, lease end, attempts, and last reopening reason;
- claimed and submitted counts per executor.
`sdlc report --format json` includes the same read-only snapshot as `board`; Markdown reports include a short table.
An expired lease appears open without changing the board file or log. A broken board file shows a warning.

## 5.7. Updating and uninstalling

Regenerate integrations after an upgrade, or remove the generated agent files and hooks.

```bash
npm install -g https://github.com/marin-ai-tech/sdlc/releases/latest/download/sdlc.tgz   # the latest release
sdlc update                             # regenerate files (manually edited ones are kept; --force overwrites them)
sdlc update --tools claude              # change the set of agents
sdlc update --dry-run                   # show what would change; write nothing
sdlc uninstall                          # remove agent files and hooks; openspec/ remains
```

## 5.8. Reference

Use these tables to look up CLI commands and generated files.

### CLI

| Command | Purpose |
|---|---|
| `sdlc init [path] [--statusline] [--mcp] [--layout <mode>] [--worktree <path>] [--git-init]` / `update` / `uninstall` | set up, regenerate, remove integrations (planning data is never touched); `--statusline` opts in the Claude Code status line; `--mcp` registers sdlc as an MCP server; `--layout` makes the project AI-ready (in place or in a new worktree); in an agent session they never weaken the guard, and `uninstall` is human-only |
| `sdlc new <id> [--kind --risk --track --source-type --source-ref --skip-specs]` | start a change (an OpenSpec change folder + `.sdlc.yaml`) |
| `sdlc explore <slug> \| list` | create or list optional research notes before intent |
| `sdlc track set <full\|lite> --change <id> [--note <text>]` | human confirmation of the suggested track before plan approval |
| `sdlc defer add \| list \| close` | manage the deferred-work registry |
| `sdlc drop <id> --note <t>` | drop a change that will not be finished (human-only) |
| `sdlc config propose \| show \| apply \| dismiss` | propose a settings or roles change for a person; `apply` and `dismiss` are human-only |
| `sdlc board list \| dispatch \| claim \| heartbeat \| release \| submit \| auction \| bid \| award \| reopen \| recover` | the task board for executors; `recover --expect-owner <digest>` is a person's recovery of a stopped board writer |
| `sdlc plugins list \| inspect \| accept \| revoke \| recover` / `sdlc <plugin> <operation>` | runtime plugins ([plugins](33-plugins.md)); accept, revoke and recover are human-only |
| `sdlc backlog add \| epic add \| epic edit \| list \| next \| edit \| start \| move \| drop \| done` | manage planned changes in `openspec/backlog.md` (order = priority; `move`/`drop` are human-only) |
| `sdlc backlog import --issues [--json]` | add one backlog item per open GitHub issue that is not linked yet (`issues` in `sdlc.yaml`) |
| `sdlc triage intake [--json]` | add one alert (JSON on stdin) as a backlog item; the same alert again adds nothing |
| `sdlc import bmad <path> (--change <id> \| --to-backlog) [--dry-run]` | import BMAD planning into an unapproved change, or epics/tickets (or a PRD/SPEC) into the backlog |
| `sdlc status [--change] [--markdown] [--json]` / `sdlc next` | stages, gates, approvals, evidence, who acts next (with `--change`, a stage stepper and task bar); with no active change, the next ready backlog item |
| `sdlc guide [topic[#section]] [--json]` | how sdlc works: short articles (in several languages) the guide workflow answers from; `denials#<rule>` explains a hook denial |
| `sdlc next --me [--no-branches] [--json]` / `sdlc approve <gate> --change <id> --preview` | what waits for me, with the commands; what I am about to approve (writes nothing) |
| `sdlc gate read <gate> --change <id> --json` | normalized artifact texts and their digest from one evaluation, without writes |
| `sdlc help [topic] [--json]` | catalog of workflows and CLI commands with who runs them (agent or person) |
| `sdlc statusline` | one-line Claude Code status (change · stage · who acts); reads JSON on stdin |
| `sdlc layout check [--json]` / `scaffold [--dry-run] [--json]` / `adapt [--dry-run] [--json]` / `convert [--apply] [--json]` | check layout readiness, create missing documents, map existing paths, or plan and apply conversion |
| `sdlc rework <gate> --change <id> --reason <r> --note <t> [--reset]` | send a change back to a gate's stage with a reason; later approvals stop counting; `--reset` restores the planned files from the gate checkpoint (human-only) |
| `sdlc takeover` / `release-control --change <id> --note <t>` | take a change from the agent and hand it back with a note (human-only) |
| `sdlc team sync \| list \| check [--json]` / `team accept <role> \| --skill <id> \| --pack <name>` | the agent team: drafts from the registry, packs and built-ins; roles and their status; vetted skills; a person accepts a role, a skill with scripts, or the lenses, workflows and checks of a pack |
| `sdlc events list \| flush \| summary [--json]` | process events waiting for delivery to the team's server; deliver them now; record and send the daily summary (once a day) |
| `sdlc release check --change <id> [--json]` | run the release gate's MCP checks without approving |
| `sdlc mcp serve [--http <host:port>] [--project <path>]` / `sdlc mcp check [--json] [--strict] [--args]` | sdlc as an MCP server over stdio (`init --mcp` registers it) or over HTTP with the token `SDLC_MCP_TOKEN`: the read tools, and the board tools for a client with an executor's token; connect to the registry servers and list their tools |
| `sdlc context pull [--name <name>] [--json]` | write context packs from the team's knowledge server into `docs/context/` |
| `sdlc task export --change <id> [--task <n.m>] --json` / `sdlc task check-result --change <id> --branch <ref> --json` | the task contract: the open tasks of an approved plan as work items; check a returned branch (both read-only) |
| `sdlc judge --gate <gate> --change <id> [--json]` | run the gate's judge and record its verdict (anyone, an agent too) |
| `sdlc ci init --provider github\|gitlab [--check <server>] [--force]` | write a CI configuration that runs `validate --all`, `approvals verify` and `events flush` (human-only) |
| `sdlc inbox list [--json]` / `inbox done <id>` | MCP check results from runs outside an agent session, for the agent |
| `sdlc review suggest --change <id> [--json]` | propose a reviewer: roles, CODEOWNERS owners first, fewer open reviews, never an author |
| `sdlc trace <change> [--json]` | from intent to evidence: requirements, scenarios, tasks, commits (trailers `SDLC-Change`, `SDLC-Task`), verification and review findings, with the gaps |
| `sdlc timeline <change> [--json]` | the change over time: stages, waits for people, verify runs and review rounds; overlap is never summed |
| `sdlc adopt [--apply] [--json]` | draft verify commands, protected paths and `roles.yaml` for an existing project; `--apply` writes them (human-only) |
| `sdlc report [--format md\|json\|html] [--since] [--change] [--out]` / `sdlc dashboard [--since] [--change] [--out] [--watch [--serve <host:port>]]` | progress report and self-contained HTML dashboard (`--watch` rebuilds it when `openspec/` changes) |
| `sdlc instructions <artifact> --change <id> --json` | artifact instructions (from OpenSpec for planning artifacts; from the harness for verification, review, release) |
| `sdlc approve \| reject \| waive <gate> --change <id> [--as <role>] [--note]` | human gate decisions (with `openspec/roles.yaml`: the person, the role and separation of duties are checked) |
| `sdlc roles check [--change] \| who <gate> --change <id> \| migrate` | who holds which role and who may approve a gate; `migrate` (human-only) moves `roles:` from `sdlc.yaml` into `roles.yaml` |
| `sdlc approvals verify [--mode off\|warn\|required]` | check that every approval arrived in a commit signed by the approver, and `roles.yaml` changes by a maintainer |
| `sdlc verify [--list] [--check] [--only] [--failed] [--no-reuse]` | run checks, record evidence, rerun only failed checks, check scenario coverage |
| `sdlc review context \| check` | diff, policy and plan drift; open blocking findings |
| `sdlc tests lock \| unlock` | bug-fix protocol (unlocking is human-only) |
| `sdlc validate [--all]` | `openspec validate --strict`, delta target checks, overlaps |
| `sdlc archive <id> --yes` | re-check gates, then `openspec archive` (delta merge) |
| `sdlc audit [--change]` | audit trail and metrics |
| `sdlc health [--since <date> \| --days <n>]` | project health findings with facts and recommendations |
| `sdlc explain --change <id>` | why a change is where it is and what unblocks it |
| `sdlc answer <n> --change <id> --text "…"` | a person answers an open question (human-only); `--list` shows them |
| `sdlc guide tour [step]` | a walkthrough of the calculator demo for newcomers |
| `sdlc audit --export <dir> [--since <date>]` | the evidence bundle for auditors |
| `sdlc changelog [--change <id> \| --since <date>]` | release notes from the delta specs |
| `sdlc log [--change] [--event] [--since] [--limit]` | project log, with the sdlc version and license of each entry |
| `sdlc license` / `sdlc license set community \| commercial --agreement <id> [--licensee]` | show or record the license the project uses sdlc under (setting it is human-only) |
| `sdlc doctor [--fix]` | installation health, including whether the declared license fits the project; `--fix` repairs only what sdlc owns |
| `sdlc hook <event>` | policy dispatcher used by the hooks and the plugin |
| `sdlc plugin build [dir] --marketplace` | render the Claude Code plugin |
| `sdlc openspec <args>` | run the bundled OpenSpec CLI |

Every command except `statusline`, `dashboard`, `mcp serve`, `hook` and the `openspec` pass-through supports `--json`
and returns OpenSpec-style diagnostics (`{severity, code, message, fix}`) on failure.

### What gets generated

| | Claude Code | OpenCode |
|---|---|---|
| Workflows | `.claude/skills/sdlc-<id>/SKILL.md` + `.claude/commands/sdlc/<id>.md` | `.opencode/commands/sdlc-<id>.md` |
| Skills | `.claude/skills/` | read from `.claude/skills/` (written to `.opencode/skills/` only for OpenCode-only projects, to avoid duplicate names) |
| Subagents | `.claude/agents/sdlc-{verifier,reviewer,researcher,simplifier,health,advocate}.md` | `.opencode/agents/sdlc-*.md` (`mode: subagent`, `permission` map) |
| Guardrails | hooks merged into `.claude/settings.json` | `.opencode/plugins/sdlc.js` |

OpenCode's `permission` map gives read-only agents `edit: deny`, `bash: allow`, and `webfetch: deny`.
An ordinary file write through bash is not refused; the sdlc plugin checks writes that matter.

Cursor, Codex CLI, Qwen Code and GigaCode get the same workflows and subagents in their own folders, with their own
hooks and rules: see [Cursor](15-cursor.md), [Codex CLI](16-codex.md) and
[Qwen Code and GigaCode](17-qwen-gigacode.md).

The workflows are 19 short skills (with `team.mode: solo`, init adds the five `sdlc-role-*` role skills):

- `config`, `help`, `guide`, `next`, `status`, `health`, `adopt`;
- `team`, `backlog`, `explore`, `intent`, `spec`, `plan`;
- `build`, `verify`, `review`, `release`, `archive`, `triage`.

They pull state, templates and
instructions from the CLI at run time (`sdlc status|next|instructions --json`). Generated files are tracked in
`openspec/.sdlc/manifest.json`, so `sdlc update` never overwrites a file you edited unless you pass `--force`.

### Version and license records

Everything sdlc writes records the sdlc version and the license the project uses sdlc under (`license` in
`openspec/sdlc.yaml`):

| Where | What |
|---|---|
| `openspec/.sdlc/log.jsonl` | append-only project log: setup, gate decisions, verification runs, archives, license changes and hook denials, one JSON line each with `sdlc` and `license` (commit it; `merge=union` keeps branches mergeable). Shell command text is never logged. `sdlc log` prints it. |
| `.sdlc.yaml` of each change | `harness: {sdlc, license}` plus `sdlc`/`license` on every history event, approval, rejection, waiver and verification record |
| change artifacts | one line `<!-- sdlc-provenance: sdlc <version> \| license: <license> \| <url> -->` at the end of the top-level markdown artifacts, written at approval, verification and archive. It is excluded from gate digests, so it never makes an approval stale. Delta specs are never stamped, because their text is merged into the living specs. |
| `verification.md` | a `Harness` line in the evidence block |
| generated agent files | a notice with the version, the license in use and the `Required Notice` (skills, commands, subagents, the OpenCode plugin, `schema.yaml`; not the artifact templates) |
| `sdlc status --markdown`, `--json` outputs | a footer line or a `harness` object |

### Language

The locale sets the language of the output you read:

- help, `Next:` hints, and `status`;
- the init wizard and hook reasons;
- reports and the dashboard.

sdlc checks these settings in order:

1. `--locale <code>` on the command;
1. `SDLC_LOCALE`;
1. `locale:` in `openspec/sdlc.yaml`;
1. system locale (`LC_ALL`, `LC_MESSAGES`, `LANG`, or the OS).

Without a translation, the text is English. Translations ship with sdlc.
JSON output, the project log, and change records are always English, so agents and CI read the same thing everywhere.

### Development

```bash
npm install            # uses --legacy-peer-deps via .npmrc
npm run compile        # dist/ is build output (not in git); npm install in a clone builds it via prepare
npm test               # compiles, then runs unit + end-to-end tests (real OpenSpec CLI)
node bin/sdlc.js --help
node bin/sdlc.js plugin build plugin --marketplace   # regenerate the committed plugin
```

The published release tarball includes `dist/` and omits `prepare`, so installing it does not run a build.

## 📚 Terms

The [glossary](glossary.md) explains [change](glossary.md), [gate](glossary.md),
[evidence](glossary.md), [rework](glossary.md), and [waiver](glossary.md).

## 📚 See also

- [OpenSpec analysis](01-openspec-analysis.md) — understand delta specs and living specs.
- [Architecture](04-architecture.md) — see how guards and hooks enforce decisions.
- [Roles and signed approvals](08-roles-and-signing.md) — assign gate decisions to people.
- [Process health](13-process-health.md) — interpret findings and improve the workflow.
