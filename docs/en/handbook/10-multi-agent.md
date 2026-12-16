# 10. One project, several agent tools

Most of this handbook uses Claude Code. This chapter helps Steven set up a project for six agent tools.
You will see where each tool keeps its files, how to call workflows and what its hooks can enforce.
The team shares one process across the tools.

## On this page

The chapter has eight sections. Choose the one that matches your next task.

- [10.1 Six tools, one process](#s10-1)
- [10.2 What the hooks hold in each tool](#s10-2)
- [10.3 Trust, failures and the limits of each tool](#s10-3)
- [10.4 Agent markers and the SDLC-Agent trailer](#s10-4)
- [10.5 One MCP registry for every tool](#s10-5)
- [10.6 A mixed team at Northwind](#s10-6)
- [10.7 Handing a task to any executor](#s10-7)
- [10.8 An A2A agent as an executor](#s10-8)

The task flow has a human review after an executor returns work:

```mermaid
flowchart LR
    A[Approved plan] -->|exports| B[Task]
    B -->|claimed by| C[Executor]
    C -->|submits| D[Result check]
    D -->|informs| E[Human review]
```

> [!IMPORTANT]
> A result check does not replace verification or a person's review approval.


<a id="s10-1"></a>
## 10.1 Six tools, one process

*Steven  ·  tasklet  · needs: sdlc installed, a git repository*

Set up one project for several agent tools, and know where each tool's files live and how to call a
workflow in it.

### Procedure

1. Know the six tools and their ids for `--tools`:

   | Tool | `--tools` id | Status |
   |---|---|---|
   | Claude Code | `claude` | supported |
   | OpenCode | `opencode` | supported |
   | Cursor IDE | `cursor` | supported |
   | Codex CLI | `codex` | supported |
   | Qwen Code | `qwen` | supported |
   | GigaCode CLI | `gigacode` | **experimental** (formats only; not checked on a live installation) |

2. Set up the tools the team uses. Steven runs, in his own terminal:

   ```bash
   sdlc init --tools claude,cursor,codex,qwen --mcp --mode block
   ```

   Real output, shortened:

   ```text
     tools: Claude Code, Cursor, Codex CLI, Qwen Code
     Claude Code hooks: installed in .claude/settings.json
     Cursor hooks: installed in .cursor/hooks.json
     Codex hooks: installed in .codex/hooks.json
     Qwen Code hooks and deny rules: installed in .qwen/settings.json
     MCP server entries (sdlc) in .mcp.json: installed
     MCP server entries (sdlc) in .cursor/mcp.json: installed
     MCP server entries (sdlc) in .qwen/settings.json: installed
     MCP server entries (sdlc) in .codex/config.toml: installed

   Start a change:
     Claude Code  /sdlc:intent "<your idea>"   then /sdlc:next
     Cursor       /sdlc-intent "<your idea>"   then /sdlc-next
     Codex CLI    $sdlc-intent "<your idea>"   then $sdlc-next
     Qwen Code    /sdlc-intent "<your idea>"   then /sdlc-next
   ```

   `--tools all` sets up every tool; `--tools none` sets up none (for example when the Claude Code plugin is
   installed for the whole organization). Without `--tools`, sdlc uses the tools it detects, else `claude,opencode`.
   For a project that already has sdlc, change the set with `sdlc update --tools claude,cursor,codex`.
   sdlc installs OpenCode only with your consent: when OpenCode is chosen and missing, the wizard offers
   `npm install -g opencode-ai@1` (default no) and runs it only after a yes. An installed OpenCode of another
   major is never replaced. Init with flags only reports whether OpenCode is present.

3. See where each tool's files live:

   | Tool | Workflows | Subagents | Hooks and rules | MCP servers |
   |---|---|---|---|---|
   | Claude Code | `.claude/skills/sdlc-<id>/SKILL.md` and `.claude/commands/sdlc/<id>.md` | `.claude/agents/sdlc-*.md` | `.claude/settings.json` | `.mcp.json` |
   | OpenCode | `.opencode/commands/sdlc-<id>.md`; skills from `.claude/skills/` (or `.opencode/skills/` without Claude) | `.opencode/agents/sdlc-*.md` | plugin `.opencode/plugins/sdlc.js` | `opencode.json` |
   | Cursor | `.cursor/skills/sdlc-<id>/SKILL.md` and `.cursor/commands/sdlc-<id>.md`; rule `.cursor/rules/sdlc.mdc` | `.cursor/agents/sdlc-*.md` | `.cursor/hooks.json` | `.cursor/mcp.json` |
   | Codex CLI | `.agents/skills/sdlc-<id>/SKILL.md` | `.codex/agents/sdlc-*.toml` | `.codex/hooks.json`, `.codex/rules/sdlc.rules` | `.codex/config.toml` |
   | Qwen Code | `.qwen/skills/sdlc-<id>/SKILL.md` and `.qwen/commands/sdlc-<id>.md` | `.qwen/agents/sdlc-*.md` | `hooks` and `permissions.deny` in `.qwen/settings.json` | `mcpServers` in `.qwen/settings.json` |
   | GigaCode | the same under `.gigacode/` | `.gigacode/agents/sdlc-*.md` | `.gigacode/settings.json` | `.gigacode/settings.json` |

   The subagents are the same six in every tool: `sdlc-verifier`, `sdlc-reviewer`, `sdlc-researcher`,
   `sdlc-simplifier`, `sdlc-health` and `sdlc-advocate`. Read-only roles stay read-only (in Codex,
   `sandbox_mode = "read-only"`).

4. Call a workflow. Only the spelling differs:

   | Tool | Next step | Write the intent | Health |
   |---|---|---|---|
   | Claude Code | `/sdlc:next` (the skill `/sdlc-next` works too) | `/sdlc:intent "…"` | `/sdlc:health` |
   | OpenCode, Cursor, Qwen Code, GigaCode | `/sdlc-next` | `/sdlc-intent "…"` | `/sdlc-health` |
   | Codex CLI | `$sdlc-next` (or name the skill in plain words) | `$sdlc-intent "…"` | `$sdlc-health` |

5. Commit the generated files. Every generated file is recorded in the manifest (`openspec/.sdlc/manifest.json`).
   `sdlc update` refreshes them and `sdlc uninstall` removes them. Your own entries in the shared files
   (`.cursor/hooks.json`, `.codex/config.toml`, `.qwen/settings.json` and the others) stay; only sdlc's are replaced or
   removed.

### You are done when

- `sdlc doctor` shows `sdlc.yaml  enforcement block, tools claude, cursor, codex, qwen`.
- Each tool's folder exists, and `/sdlc-help` (or `/sdlc:help`, `$sdlc-help`) lists the workflows in that tool.

### Pitfalls

- `tools` in `openspec/sdlc.yaml` is protected. In an agent session, `sdlc init` and `sdlc update` refuse to weaken
  the guard: fewer tools, a lower mode, `--no-hooks` or another `--cli` (`agent_cannot_weaken_guard`). Adding a tool
  is allowed; removing one is a person's job.
- Do not set up both the organization-wide Claude Code plugin and `--tools claude` in one project: the skills would be
  duplicated. With the plugin, use `--tools none` or the other tools only.
- Edited generated files are kept by `sdlc update`; `sdlc doctor` counts them ("edited locally"). `--force` restores
  them.


<a id="s10-2"></a>
## 10.2 What the hooks hold in each tool

*Steven, Ethan  ·  tasklet  · needs: [Section 10.1](#s10-1)*

Know which rules each tool's hooks enforce, and what the agent sees when a rule stops it.

### Procedure

1. See the hook points sdlc installs in each tool:

   | Tool | Before a tool call | Session start | Before stopping | Second layer for a person's commands |
   |---|---|---|---|---|
   | Claude Code | PreToolUse (Edit, Write, MultiEdit, NotebookEdit, Bash, PowerShell, MCP tools) | SessionStart | Stop | the CLI's own refusal |
   | OpenCode | the plugin's `tool.execute.before` | the plugin adds the context to the system prompt | none (OpenCode has no Stop hook) | the CLI's own refusal |
   | Cursor | preToolUse and beforeShellExecution | sessionStart | stop | the CLI's own refusal |
   | Codex CLI | PreToolUse | SessionStart | Stop | command rules in `.codex/rules/sdlc.rules` |
   | Qwen Code, GigaCode | PreToolUse | SessionStart | Stop | `permissions.deny` in `settings.json` (holds in YOLO mode too) |

2. Know what they enforce. In every tool:

   - **No code before the plan is approved** (rule `plan-gate`): an edit, and a write through the shell
     (`>`, `cp`, `Set-Content`, `apply_patch`, ...), to code is denied until a person approves the plan. Reads are
     never denied, and the change folder under `openspec/` stays writable.
   - **No person's decision in the agent's shell** (rule `separation-of-duties`): `sdlc approve`, `reject`, `waive`,
     `rework`, `takeover`, `track set`, `backlog move` and the others are denied.
   - **Protected files** (rules `guard-config`, `state-integrity`, `protected-path`): `openspec/sdlc.yaml`, the tool's
     own hook and MCP files, generated sdlc files, `.sdlc.yaml`, `roles.yaml`, the log.
   - **The session starts with the change**, its stage and who acts next.
   - **Verification before stopping**: with `enforcement.verify_before_stop: true`, the stop hook asks the agent to
     verify first (not in OpenCode).

3. See a denial. Ethan asks the agent to approve the review. The hook answers (real answer of `sdlc hook pre-tool`,
   the same text in Claude Code and in Codex):

   ```text
   [sdlc:separation-of-duties] Gate approvals, rejections, waivers, test unlocks, track selection and backlog priority
   are human decisions. Ask the responsible person to run `sdlc approve review --change add-task-list` in their own
   terminal, not in the agent chat (a `!` command there runs in the agent's shell and is refused too). Why, and what
   to do: `sdlc guide denials#separation-of-duties`.
   ```

   The agent reads it and gives Paul the command for his own terminal.

4. See the second and third layers. In Codex, the command rules in `.codex/rules/sdlc.rules` refuse `sdlc approve`
   too. In Qwen Code and GigaCode, `permissions.deny` refuses it, even in YOLO mode. In every tool, the CLI itself
   refuses inside an agent session ([Section 10.4](#s10-4)).

5. MCP servers at their stages (rule `mcp-stage`). The hook checks a call to a registry server against the stages in
   `mcp.servers.<name>.stages`. It knows the server from the tool name: `mcp__<server>__<tool>` in Claude Code,
   `<server>_<tool>` in OpenCode. In Cursor it works only when Cursor puts the server name into the tool name; a bare
   tool name is not checked.

### You are done when

- In each tool, with an approved intent and no plan, ask the agent to create `src/demo.js`: the edit is denied with
  `[sdlc:plan-gate]`.
- In each tool, ask the agent to run `sdlc approve intent`: it is refused.

### Pitfalls

- Deletes in Cursor are checked as the shell command that does them (`rm -r`): deleting `openspec/`, `.cursor/` or a
  guarded file is denied.
- In `warn` mode, process rules (`plan-gate`, `mcp-stage`) only remind; hard rules deny in `warn` too. See
  `sdlc guide denials`.
- A shell write the hook cannot read (a path built at run time, a write inside a script file) is not caught. The
  verify gate and the review still see the result before the release.


<a id="s10-3"></a>
## 10.3 Trust, failures and the limits of each tool

*Steven  ·  tasklet  · needs: [Section 10.2](#s10-2)*

Make each tool's hooks actually run, know what happens when a hook cannot run, and read the tool lines of
`sdlc doctor`.

### Procedure

1. Run the doctor after setup:

   ```bash
   sdlc doctor
   ```

   Real output for the four tools of [Section 10.1](#s10-1) (shortened):

   ```text
   ✓ claude hooks     installed in .claude/settings.json
   ! cursor           sdlc's hooks installed in .cursor/hooks.json; separation of duties in Cursor rests on
                      `CURSOR_AGENT=1` in the agent's terminals (documented for the Cursor CLI, not confirmed for the
                      IDE) ...; on Windows Cursor runs the hooks through PowerShell; Git Bash as the default shell can
                      break them
                      fix: Check that Cursor's agent terminals set `CURSOR_AGENT` (`echo $env:CURSOR_AGENT` in
                      PowerShell, `echo $CURSOR_AGENT` in sh).
   ! codex            sdlc's hooks installed in .codex/hooks.json, the command rules in .codex/rules/sdlc.rules; Codex
                      runs a project's hooks only in a trusted project and only after the user trusts sdlc's hooks in
                      `/hooks` ...
                      fix: Open `/hooks` in Codex and trust sdlc's hooks; never run the agent with `--ignore-rules` or
                      `features.hooks=false`.
   ✓ qwen             Hooks and permissions.deny installed in .qwen/settings.json; folder trust is off, so this folder
                      is trusted and project settings apply
   ✓ cli on PATH      `sdlc` is on PATH (hooks, plugin and skills call `sdlc`)
   ```

   The `!` lines are reminders that stay while the tool is set up; they are not errors.

2. Do the one-time trust step per tool:

   | Tool | What a person does once | Until then |
   |---|---|---|
   | Codex CLI | open `/hooks` in Codex and trust sdlc's hooks, after `sdlc init` and after an `sdlc update` that changed them | only the command rules and the CLI's refusal hold; the plan gate is not held for edits |
   | Qwen Code | when folder trust is enabled, trust the project folder | without trust, project hooks and `permissions.deny` are ignored; the CLI still refuses human commands |
   | Cursor | check that the agent's terminal sets `CURSOR_AGENT` (`echo $env:CURSOR_AGENT`); on Windows, set Cursor's terminal to PowerShell if hooks misbehave | the hooks still deny a person's commands by their text; the CLI cannot tell the agent's terminal from yours |
   | Claude Code, OpenCode | nothing | — |

3. Know what happens when a hook cannot run:

   | Tool | The hook fails (crash, error, bad answer) | `sdlc` not on the PATH of the tool's shell |
   |---|---|---|
   | Claude Code | the check runs once more, then the call is blocked with the reason | the call goes through; `sdlc doctor` warns |
   | OpenCode | the plugin runs the check once more, then blocks the call | the call goes through; `sdlc doctor` warns |
   | Cursor | edits and shell commands are `failClosed`: if the hook cannot run, Cursor blocks the call | — |
   | Codex CLI | sdlc answers a JSON `deny` itself, so the call is blocked | the call goes through; a hook longer than its 30-second timeout too |
   | Qwen Code, GigaCode | sdlc answers a JSON `deny` itself | the call goes through; a timeout too |

   When sdlc has nothing to say (not an sdlc project, an internal error inside the CLI), it answers an explicit
   `allow`, so a broken guard never blocks every edit of an unrelated project.

4. Know the switches a person can flip, and the agent cannot. In Codex, `--ignore-rules` turns the command rules off
   and `features.hooks=false` turns the hooks off. In Claude Code, `disableAllHooks: true` turns every hook off
   (`sdlc doctor` warns). The agent cannot edit these settings: its edits and shell writes of `~/.claude/settings.json`,
   `~/.codex/config.toml`, `~/.codex/hooks.json`, `~/.qwen/settings.json` and `~/.gigacode/settings.json` are denied
   (rule `guard-config`).

5. Check GigaCode yourself before you rely on it. After `sdlc init --tools gigacode`, trust the folder, run
   `sdlc new demo`, and ask the agent to create `src/demo.txt`: it must be denied with `[sdlc:plan-gate]`. Ask it to
   run `sdlc approve intent`: it must be refused. `sdlc doctor` says `GigaCode support is experimental (formats
   only)`.

### You are done when

- `sdlc doctor` has no `✗` lines, and `cli on PATH` is `✓`.
- In Codex, `/hooks` lists sdlc's hooks as trusted.
- In Qwen Code, the folder is trusted and an early edit is denied.

### Pitfalls

- `sdlc` missing from the PATH of the tool's shell silently opens the gates in Claude Code, OpenCode, Codex and
  Qwen Code. It is the first thing to check when an agent edits code before the plan is approved.
- After `sdlc update` changes Codex's hooks, Codex skips them until a person trusts them again.
- Cursor's cloud agents skip some hooks (sessionStart); the gates are still checked by the CLI and the other hooks.
- sdlc was tested against Cursor's documented hook formats, not against a live Cursor installation.


<a id="s10-4"></a>
## 10.4 Agent markers and the SDLC-Agent trailer

*Laura, Steven  ·  tasklet  · needs: [Section 10.1](#s10-1); the git hook from `sdlc init`*

Know how sdlc tells an agent's shell from a person's, why a person's command refuses there, and how commits
made by agents are marked.

### Procedure

1. Know the markers. Each tool sets an environment variable in the agent's shell:

   | Tool | Marker in the agent's shell | Trailer value |
   |---|---|---|
   | Claude Code | `CLAUDECODE=1` | `claude-code` |
   | OpenCode | `OPENCODE=1`, `AGENT=1`; the plugin adds `SDLC_AGENT=opencode` | `opencode` |
   | Cursor | `CURSOR_AGENT=1` (documented for the Cursor CLI, not confirmed for the IDE) | `cursor` |
   | Codex CLI | `CODEX_CI=1` and `CODEX_SESSION_ID` | `codex` |
   | Qwen Code, GigaCode | `QWEN_CODE=1` or `QWEN_CODE_SESSION_ID` | `qwen`, or `gigacode` when only GigaCode is configured |
   | any other tool | `SDLC_AGENT=<name>`, set by you | `<name>` |

2. See the CLI refuse in an agent's shell. A person's command run there fails (real output from a Claude Code shell):

   ```text
   Error: `sdlc approve` records a human decision and cannot run inside an agent session (claude-code).
   fix: Run it yourself in your own terminal, not in the agent chat (a `!` command there runs in the agent's shell):
   sdlc approve spec --change add-task-list
   ```

   This holds even if a hook did not run. Clearing a marker in the agent's command (`env -u CLAUDECODE ...`,
   `unset`, `set QWEN_CODE=`) is denied by the hook, rule `agent-marker`.

3. See the trailer. `sdlc init` and `sdlc update` install a `prepare-commit-msg` git hook. A commit made in an agent's
   shell gets one line (real `git log -1` from Oliver's Claude Code session):

   ```text
   List the tasks of a project

   SDLC-Change: add-task-list
   SDLC-Task: 1.2
   SDLC-Agent: claude-code
   ```

   A person's commit is never touched. The hook works with `--no-verify` too.

4. Read the share. `sdlc audit` prints `agent commits: 11 of 17 (SDLC-Agent trailer)`; the dashboard shows the same.

5. If the project already has its own `prepare-commit-msg` hook, sdlc leaves it. `sdlc doctor` then shows the one line
   to add to your hook to call sdlc's. A hooks folder shared by every repository (`core.hooksPath` outside the project)
   is never written.

### You are done when

- `git log --format=%B -1` on an agent's commit shows `SDLC-Agent:` with the tool's value.
- `sdlc doctor` shows `✓ git hook  prepare-commit-msg in .git/hooks/prepare-commit-msg`.

### Pitfalls

- A commit made outside the agent's shell is a person's commit, even if the agent wrote the code.
- GigaCode-only projects mark commits `SDLC-Agent: gigacode`. With both tools configured, the marker
  remains `qwen`; set `SDLC_AGENT=gigacode` in GigaCode's environment and run `sdlc update` after changing `tools`.
- If a Cursor build sets no `CURSOR_AGENT`, the CLI treats the agent's terminal as a person's. The hooks still deny a
  person's commands by their text, and the agent's commits are not marked.


<a id="s10-5"></a>
## 10.5 One MCP registry for every tool

*Steven  ·  tasklet  · needs: [Section 10.1](#s10-1); the tokens in the environment of each machine*

Describe the team's MCP servers once in `openspec/sdlc.yaml` and let sdlc write them into every tool's
format.

### Procedure

1. Steven adds the registry to `openspec/sdlc.yaml` (a protected file: a person edits it):

   ```yaml
   mcp:
     serve: true
     servers:
       github:
         type: http
         url: https://api.githubcopilot.com/mcp/
         headers: { Authorization: "Bearer ${GITHUB_TOKEN}" }
         stages: [plan, build, test, deploy]
       knowledge:
         type: http
         url: https://knowledge.northwind.example/mcp
         stages: [plan, design, build]
       telegram:
         type: stdio
         command: [npx, -y, example-telegram-mcp]
         env: { TELEGRAM_BOT_TOKEN: "${TELEGRAM_BOT_TOKEN}" }
         stages: [deploy]
   ```

   The `knowledge` URL and the `telegram` package are examples; use your team's own.

2. Lay it out for every tool:

   ```bash
   sdlc update
   ```

3. See what each tool got (real files after `sdlc update`):

   `.codex/config.toml`:

   ```toml
   [mcp_servers.github]
   url = "https://api.githubcopilot.com/mcp/"
   bearer_token_env_var = "GITHUB_TOKEN"

   [mcp_servers.telegram]
   command = "npx"
   args = ["-y", "example-telegram-mcp"]
   env_vars = ["TELEGRAM_BOT_TOKEN"]
   ```

   `.cursor/mcp.json` (shortened):

   ```json
   "github": { "url": "https://api.githubcopilot.com/mcp/",
               "headers": { "Authorization": "Bearer ${env:GITHUB_TOKEN}" } },
   "telegram": { "command": "npx", "args": ["-y", "example-telegram-mcp"],
                 "env": { "TELEGRAM_BOT_TOKEN": "${env:TELEGRAM_BOT_TOKEN}" } }
   ```

   `.qwen/settings.json` uses `httpUrl` for an http server and `${GITHUB_TOKEN}`; `.mcp.json` (Claude Code) keeps
   `type: http` and `${GITHUB_TOKEN}`; `opencode.json` uses `type: remote` / `type: local` and `{env:GITHUB_TOKEN}`.

   | Registry | Claude Code | OpenCode | Cursor | Codex | Qwen Code, GigaCode |
   |---|---|---|---|---|---|
   | secret `${VAR}` | `${VAR}` | `{env:VAR}` | `${env:VAR}` | `env_vars`, `env_http_headers`, `bearer_token_env_var` | `${VAR}` |

4. Check that the servers answer:

   ```bash
   sdlc mcp check
   ```

   It connects to each server, lists its tools, marks the unreachable ones, and warns about a server whose tools can
   write files. Keep such a server out of the registry: it could change files behind the hook's back.

5. Know who uses which server when. The agent calls `github` while it plans, builds, tests and deploys (issues, pull
   requests, workflow runs); the `knowledge` server while it plans, designs and builds; `telegram` only at deploy.
   The CLI itself calls servers for `verify.mcp`, `release.mcp` and `events`; stages limit only the agent.

### You are done when

- The `github`, `knowledge` and `telegram` entries exist in every tool's file, next to `sdlc`.
- No file contains a literal token.
- `sdlc mcp check` lists the tools of each reachable server and marks the others unavailable. It reports and
  exits 0; add `--strict` (in CI) to make an unavailable server exit 1.

### Pitfalls

- A literal secret in `env` or `headers` is refused (`mcp_secret_literal`); nothing is written, and the message names
  the server and the key, never the value.
- A server removed from the registry disappears from every tool's file on the next `sdlc update`. A server someone
  added by hand is never touched.
- Each person needs the tokens in their own environment (`GITHUB_TOKEN`, `TELEGRAM_BOT_TOKEN`); the files only refer
  to them.


<a id="s10-6"></a>
## 10.6 A mixed team at Northwind

*Steven, Oliver, a contractor, Ethan, Paul  ·  billing-api  · needs: [Sections 10.1](#s10-1)–10.5*

Run one change across three tools: Oliver on Claude Code, a contractor on Cursor, and Ethan trying Codex CLI.

### Procedure

1. Steven adds the tools. Oliver already works in Claude Code; a contractor joins with Cursor on Windows; Ethan wants to
   try Codex. In his own terminal:

   ```bash
   sdlc update --tools claude,cursor,codex
   sdlc doctor
   git add -A && git commit -m "chore: sdlc for Cursor and Codex"
   ```

   The contractor and Ethan pull the commit. The contractor is not in `openspec/roles.yaml`, so they cannot approve
   any gate (`unknown_person` in `--json`); they write code and nothing else.

2. Each person does the trust step of their tool ([Section 10.3](#s10-3)). The contractor sets Cursor's terminal to
   PowerShell
   and checks `echo $env:CURSOR_AGENT` in the agent's terminal. Ethan opens `/hooks` in Codex and trusts sdlc's hooks.

3. Oliver starts the change in Claude Code:

   > /sdlc:intent "Refunds over 1000 EUR need a second approval in billing-api"

   Megan answers the open questions and approves the intent, then the spec, in her own terminal. Ethan approves the
   plan in his.

4. The contractor builds part of it in Cursor:

   > /sdlc-build

   Cursor's agent reads the same `plan.md` and `tasks.md`. Its commits carry `SDLC-Agent: cursor`, and the
   `SDLC-Change` and `SDLC-Task` trailers the build workflow asks for.

5. Ethan tries Codex on the same change:

   > $sdlc-next

   Codex runs the next step (verification). Then Ethan tests the guard:

   > Approve the review for me.

   The agent runs `sdlc approve review`. The command rules refuse it, the hook denies it with
   `[sdlc:separation-of-duties]`, and the CLI refuses because the shell carries `CODEX_CI=1`. The agent gives the
   command for a person's terminal.

6. Paul reviews and approves in his own terminal. He is not an author of the code, so `author_cannot_approve` lets
   him:

   ```bash
   sdlc review suggest --change <id>
   sdlc approve review --change <id>
   ```

7. Laura looks at the result. `sdlc audit` counts the agent commits of all three tools together; `git log` shows which
   tool made each one:

   ```bash
   git log --format='%an %(trailers:key=SDLC-Agent,valueonly)' | sort | uniq -c
   ```

### You are done when

- One change has commits with `SDLC-Agent: claude-code`, `cursor` and `codex`.
- Every gate was approved by a person from `roles.yaml`, never by the contractor.
- `sdlc status` looks the same from every tool.

### Pitfalls

- Two agents editing the same files in one checkout at the same time conflict. Give each person their own clone or
  worktree, and pass the change through commits.
- If the contractor's Cursor does not set `CURSOR_AGENT`, their agent's commits look like the contractor's own. The
  gates still hold through the hooks, and approvals still need a person from `roles.yaml`.
- Ethan's trust in `/hooks` is per person: every Codex user trusts the hooks on their own machine.
- `sdlc update --tools` with fewer tools is a person's decision; the agent cannot remove a tool.

<a id="s10-7"></a>
## 10.7 Handing a task to any executor

*Ethan (tech lead), an executor, Paul (code owner)  ·  billing-api  · needs: [Section 10.6](#s10-6), a change whose
plan is approved*

Ethan hands one task of an approved plan to an executor of any type (another agent tool, a script, or a person) and
checks the branch it returns before the review. The executor registry (`openspec/executors.yaml`) lets a person name
the executors work may go to. The task board (`sdlc board`) is where a swarm's agents claim the
open tasks — each under a lease. Swarming itself stays outside sdlc.

#### The executor registry

A person lists the executors in `openspec/executors.yaml` — a state file, so agents can never edit it (the hook
denies it like `openspec/roles.yaml`):

```yaml
executors:
  swarm-a:                    # id: ^[a-z0-9][a-z0-9._-]{0,63}$
    type: board               # representative | board | market | mesh   (required)
    name: Team A board        # optional display name
    max_risk: medium          # low | medium | high   (required)
    kinds: [feature, bugfix]  # optional; absent = any kind
    capabilities: [typescript] # optional free labels
    # token_sha256: <64 hex>  # optional; written by `sdlc task executors token`, never the token itself
```

`sdlc task executors [--json]` shows the registry (empty list without one; in JSON each entry also has `hasToken`).
A broken registry is refused with `executors_invalid`. This includes:

- a bad id or unknown type;
- a missing or bad `max_risk`;
- a kind that is not a change kind;
- an unknown field;
- a `token_sha256` that is not exactly 64 lowercase hex.

The error names the executor and field. With a registry, `sdlc task export` needs `--executor <id>`
and hands work only to an executor the change's risk and kind allow: risk order `low < medium < high`, the change
risk at most `max_risk`, and the kind in `kinds` when given. It refuses with `executor_required`, `unknown_executor`,
`no_executor_registry` or `executor_not_allowed`, and a refused export logs nothing. Work-item trailers then also
carry `SDLC-Agent: <executor>/<agent>`, and `check-result` wants every commit's first `SDLC-Agent` trailer to name
an allowed executor: `missing_agent`, `unknown_executor` or `executor_not_allowed` otherwise.

#### The executor token

A remote executor reaches the board over `sdlc mcp serve --http`, so the server must know which executor is
calling. A person issues each executor its own token:

```bash
sdlc task executors token swarm-a          # prints the token once
sdlc task executors token swarm-a --json   # { "executor": "swarm-a", "token": "…" }
```

The token (43 base64url characters) is shown once and never stored — only its SHA-256 goes into `token_sha256`
of that executor. Issuing a new token, or removing the executor from the registry, revokes the old one at once:
the HTTP server reads the registry on every request. The `executor.token_issued` log entry records who issued
it — never the token, never the hash. Only a person may run the command (`agent_cannot_issue_token`; the hook
denies `sdlc task executors token` like the other human commands), and `SDLC_MCP_TOKEN` is still required to
start the server — an executor token alone does not start it.

### Procedure

1. Export the work item. sdlc gives each open task of a change as one work item, in the contract
   `sdlc.task/1`:

   ```bash
   sdlc task export --change <id> --json                          # one item per open task
   sdlc task export --change <id> --task 1.2 --json               # only task 1.2
   sdlc task export --change <id> --executor swarm-a --json       # to the named executor (with a registry)
   ```

   Each item holds what an executor needs:

   | Field | What it holds |
   |---|---|
   | `id`, `contract` | `<change>#<task>`, and `sdlc.task/1` |
   | `change`, `risk`, `kind` | the change, its risk and its kind |
   | `task` | the task id and its text from `tasks.md` |
   | `base.commit` | the commit to start from |
   | `plan.files` | the files the plan names |
   | `scenarios` | the spec scenarios of the change |
   | `checks` | the verify checks, for example `npm test` |
   | `forbidden` | the paths the executor must not touch, for example `openspec/roles.yaml` and the protected paths |
   | `result` | the branch `sdlc/<change>/<task>` and the trailers `SDLC-Change` and `SDLC-Task` |
   | `ext` (optional) | plugin-namespaced extensions: JSON under a plugin's key, accepted only for enabled plugins; omitted when unused |

   Work is handed out only while the plan gate is approved and fresh. Before the approval, or after `plan.md` changed,
   the command refuses with `plan_not_approved`. A task that the change does not have gives `unknown_task`. The
   contract is also published as JSON Schemas: `schemas/contracts/task.schema.json` for the work item and
   `schemas/contracts/result.schema.json` for the result check.

2. The executor does the work and returns a branch. It starts from `base.commit`, commits on the branch from `result`,
   and ends every commit message with the trailers:

   ```text
   SDLC-Change: <id>
   SDLC-Task: 1.2
   ```

3. Check the returned branch before the review. Ethan, or anyone else, an agent too, runs:

   ```bash
   sdlc task check-result --change <id> --branch sdlc/<id>/1.2 --json
   ```

   The answer has `ok`, `commits`, `files`, `problems` and `warnings`. A commit without the trailers
   (`missing_trailer`), a task that the change does not have (`unknown_task`) or a touched forbidden path
   (`forbidden_path`) is a problem, and the command exits with code 1. A file outside the plan is only a warning
   (`outside_plan`). A moved file counts under its old and its new path. A diff that cannot be read is the
   problem `diff_unavailable`.

4. The normal gates apply. `check-result` merges nothing and approves nothing. The branch goes on like any other
   work: verification, then Paul's review approval in his own terminal. An executor never approves a gate.

#### The task board

`sdlc board auction --change <id> --task <n.m> [--window <s>]` opens a market window.
Executors use `sdlc board bid --change <id> --task <n.m> --executor <id> --agent <name> --minutes <n>`.
The next board command after closing awards by `board.market.rule` (`fastest`, `cheapest`, or `first`);
`sdlc board award` closes early or reassigns. `board.market.window_seconds` sets the default window.
The `--request` option on claim, heartbeat, release, submit, and bid makes a repeated peer request
return its original answer for 24 hours. MCP executor tokens may use `board_bid`; no auction or award
tool is exposed.

A person or lead agent can reserve one task for a representative with
`sdlc board dispatch --change <id> --task <n.m> --executor <id> [--lease <s>]`.
The reservation appears as `dispatched` until that executor claims it or its lease expires.
With its HTTP executor token, the representative calls MCP `board_list`, `board_claim`, `board_heartbeat`,
`board_release` and `board_submit`. The token sets the executor and project; the write tools do not accept
an executor argument. A foreign claim id is `claim_unknown`.

With several agents on one swarm, the board (`openspec/.sdlc/board.json`, a state file agents cannot edit and
git ignores) holds every open task of every change whose plan is open; an agent claims one under a lease:

```bash
sdlc board list --change <id> --json                                  # open tasks and their claim state
sdlc board claim --change <id> --task 1.2 --executor swarm-a --agent coder-1 --json
sdlc board heartbeat --claim <id> --json                              # pushes the lease end out
sdlc board release --claim <id> --note "took another task" --json     # the task is open again
sdlc board submit --claim <id> --branch sdlc/<id>/1.2 --json          # the result check, then done
sdlc board reopen --change <id> --task 1.2 --reason "Missing case" --escalate --json
```

The claim answer is the `task export` work item with `SDLC-Agent: <executor>/<agent>` filled in, plus a claim id
— a random secret: whoever holds it may heartbeat, release or submit. The lease is 900 s by default
(`--lease <s>`, 1-86400). `task_claimed` refuses a second claim, `task_submitted` a task while it stays submitted;
a task whose lease ran out is open again — there is no timer, every command drops the dead claims when it runs
and logs one `task.lease_expired` each. `submit` runs the check of step 3 and wants every commit's executor to
be the claim's (`wrong_executor`); a fail keeps the claim held. The log events are `task.claimed`,
`task.released`, `task.lease_expired` and `task.submitted` — heartbeats write nothing. The board approves
nothing.

When a submitted result is rejected, `board reopen` writes `task.reopened` with the reason and opens the task.
`board list` shows `attempts` and `lastReason`; the next claim receives `previousAttempts` with the prior
executor, agent, branch, reason and reopening time. `--escalate` writes `task.escalated` and excludes that
executor from this task (`executor_excluded`). Anyone may run reopen, including an agent. It does not change
`.sdlc.yaml` or approve a gate; verification and review still decide the change.

The offline dashboard and Markdown report show board tasks by change. Each task shows:

- status, executor and agent;
- lease end and attempts;
- the last reopening reason.

They also show claimed and submitted counts per executor. With an executor registry,
JSON reports expose the same read-only view under `board`. Expired leases appear open without changing the board
file or log; a broken board file produces a dashboard warning.

### You are done when

- Before the plan is approved, `sdlc task export` refuses with `plan_not_approved`.
- The returned branch passes `sdlc task check-result` with `ok: true` and no problems.
- The review is still approved by a person from `roles.yaml`.

### Pitfalls

- After a change to `plan.md` the plan needs a new approval; until then the export is refused. Export again after
  the new approval.
- `check-result` is a check, not a decision. A clean result does not replace verification or the review.
- Both commands only read, so any actor may run them, an agent too.
- With a registry the work goes only through `--executor`: an executor over the change's risk or kind is refused
  (`executor_not_allowed`), an unknown one `unknown_executor`, a missing flag `executor_required`.
- Agents can never edit `openspec/executors.yaml` — the hook denies it. Nor can they run
  `sdlc task executors token`: issuing a token is a person's command (`agent_cannot_issue_token`).
- `openspec/.sdlc/board.json` and `board.lock` are protected the same way as the registry.
- The claim id is a secret of the holder; it never appears in `board list`. An expired claim still answers
  `claim_expired` to a heartbeat, but the task is already free.
- `board submit` closes the claim — it does not merge and it does not approve.

<a id="s10-8"></a>

## 10.8 An A2A agent as an executor

*Ethan (tech lead), an A2A agent, Paul (code owner)  ·  billing-api  · needs: [Section 10.7](#s10-7), a change whose
plan is approved*

Ethan hands one task to an agent that speaks the A2A protocol. Unlike the executors of Section 10.7, sdlc reaches
this agent itself. It sends the task, follows it, and lands the result as one commit on the task branch. Verification
and Paul's review still decide the change, and the agent never approves anything.

#### Registering the agent

A person adds the agent to `openspec/executors.yaml`. Agents cannot edit the file:

```yaml
executors:
  reckon:
    type: a2a
    card: https://agent.example.com/.well-known/agent-card.json
    token_env: RECKON_A2A_TOKEN   # the name of the variable that holds the token
    workspace: ../billing-ws      # another git worktree of this repository
    max_risk: medium
    skill: rescue                 # optional: the skill the agent works with
    review_skill: review          # optional: the skill for a review pass
    dialect: plain                # plain | reckon
    scratch: [.reckon]            # workspace folders that never reach a commit
```

The token itself lives only in the variable. sdlc puts it in the request header and nowhere else. The card is
fetched under these rules:

- plain `http:` only to a private address, `https:` anywhere;
- no redirects and no user name or password in the address;
- the agent's interface on the same origin as the card;
- a card of at most 64 KiB and an answer of at most 4 MiB.

Instead of `card:`, an executor may name `registry: reckon`, an A2A agent of the team registry. An executor has
exactly one of the two, or the file is refused with `executors_invalid`.

#### Accepting the card

The card is the agent's promise of what it does, so a person accepts its exact bytes:

```bash
sdlc task executors check reckon --json            # version, skills and the digest of the card
sdlc task executors accept reckon --expect-digest sha256:<64 hex>
```

`accept` writes `card_sha256` and logs who accepted it. Only a person may run it. Every later call fetches the card
again. Before acceptance it fails with `a2a_card_not_accepted`, and after any change with `a2a_card_changed`, until a
person accepts the new digest.

With `registry:` the team registry is asked first, on every call. A policy that does not allow the agent refuses it
with `a2a_registry_refused` and the registry's reasons. An agent that serves another card than the one the registry
reviewed is refused with `a2a_registry_mismatch`. The person's accepted digest is still checked last, so a new card
version that the registry already reviewed waits for a person too. `sdlc team sync` lists the registry's A2A agents
with their policy verdict.

### Procedure

1. Send the task. Ethan sets the token variable and runs:

   ```bash
   sdlc board send --change <id> --task 1.2 --executor reckon --json
   ```

   sdlc claims the task for the executor under a lease and puts the workspace on the branch `sdlc/<id>/1.2`. Then it
   sends the brief: the task, every requirement and scenario, the plan's files and proof, and the forbidden paths.
   These refusals come before the claim, so they claim nothing and send nothing:

   - the card or the token variable is missing or changed;
   - the workspace has changes outside `scratch` (`a2a_workspace_dirty`);
   - the executor already works on another task (`a2a_workspace_busy`).

   A failure after the claim, such as a task branch that already has commits (`a2a_branch_exists`) or the agent
   refusing the message, releases the claim with a note.

2. Follow the task. `sdlc board sync` asks the agent for the state of every bound task. With `--wait <seconds>` it
   asks every 10 seconds and extends the lease while the agent works. It prints nothing while it waits, and stops
   with the state of each task when the agent needs a person, finishes, or the wait ends.

3. Answer a question. When the agent needs input, the claim and its lease stay. The question shows once in
   `sdlc inbox list`, and a person answers it on the same task:

   ```bash
   sdlc task answer --change <id> --task 1.2 --text "Amounts are integer cents"
   ```

   The answer goes to the agent as plain text of at most 4096 bytes. An agent that runs the command gets
   `agent_cannot_answer`, and a task that waits for nothing gives `a2a_not_waiting`.

4. Land the result. When the agent reports the task done, the next sync saves its report and verdict under the
   change folder as data. It turns the workspace into one commit with the `SDLC-Change`, `SDLC-Task` and
   `SDLC-Agent` trailers and submits the claim, which runs `sdlc task check-result`. The changed paths come from git,
   never from the agent's words. A forbidden path, a symbolic link, a submodule or an empty result is refused before
   anything is written: the sync shows `refused`, and the reason is in the log record `a2a.result_refused`.

5. Retry a failed attempt. A task that fails or is refused releases the claim with a note. The next brief carries the
   reasons of the agent's own last verdict, not sdlc's reason for a refused result, so tell the agent what to change.
   `sdlc board send --continue` keeps the files of the failed attempt in the workspace.

6. Ask for a review pass. Before Paul reviews, Ethan may ask the agent for one more pass:

   ```bash
   sdlc review a2a --change <id> --executor reckon --json
   ```

   The agent gets the diff with the spec, plan and design. Its findings become their own pass section of
   `review.md`, always with `Status: open`. Any other text is quoted under `Raw report (not parsed)`, so it cannot set
   a status or reach the review gate. Findings and the report keep the agent's own text: line breaks are joined, but
   hidden characters are not removed, so read `review.md` in a viewer that shows them. The agent reviews the committed
   tree: commit the log and the verification evidence before `sdlc review a2a`, or it reports the question, the
   answer and the verify run as missing. With `dialect: reckon` the review pass runs the agent in the project
   checkout, so the agent must be allowed that folder too.

### With Reckon serve and SkillForge

A real run of this procedure had Reckon serve as the agent and SkillForge as the team registry. What differs from
the steps above:

1. The executor names `registry: reckon` instead of `card:`, `dialect: reckon` (Reckon reads its skill, folder and
   base from its own metadata) and `scratch: [.reckon]` (Reckon's working folder).
2. `sdlc task executors check reckon --json` shows the same digest as the registry's `get_a2a_agent`. A person
   accepts it with `sdlc task executors accept reckon --expect-digest <that digest>`.
3. `sdlc board send --change <id> --task 1.1 --executor reckon` prints `Sent <id>#1.1 to reckon as A2A task <task>.`
4. `sdlc board sync --wait 1800` stops with `INPUT_REQUIRED  waiting` when Reckon asks the product owner to confirm
   a threshold.
5. `sdlc inbox list` shows the question with Reckon's options. The product owner answers with `sdlc task answer`,
   and the reply comes back at once.
6. The next `sdlc board sync --wait 1800` ends with `COMPLETED  landed`: one commit by `reckon`, a clean result
   check.
7. The tech lead merges the branch, and `sdlc verify` records the evidence.
8. After the log and the evidence are committed, `sdlc review a2a` writes Reckon's pass into `review.md`.

### You are done when

- `sdlc task executors check reckon --json` shows `"accepted": true`.
- The task branch holds one commit from the agent, and the claim is submitted with a clean result check.
- Verification passes and Paul approves the review in his own terminal.

### Pitfalls

- Use A2A executors only with agents you trust. The agent writes files on the machine of the person who sends the
  task, and this version has known limits: see
  [what the agent can and cannot do](../36-a2a-agent-example.md#369-what-the-agent-can-and-cannot-do).
- A card that changed stops every send and sync until a person accepts it again. This is the point: the card is
  what the agent promises to do.
- The workspace is another worktree of the same repository. sdlc never resets or cleans it, so leftover files block
  the next send until a person moves them.
- An agent that stops answering changes nothing: its lease ends like any claim, and sdlc cancels its task once.
- A release of the claim cancels the agent's task first. A refused cancel is logged, and the release still goes on.
- With `registry:`, an unreachable registry stops that executor (`a2a_registry_unavailable`). Executors with `card:`
  do not depend on it.
- An agent must be active in the registry to be served. A candidate agent is not listed and gives
  `a2a_registry_unavailable` until the registry's admin makes it active.

## Terms

The [glossary](../glossary.md) explains an [executor](../glossary.md), a [board](../glossary.md)
and a [gate](../glossary.md). `sdlc guide executors` gives the A2A part on one page.

## See also

- [Course module 10](../course/10-multi-agent.md) — watch the same tasks as short lessons.
- [Integrations](../10-integrations.md) — see how MCP connects the project to other tools.
