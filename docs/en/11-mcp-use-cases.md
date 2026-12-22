# 11. Working with sdlc over MCP: capabilities and use cases

Use this page to connect an MCP client and choose the right integration for a task. It shows what other systems can
read, how sdlc calls your team's servers and how the security limits apply. For configuration details, see
[integrations](10-integrations.md).

## On this page

- [What sdlc offers](#111-what-sdlc-offers-over-mcp)
- [Connect a client](#112-connecting-a-client)
- [Use cases](#113-use-cases)
- [Security](#114-security-model-in-short)
- [Limits](#115-limits-today)
- [Terms](#-terms)
- [See also](#-see-also)

## 11.1. What sdlc offers over MCP

MCP works in two directions here:

- **sdlc as a server.** Agents and other systems read the process. Executor tokens also permit board tools.
- **sdlc as a client.** The CLI calls your team's servers and records what they answer.

This diagram shows the two directions and the human decision boundary:

```mermaid
flowchart LR
    A[Client] -->|reads| B[sdlc server]
    C[sdlc CLI] -->|calls| D[Team server]
    D -->|answers| C
    C -->|shows evidence| E[Person]
    E -->|decides| F[Gate]
```

### Capabilities

Choose the capability that matches what your client or team needs.

- **Capability:** Read the process: status, next step, artifact instructions, trace, audit, help, guide, explain,
  health and report
  - Direction: sdlc → others
  - Command or setting: `sdlc mcp serve`, registered by `sdlc init --mcp`
  - Who uses it: agents, orchestrators, chat clients, IDE assistants
- **Capability:** Read the team's knowledge: context packs, living specs, change artifacts, documents for agents
  - Direction: sdlc → others
  - Command or setting: MCP resources of `sdlc mcp serve`
  - Who uses it: other agents and assistants
- **Capability:** Several projects in one server
  - Direction: sdlc → others
  - Command or setting: `sdlc mcp serve --project <path> --project <path>`
  - Who uses it: Claude Desktop, central scripts
- **Capability:** The same tools for remote clients over HTTP, always with a bearer token
  - Direction: sdlc → others
  - Command or setting: `sdlc mcp serve --http <host:port>` and `SDLC_MCP_TOKEN`
  - Who uses it: remote assistants, central servers
- **Capability:** Export approved work contracts, including accepted plugin extensions
  - Direction: sdlc → others
  - Command or setting: `task_export`; executor attribution requires the matching token
  - Who uses it: orchestrators and registered executors
- **Capability:** Claim, heartbeat, release, submit and bid for board tasks
  - Direction: sdlc → executors
  - Command or setting: board tools over HTTP with an executor token
  - Who uses it: agents of a registered executor
- **Capability:** One registry of the team's MCP servers for every supported tool
  - Direction: config → tools
  - Command or setting: `mcp.servers` in `openspec/sdlc.yaml`
  - Who uses it: the team lead, once
- **Capability:** Check that the servers are reachable and what they can do
  - Direction: sdlc → servers
  - Command or setting: `sdlc mcp check`
  - Who uses it: whoever adds a server
- **Capability:** A server's answer as gate evidence
  - Direction: sdlc → servers
  - Command or setting: `verify.mcp`; `release.mcp` for the release gate
  - Who uses it: the verify and release gates
- **Capability:** Results for the agent from runs it was not part of
  - Direction: sdlc → agent
  - Command or setting: `sdlc inbox`, the session-start summary
  - Who uses it: the agent
- **Capability:** Tell other systems what happens: gates waiting, approvals, verification, archives, overdue gates
  - Direction: sdlc → servers
  - Command or setting: `events` in `openspec/sdlc.yaml`
  - Who uses it: a central server, a chat bot, a ticket system
- **Capability:** A daily summary, and chat handles for the people who must act
  - Direction: sdlc → servers
  - Command or setting: `sdlc events summary`; `chat:` on a receiver
  - Who uses it: the team chat, for example Telegram
- **Capability:** GitHub issues into the backlog, commented on and closed when the change is archived
  - Direction: sdlc → servers
  - Command or setting: `issues`, `sdlc backlog import --issues`
  - Who uses it: the product owner
- **Capability:** Context packs from the team's knowledge server, pulled into files
  - Direction: sdlc → servers
  - Command or setting: `context.sources`, `sdlc context pull`
  - Who uses it: the owners of the knowledge
- **Capability:** An independent judge checks a gate's artifacts before a person approves
  - Direction: sdlc → servers
  - Command or setting: `gates.<g>.judge` with `server` and `tool`, `sdlc judge`
  - Who uses it: the gates, as evidence for the person
- **Capability:** Which servers an agent may call at which stage
  - Direction: hook
  - Command or setting: `mcp.servers.<name>.stages`
  - Who uses it: enforced on every agent
- **Capability:** Which skills, subagents and servers a stage uses
  - Direction: generated workflows
  - Command or setting: `stages.<stage>`
  - Who uses it: the agent, as guidance

**A person decides at their own terminal.** MCP does not offer these actions:

- approve, reject or waive;
- send back or take over;
- unlock tests;
- set the license or uninstall.

Over MCP, sdlc reads and reports. Executor tokens can claim, heartbeat, release, submit and bid for board tasks.

### Core tool inventory

The 12 core read tools are listed for stdio and HTTP server-token clients:

| Tool | Required arguments | Optional arguments |
|---|---|---|
| `task_export` | none | `change`, `task`, `executor`, `ext` |
| `board_list` | none | `change` |
| `status` | none | `change` |
| `next` | none | `change` |
| `instructions` | `artifact`, `change` | none |
| `trace` | `change` | none |
| `audit` | none | `change` |
| `help` | none | `topic` |
| `guide` | none | `topic` |
| `explain` | none | `change` |
| `health` | none | `since`, `days` |
| `report` | none | `since`, `change` |

An authenticated HTTP executor token also exposes the 5 core board write tools:

| Tool | Required arguments | Optional arguments |
|---|---|---|
| `board_claim` | `change`, `task`, `agent` | `lease`, `request`, `ext` |
| `board_heartbeat` | `claim` | `request` |
| `board_release` | `claim` | `note`, `request` |
| `board_submit` | `claim`, `branch` | `base`, `expected_head`, `request` |
| `board_bid` | `change`, `task`, `agent`, `minutes` | `cost`, `note`, `request`, `ext` |

Core scalar arguments are strings. `lease`, `minutes` and `cost` also accept JSON numbers; `ext` is an object.
Unknown fields, empty scalar values and option-like scalar values are refused. With several served projects,
the schemas also expose `project`; omit it when the server serves only one project.
That routing selector is checked separately as a served-project name.

### Work contracts, extensions and attribution

`task_export` returns the open work items of an approved change, subject to the normal plan, task and executor
eligibility checks. Its optional `task` selects one task. `executor` is an attribution request, not an identity proof.

- A tokenless caller means stdio or an HTTP server-token caller without an executor identity.
- A tokenless call must omit `executor`. A supplied value returns `executor_token_required` before export and
  creates no `task.exported` event.
- An identity-free export remains unattributed and emits no `task.exported` event. A configured executor
  registry can still require identity and return `executor_required`; use the matching executor token then.
- With an executor token, omitting `executor` uses that executor. An explicit different value is refused with
  `invalid_arguments`; the input cannot select another executor.

`task_export` and `board_claim` accept `ext` against the accepted plugins' task-extension schemas.
`board_bid` accepts `ext` against their bid-extension schemas. Namespace values preserve their JSON types:

```json
{
  "change": "add-export",
  "task": "1.2",
  "ext": { "economy": { "budget": 2, "labels": ["reviewed"], "urgent": false } }
}
```

The example requires an accepted plugin declaring that extension schema. Extension namespaces cannot replace
the transport's `project`, `executor`, `origin` or `request`. Unknown namespaces and invalid schemas are refused.

## 11.2. Connecting a client

Connect a client in the project or from another machine. The agent tools are:

- Claude Code;
- OpenCode;
- Cursor;
- Codex CLI;
- Qwen Code;
- GigaCode.

Register the server for the configured tools:

```bash
sdlc init --mcp          # writes the sdlc entry into the MCP configuration of each configured tool
```

The files are `.mcp.json`, `opencode.json`, `.cursor/mcp.json`, `.codex/config.toml`, `.qwen/settings.json` and
`.gigacode/settings.json` (chapter 10.1).

Claude Code asks once, in an interactive session, before it starts a project server.

### Clients outside the project

Name projects with `--project` when a client starts servers outside the project.
In Claude Desktop, edit `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "sdlc": {
      "command": "sdlc",
      "args": ["mcp", "serve", "--project", "C:\\work\\claims", "--project", "C:\\work\\billing"]
    }
  }
}
```

- With one project, the tools are exactly as in the project.
- With several, every tool takes a `project` argument: the project's `project.name` from `openspec/sdlc.yaml`, else
  its folder name. For stdio and server-token clients, `status` without it answers for all projects.
- An executor token defaults to its own project and refuses an explicit different project. It grants no authority
  for another served project, even when the executor names are the same.
- A folder that is not an sdlc project, or two projects with the same name, stop the server at start.
- Without `--project`, the server serves the folder it starts in.

### Your own script

Use the official SDK (`@modelcontextprotocol/sdk`):

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({ command: 'sdlc', args: ['mcp', 'serve'], cwd: '/work/claims' });
const client = new Client({ name: 'report', version: '1.0.0' });
await client.connect(transport);
const { structuredContent } = await client.callTool({ name: 'status', arguments: {} });
console.log(structuredContent.changes.map((c) => `${c.change}: ${c.stage}`));
await client.close();
```

Core tools return the matching operation's JSON as text content and structured content. A script can use the CLI
JSON to learn the result shape, while supplying the MCP tool's declared arguments and authenticated caller context.

### Remote clients over HTTP

Start the server with a token ([chapter 10.1](10-integrations.md#101-another-ai-system-reads-the-process)).
Then connect with the
Streamable HTTP transport and the token in the `Authorization` header:

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const headers = { Authorization: `Bearer ${process.env.SDLC_MCP_TOKEN}` };
const url = new URL('http://build-host:8765/mcp');
const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
const client = new Client({ name: 'report', version: '1.0.0' });
await client.connect(transport);
const { structuredContent } = await client.callTool({ name: 'health', arguments: {} });
await client.close();
```

The tools are the same as over stdio. A request without the token, or with another one, gets 401.

> [!IMPORTANT]
> Give a server token only to clients that may read the repository.

The server also accepts the token of an [executor](glossary.md): a person issues one with
`sdlc task executors token <id>` (a human-only command — the token is printed once and only its SHA-256 is kept
as `token_sha256` in `openspec/executors.yaml`). A request passes when its bearer token's SHA-256 matches a
`token_sha256` in a served project's registry. The registry is read on every request, so a reissued token or a
removed executor stops working at once. A broken registry fails closed for executor tokens while the server token
keeps working. `SDLC_MCP_TOKEN` is still required to start the server; an executor token alone does not start it.

## 11.3. Use cases

### The agent analyses the process itself

*Who:* the coding agent in its own session.

*How:* with the `sdlc` server registered, the agent calls `status`, `next`, `trace` and `audit` as tools instead of
shell commands. For example:

- "Which changes are stuck, and on whom?" — `next` for each change names the actor and, with `roles.yaml`, the people.
- "Does every requirement have a task and evidence?" — `trace` lists the gaps.
- "Where does our time go?" — `audit` gives the wait per gate, reworks with their reasons and first-pass verification.

*What you get:* the same answers as the CLI, as structured data the agent can reason over, with no decision within its
reach.

### An orchestrator hands out the work

*Who:* a script or an orchestrating agent that runs several coding agents.

*How:* it calls `status` for all changes and `next` for each of them, and sends every change whose next actor is the
agent to a free executor. A change whose next actor is a person is put on a list for that person. `instructions` gives
the executor the template and rules of the artifact it has to write.

*What you get:* the dispatch rule comes from the gates, not from the orchestrator's guess. An executor can never be
handed a step that belongs to a person.

The orchestrator can use `sdlc task export --change <id> --json` rather than build the work item itself. It
gives one work item per open task of an approved plan, in the contract `sdlc.task/1`. Each item contains:

- the task, risk and base commit;
- the plan's files and spec scenarios;
- the verify checks and forbidden paths;
- the branch and trailers for the result.

When the executor returns its branch, `sdlc task check-result --change <id> --branch <ref> --json` reports
missing trailers, unknown tasks and forbidden paths as problems, and files outside the plan as a warning. Neither
command merges or approves anything. With a registry (`openspec/executors.yaml`), `sdlc task executors` lists who
may take work and `task export --executor <id>` names the executor the branch comes back from. See
[Handing tasks to executors](05-guide.md#handing-tasks-to-executors).

### Other agents read the team's knowledge

*Who:* any agent or assistant connected to the sdlc server, even one that does not run the sdlc workflows.

*How:* the server offers these read-only resources:

- `sdlc://context/<file>` gives a context pack from `docs/context/` without its header.
  `_meta` has owner, source, updated and stale.
- `sdlc://spec/<capability>` gives a living spec.
- `sdlc://change/<id>/<artifact>` gives an active change artifact:
  intent, proposal, design, plan, tasks, review, verification or release.
- `sdlc://doc/<path>` gives `REVIEW.md`, `AGENTS.md`, `CLAUDE.md` and the AI-ready documents.

With several projects, the URI starts with the project's name: `sdlc://claims/spec/auth`.

*What you get:* the agent finds the domain rule, the requirement or the plan where the team keeps it, and sees which
knowledge is stale. State, configuration, the log, the inbox, the agents' own folders and anything outside the project
are never offered.

Packs can also come from the team's knowledge server: `sdlc context pull` writes them into
`docs/context/` (chapter 10.8). After review they are offered here like any other pack.

### A reviewer's assistant prepares the review

*Who:* the code owner's own assistant, for example Claude Desktop pointed at the project.

*How:* before reviewing, the person asks the assistant for a brief:

- `trace` for the change: requirements, tasks, commits and evidence, and the gaps;
- `audit` for the change: who approved what, the reworks and the verify attempts;
- `instructions review` for the review rules.

`sdlc review suggest` (CLI) says who should review in the first place.

*What you get:* the reviewer starts from the risk and the gaps rather than from a raw diff. Approving is still `sdlc
approve review` in their own terminal.

### A manager asks in a chat client

*Who:* a product owner or a release manager who does not use a terminal.

*How:* connect Claude Desktop to the project (11.2) and ask in plain words:

- "What blocks the release of add-export?"
- "Which gates are waiting for me?"
- "What did we rework this month, and why?"

The assistant answers from `next`, `status` and `audit`.

The assistant can connect over HTTP (`sdlc mcp serve --http`, 11.2), and it can also answer from
`explain` ("why is add-export stuck?"), `health` and `report`.

*What you get:* the process is visible to the people who decide, without asking a developer.

### Reports across the team

*Who:* a team lead or a PMO that wants one picture of many developers and repositories.

*How:* the process state lives in the repository (`openspec/`, `.sdlc.yaml`, the log), not on a developer's machine. A
central job therefore does not need to reach anyone's laptop. It checks out each repository (or its main branch) and
reads the state in one of two ways:

- through `sdlc mcp serve` started in that checkout, over stdio or over HTTP with a token (`--http`);
- directly with `sdlc status --json`, `sdlc audit --json` or `sdlc report --format json`.

It then merges the answers. `sdlc dashboard` builds the HTML page per repository.

*What you get:* team-wide reports from the source of truth, consistent with what each developer sees.

### CI status as gate evidence

*Who:* the verify gate.

*How:* describe the CI server in `mcp.servers` and add a `verify.mcp` check (chapter 10.3). `sdlc verify` asks the CI
server about the exact head commit and fails if the pipeline is not green. `sdlc verify --list` shows these MCP checks
(name, server, tool, required) next to the commands.

*What you get:* "CI is green" becomes recorded evidence, obtained by the CLI, not a claim by the agent. The same
pattern works for any system that can answer a yes/no question about a commit or a change:

- a security scanner: "no high findings for this commit";
- a test-management tool: "the regression suite passed";
- a change-management system: "change CHG-123 is approved".

For the release gate, the same checks go under `release.mcp`. `sdlc approve release` is refused while a required
release check fails (`release_checks_failed`, with the reason), and the results are kept with the approval.
`sdlc release check --change <id>` runs them beforehand, writes nothing, and the agent may run it while preparing
the release.

### Night runs and the inbox

*Who:* CI, or a person running `sdlc verify` outside an agent session.

*How:* the MCP results of such a run are written to `openspec/.sdlc/inbox/`. In the morning, the agent's session
starts with one line per open item and the agent works through them (`sdlc inbox list`, `sdlc inbox done <id>`).

When CI produces the results, CI has to commit the inbox files so the agent's checkout gets them.

*What you get:* failures found while nobody was watching reach the agent without anyone retelling them.

### Tools that belong to a stage

*Who:* the team lead.

*How:* give each server its `stages`:

- Jira for planning and deploy;
- the build server for build and test;
- the deploy server for deploy only.

Give each stage its skills and subagents in `stages.<stage>`. The workflows list them, and the hook denies a server
outside its stages in `block` mode.

*What you get:* the agent sees the right tools at the right time. A deploy tool cannot be reached while a change is
still being designed.

### Keeping risky servers away

*Who:* whoever adds a server to the registry.

*How:* run `sdlc mcp check` before adding a server. A warning that a server's tools can write files means it could
change files behind the hook's back: keep it out of the registry. Secrets stay out of the repository as `${VAR}`
references, and sdlc refuses a literal one. Answers that carry a secret are masked before they reach the evidence or
the inbox.

*What you get:* the integration does not open a way around the rules it is meant to support.

### Being told, not asking

*Who:* the agent and the people.

*How* (today):

- the session-start summary lists the inbox items and every gate that waits for a person;
- `sdlc next` names who acts;
- the project log (`openspec/.sdlc/log.jsonl`) records when a gate starts waiting for a person (`gate.<g>.awaiting`),
  every approval, verification and rework. A job that reads the log can notify a channel.
- `sdlc events summary` sends the daily summary to the receivers that ask for `summary.daily`, and a
  receiver with `chat:` mentions the people by their chat handles (10.11).

*What you get:* problems and waits surface by themselves inside the agent's session and in the log.

### Pushing events to a central server

*Who:* a team lead, a PMO, a chat bot that pings people.

*How:* describe the receiver once.

```yaml
project: { name: claims }
events:
  - server: central                  # a server of mcp.servers
    tool: report_event
    on: ["gate.*", "verify.*", "change.archived"]
    args: { team: payments }
gates:
  plan: { overdue_hours: 24 }        # optional: a plan approval waiting longer raises gate.plan.overdue
```

- After a command, sdlc calls the tool with `event: { id, project, event, change, gate, stage, at, sdlc, by,
  waitingFor }` and the static `args`.
- `stage` is the lifecycle stage of the gate: `plan` for intent, `design` for spec, `build` for plan, `test` for
  verify, qa and every `verify.*` event, `deploy` for review and release. Other events have no `stage`.
- `waitingFor` names the people from `roles.yaml` who may take a waiting gate, so the receiver can ping them.
- `id` is stable, so a receiver can drop repeats.
- A wait (`gate.<g>.awaiting`, `gate.<g>.overdue`) has the same id in every clone and in CI: it comes
  from `project.name` (when set), the change, the gate, the event and the digest, not from the time.
- A gate waiting past its `overdue_hours` raises `gate.<g>.overdue` once.
- Delivery takes at most 5 seconds and never fails a command. An event that could not be sent waits in
  `.git/sdlc/outbox/` (never committed) and goes with the next command or `sdlc events flush`, which a CI job or a
  scheduler can run. `sdlc events list` shows what waits.
- An event never carries an email, the text of a command or its output. A rejection or rework note is sent only to a
  receiver with `include_note: true`. Hook decisions are sent only when a pattern names them.

### A ready message

A receiver may set `message: <argument>`, for example `message: text`. sdlc then calls the tool with the static
`args` plus that argument set to one line of text, and without the `event` object. A Telegram bot's
`send_message(chat_id, text)` takes events directly, with no adapter:

```yaml
events:
  - server: telegram
    tool: send_message
    on: ["gate.*", "verify.*", "change.archived"]
    args: { chat_id: "-1001234567890" }
    message: text
```

- The text names the project, the change, the gate and the people by their names from `roles.yaml`, in the locale of
  the command.
- It never carries an email, a command or its output; a note is added only for a receiver with `include_note: true`.
- sdlc builds the text when the event is queued, so an event that waits in the outbox reads the same when it is sent.

### Chat handles, the daily summary and issues

These options help the receiver notify the right people:

- A receiver with `chat: telegram` also gets `waitingForChat`, the telegram handles of the people it waits for, from
  `people.<id>.chat` in `roles.yaml`; its text mentions them. A receiver without `chat` never gets a handle.
- `sdlc events summary` records `summary.daily` once per project and day. A receiver gets it only when its `on` names
  `summary.*` or `summary.daily`.
- The comment and the close of a linked GitHub issue, when a change is archived, wait in the same outbox when the
  server fails.
- The CI configuration from `sdlc ci init` runs `sdlc events flush` at the end, also when a check failed.

Chapter 10.11 has the configuration.

*What you get:* the central picture updates within minutes, and the people who must act are told.

## 11.4. Security model in short

The server shares process facts while keeping decisions with a person. Executor tokens have a narrow board scope.

### A representative works the board

For market placement, a person or lead agent opens an auction with `sdlc board auction`.
An executor token can call `board_bid` with:

- `change`, `task`, `agent` and `minutes`;
- optional `cost`, `note` and `request`.

The bearer token supplies the executor. The server offers no auction or award tool.
`board_claim`, `board_heartbeat`, `board_release`, and `board_submit` also accept `request` for
idempotent peer retries.

After a person or lead agent runs `sdlc board dispatch --change add-export --task 1.2 --executor swarm-a`,
the representative connects over HTTP with its executor token. It calls `board_list` to find the reservation,
then `board_claim` with `{ "change": "add-export", "task": "1.2", "agent": "leader-1" }`. The response
includes a secret claim id and the work item. It calls `board_heartbeat` with `{ "claim": "<id>" }` while
working, then `board_submit` with `{ "claim": "<id>", "branch": "<result-branch>" }`, or `board_release`
with `{ "claim": "<id>", "note": "<reason>" }`. `lease` on claim and `base` on submit are optional.
A representative that inspected the result passes its full commit SHA as `expected_head`; a branch that moved
since then is refused with `candidate_head_mismatch`, and the claim stays held. Before landing a commit, the
representative compares it with the `reviewCommit` of the review approval. That value vouches only for files outside
`openspec/`, so the representative checks the commit's `openspec/` paths itself.
The board write inputs have no `executor` field. The token supplies that identity and scopes calls to its project.
The server token and stdio can use `board_list` and the other core read tools, including `task_export` under its
attribution rules. Dispatch, reopen and gate decisions stay outside MCP.

- **Who can call the sdlc server:** over stdio, whoever can start a process in the project folder can read it.
  Over HTTP, a client needs to reach the port and hold the token from `SDLC_MCP_TOKEN`; otherwise it gets 401.
  Give the token only to clients that may read the repository. A person issues an executor token with
  `sdlc task executors token <id>`; only its SHA-256 is kept. Replacing or removing the executor revokes it at once.
- **What it can read:** the same as the CLI's JSON: change names, stages, people from `roles.yaml`, file paths in
  traces, audit history. Treat a connected chat client as someone with read access to the repository.
- **What it cannot do:** decide anything or run arbitrary commands. An executor token can write board state
  through the five board tools above; the server token cannot. Core scalar arguments that look like options are refused.
- **Where identity comes from:** the authenticated HTTP request supplies the project and executor. Process
  environment flags and tool arguments cannot manufacture that identity or change an MCP call into a person's CLI call.
- **What sdlc sends to other servers:** the arguments of your `verify.mcp` checks (`${HEAD}`, `${CHANGE}` and your
  literals) and the `${VAR}` values for that server. It also sends the `args` of `context.sources`, the owner and
  repository of `issues`, and the comment naming the archived change. Chat handles go only to a receiver that names
  their channel. A judge on a registry tool (`gates.<g>.judge`) gets the gate's rubric and its artifact text.

## 11.5. Limits today

These limits matter when you connect remote clients or rely on notifications.

- **One shared server token, plain HTTP.** `sdlc mcp serve --http` has no TLS. Between machines, keep it on a
  private network or behind a TLS proxy. To change the server token, restart the server with a new one. Executor
  tokens need no restart: a person reissues them with `sdlc task executors token <id>` or removes the executor.
- **Two core dispatch paths.** Board and task-export calls use returned services with the authenticated caller.
  Other core read tools run isolated CLI subprocesses and collect their JSON. Plugin tools also return values
  directly. No Commander presenter writes into the MCP server's stdout; stdout carries only protocol messages.
- **Overdue is noticed by the next command,** session start or `sdlc events flush`; there is no daemon. Run `sdlc
  events flush` on a schedule if you need it on time.
- **Tools and resources only.** The server does not offer MCP prompts.
- **The inbox travels by git.** Results produced in CI reach the agent only after they are committed.

## 📚 Terms

The [glossary](glossary.md) explains [MCP](glossary.md), [executor](glossary.md), [gate](glossary.md) and
[evidence](glossary.md).

## 📚 See also

- [Integrations](10-integrations.md) — configure servers, checks and event receivers.
- [Agent team](12-agent-team.md) — assign roles and stage resources.
- [User guide](05-guide.md) — see the full change lifecycle.

## Runtime plugin tools

Accepted enabled plugins expose namespaced tools such as `economy__read` with `{input:{}}`. These dynamic tools
are additional to the core inventory. Read operations are available to ordinary clients.
Executor tools require an HTTP token bound to the selected project and
registered executor. Mutations require a stable `request` in `p1.<unix-ms>.<32hex>` form; read tools reject it.
The executor comes from the token. With several projects, calls select `project`.
A person-only tool is hidden and a direct call is refused, even when a person starts the server.
Revocation and catalog freshness are checked again at invocation; a stale listing does not preserve authority.
Conflicting project catalogs cannot create ambiguous plugin tools. See [runtime plugins](33-plugins.md).
