# 4. Architecture of the `sdlc` harness (sdlc)

This page explains how sdlc connects OpenSpec, agent tools and process rules. It is a developer reference for the
data model, gate decisions, enforcement and CLI surfaces.

## On this page

- [OpenSpec compatibility](#42-compatibility-with-openspec-how-it-is-achieved)
- [Data model](#43-data-model)
- [Gates](#44-gates)
- [Deterministic enforcement](#45-deterministic-enforcement-hooks-and-plugin)
- [Agent integration](#46-agent-integration)
- [CLI commands](#47-cli-commands)
- [Trade-offs and limitations](#48-key-decisions-and-trade-offs)
- [Terms](#-terms)
- [See also](#-see-also)

## 4.1. The idea in one paragraph

**OpenSpec is the specification subsystem; sdlc is the process layer around it.** Unmodified OpenSpec handles spec
operations through its documented JSON contract (`@fission-ai/openspec`, ≥ 1.13.2):

- creating a change and giving artifact instructions;
- validation and delta merge.

The harness adds stages from the Anthropic playbook, gates with human approvals, verification evidence and review.
It also adds release gates, audit and deterministic enforcement. These work across Claude Code, OpenCode, Cursor,
Codex CLI, Qwen Code and GigaCode.

```
┌──────────────────────────── agents ─────────────────────────────┐
│ Claude Code: skills, /sdlc:* commands, subagents, hooks         │
│ OpenCode:    /sdlc-* commands, subagents, plugin .opencode/…    │
│ Cursor:      skills, /sdlc-* commands, subagents, hooks, a rule │
│ Codex CLI:   $sdlc-* skills, subagents, hooks, command rules    │
│ Qwen Code, GigaCode: skills, /sdlc-* commands, subagents,       │
│              hooks and deny rules in settings.json              │
└──────────────┬────────────────────────────────┬─────────────────┘
               │ call the CLI (--json)          │ sdlc hook <event>
┌──────────────▼────────────────────────────────▼─────────────────┐
│ sdlc CLI: lifecycle · gates · verify · review · policy · audit  │
│   ─ .sdlc.yaml (approvals, evidence, history)                   │
│   ─ openspec/sdlc.yaml (gates, roles, checks, enforcement)      │
└──────────────┬──────────────────────────────────────────────────┘
               │ new change · instructions · validate · archive
┌──────────────▼──────────────────────────────────────────────────┐
│ OpenSpec (unmodified): sdlc schema, deltas, living specs        │
└─────────────────────────────────────────────────────────────────┘
```

## 4.2. Compatibility with OpenSpec: how it is achieved

The harness keeps OpenSpec's layout and semantics while adding its own schema and records.

1. **The same `openspec/` layout.** An SDLC change is a regular OpenSpec change.
`openspec list/show/status/validate/archive` work with it as with a native change.
2. **Its own `sdlc` schema, not a fork.** `openspec/schemas/sdlc/` (copied by `sdlc init`) is a standard OpenSpec
schema: `intent → proposal → specs + design → plan → tasks`, `apply.tracks: tasks.md`. The instructions for proposal,
specs, design and tasks are taken from `spec-driven` and extended. That is why `/opsx:propose` also creates SDLC changes
when `sdlc` is selected as the default schema.
3. **Its own files, only next to OpenSpec's files:** `openspec/sdlc.yaml` (OpenSpec does not read it), `.sdlc.yaml`, and
the `verification.md`, `review.md`, `release.md` records in the change folder. OpenSpec ignores them and moves them into
the archive.
4. **Its own namespace in the agents:** `sdlc-*` skills (`$sdlc-*` in Codex CLI), `/sdlc:*` and `/sdlc-*` commands,
`sdlc-*` subagents. `openspec update` touches only `openspec-*`/`opsx*`, so `/opsx:*` can be installed alongside
(`sdlc init --opsx`).
5. **Existing OpenSpec projects:** `sdlc init` does not change the default schema. Changes on `spec-driven` are read
correctly: the `intent` gate is marked `n/a`, and the `plan` gate covers only `tasks`.
6. **The same semantics:** task progress is counted with the same regex as in OpenSpec; artifact statuses are computed
from the presence of files, in the same DAG order.

## 4.3. Data model

These files hold project configuration, change records and generated state.

| File | Owner | Contents |
|---|---|---|
| `openspec/config.yaml` | OpenSpec | default schema, `context`, `rules`; the harness respects them and passes them into the instructions |
| `openspec/sdlc.yaml` | harness | gates (with `min_approvals`, `auto_waive`), `rework.reasons` and `max_cycles`, roles, verification commands, review policy, release commands, enforcement, `questions`, `design` (debate lens), `health` thresholds, `cli`, `tools` (claude, opencode, cursor, codex, qwen, gigacode), `issues`, `context.sources`, `mcp`, `events`, `stages`, `board.market`, `team.mode`, `plugins`, `plugin_policies` and `loops` (budgets) |
| `openspec/explorations/<slug>.md` | agent + people | optional research and pressure test before intent; a change cites it with `--source-type exploration --source-ref openspec/explorations/<slug>.md` |
| `openspec/deferred-work.md` | team | registry of deferred decisions and findings (`D<n>`) |
| `openspec/roles.yaml` | people (maintainers) | optional: people (emails, SSH signing keys, chat handles per channel), roles, separation rules, signing mode; agents cannot edit it |
| `openspec/backlog.md` | people + CLI (agents only through the CLI; the hook denies their direct edits) | ordered backlog of planned changes: epics `E<n>` and items `B<n>` (one item = one future OpenSpec change); ids never reused; file order is priority; readiness is computed (outcome, acceptance, dependencies done), never stored; an item may link a GitHub issue (`Issue: GH-<n>`) or carry the source `alert:<id>`; every field the CLI writes is one line of plain text (no control, bidi or invisible format character, `src/core/plain-text.ts`) |
| `openspec/changes/<id>/sources/bmad/` | importer | retained BMAD source artifacts for an imported change |
| `openspec/schemas/sdlc/**` | harness → OpenSpec | schema and artifact templates |
| `openspec/changes/<id>/{intent,proposal,design,plan,tasks}.md`, `specs/**` | agent + people | artifacts (OpenSpec format) |
| `openspec/changes/<id>/.sdlc.yaml` | **CLI only** | `version` (4 for a dropped change, 3 with answers, 2 with rework or takeover, else 1), kind (with `kind_by_agent` when an agent chose it), risk, track, `track_suggestion`, source, approvals with digests (and `person` when `roles.yaml` exists; each decision carries `seq`, its order in the record; a review approval carries `reviewCommit`, the HEAD it was made on, when every file outside `openspec/` holds that commit's content, read as the verify fingerprint reads it: no index flag or stat cache is trusted, and files git ignores are not compared; it vouches for nothing under `openspec/`), reworks (`gates.<g>.rework` with its `cycle`), policy waivers (`waived.by: policy`), `answers` (a person's answers with the exact question text), `takeover` while a person holds the change, verify result, event history, `dropped` with the person, time and reason |
| `refs/sdlc/<change>/<gate>` (git) | **CLI only** | checkpoint: a snapshot commit of the working tree when the gate was approved, for `rework --reset`; branches and HEAD are never moved |
| `…/verification.md` | CLI + verifier | automatic evidence block (generated) + behavioral table by scenario |
| `…/review.md` | reviewer | findings `### F<n> [severity][pass] …` with statuses and `## Coverage` for passes and lenses |
| `…/release.md` | agent | changelog, rollout per environment, control bands, rollback |
| `openspec/.sdlc/manifest.json` | harness | sha256 of the generated files (edits by people are not overwritten), the sdlc version and the license they were created under |
| `openspec/.sdlc/log.jsonl` | **CLI only** | project log: setup, gate decisions, verify runs, archives, license changes, hook denials; each line has `sdlc` (the version) and `license` |
| `openspec/.sdlc/log.lock`, `board.lock`, `backlog.lock` and their `.writers` folders | **CLI only** | writer locks and the shared ownership fence; kept out of Git through `.git/info/exclude` |
| `openspec/.sdlc/log-spool/` | **CLI only** | log records that could not take a busy writer lock; the next writer appends them; kept out of Git; the hook refuses agent writes |
| `openspec/.sdlc/plugins/` | **CLI only** | runtime plugin registry, acceptance records, per-plugin stores, receipts and pending events ([plugins](33-plugins.md)) |
| `openspec/.sdlc/board.json`, `openspec/executors.yaml`, `openspec/.sdlc/team.json` | **CLI only** (the registry: a person) | the task board, the executor registry and the agent team record |
| `openspec/mandates.yaml`, `openspec/.sdlc/mandates.lock` | **CLI only** (`sdlc mandate`) | backlog mandates a person granted to named agents, with token digests and counts left, and their writer lock |
| `.git/sdlc/mandates.jsonl` | **CLI only** (`sdlc mandate`), outside git history | the mandate ledger: grants, revocations, spent and returned uses and the digest of each store the CLI wrote; it wins over the store |
| `docs/context/<name>.md` | people; `sdlc context pull` for `context.sources` | context packs with a header (owner, source, updated, fresh_days, stages); in git and reviewed like any file |
| `.git/sdlc/outbox/` | **CLI only** | events waiting for delivery, never committed; also the comment and the close of a linked GitHub issue |
| `REVIEW.md` | team | review policy (created once) |

The stage **is not stored anywhere**: it is computed each time from the artifacts and the gate records. So a manual file
edit or a `git revert` cannot put the "current stage" out of sync.

> [!NOTE]
> A stage comes from current artifacts and gate records, not a stored status field.

## 4.4. Gates

Each gate covers named artifacts and becomes stale when its covered content changes.

| Gate | Stage | What it covers | Who approves (default) | When it goes stale |
|---|---|---|---|---|
| `intent` | Plan | `intent.md` | product-owner | intent.md changed |
| `spec` | Design | `proposal.md`, `specs/**`, `design.md` | product-owner (+ tech-lead with `risk: high`) | any of them changed |
| `plan` | Build | `plan.md`, `tasks.md` (ignoring checkboxes) | engineer (+ tech-lead with `risk: high`) | the plan or the task list changed |
| `verify` | Test | automatic: all required checks passed, all tasks closed; with `verify.require_behaviour: true`, also one row of the behavioural table per spec scenario | — (`waive` with a reason is allowed) | the worktree content changed |
| `qa` | Test | optional (`gates.qa.required: true`; not shown otherwise): a person accepts `verification.md` and the recorded verify run | qa | a new `sdlc verify` run or `verification.md` changed |
| `review` | Deploy | `review.md` + code; pass/lens coverage and deferred links | code-owner; blocked by open `important` findings, missing required coverage or unlinked deferrals; waits for a required `qa` gate | the code or review.md changed |
| `release` | Deploy | `release.md` + code | release-manager (optional by default) | the code changed |

Mechanics:
- **Approval is bound to content.** `.sdlc.yaml` records the role, who (git identity), when, and the **sha256 digest**
  of the covered files. Any edit → status `stale` → a new approval is needed. Checkboxes in `tasks.md` are normalized:
  progress does not make the plan stale. The non-writing reads expose the digest: `report --json` gives it per gate with
  the approvals and stale approvals, and `next --me --json` per queued approval. `approve --expect-digest` compares it
  right after the gate is evaluated and refuses before anything is written (`src/core/expected-digest.ts`); the preview
  lists the same refusal. The `gate.<g>.approved` and `gate.<g>.rejected` log entries carry the digest as a field.
- **One-read snapshots.** `sdlc gate read <gate> --change <id> --json` captures normalized artifact texts during
  that evaluation's digest calculation. It does not reopen the files to build the response. The final provenance
  stamp is excluded; embedded stamp-shaped lines remain covered. Approval checks the version again after slow
  checks and compares the checkpoint's immutable artifact texts before recording its ref. Explicitly covered
  artifacts are included even when ignored by Git, using only the temporary index.
  Safe artifact links keep their raw Git representation; immutable comparison resolves their captured link
  chains and target bytes. Ignored targets are included as dependencies. Broken, cyclic or escaping links
  cannot prove artifact content. Every checkpoint attempt is followed by a digest recheck, including failures.
  The tracked task artifact uses checkbox normalization in every planning gate that covers it, including custom
  intent/spec mappings. Approval parsing validates known fields and preserves uninterpreted extensions on write.
- **Checkpoint reads across links and filters.** The checkpoint reader checks containment against git's top level
  plus the project's prefix, not against the root as given. A project opened through a junction or a symlinked root
  therefore approves normally. An absolute link target written through the given root is mapped onto the same path.
  A file matches when the evaluated text equals either its raw blob or the blob as git checks it out through its
  filters (`git cat-file --filters`), so an `ident` keyword passes and a forged one does not. Link targets are read
  unfiltered; when the filtered read fails, only the raw blob is compared.
- **Approval order for review and release.** These gates first compare `--expect-digest` with a first evaluation,
  so a refusal records nothing; then they record their own state writes (for example, a policy waiver), capture the
  raw tree, evaluate again and bind the approval to that second evaluation, which is compared once more. Edits by
  anyone else to the state file or the log during the approval are still refused. The gate's checkpoint ref moves
  only after the approval record is written, so a refused approval never leaves the ref on an unapproved snapshot.
- **Approval records the parser rejects.** A malformed entry never counts, but it is not erased: the writer keeps it
  in a write-only side table and writes it back unchanged, including the state copies made by `drop` and `archive`.
  `sdlc doctor` names each one with its change, gate and position. Malformed whole gates or approval-list
  shapes retain their original YAML bytes, including comments, across unrelated writes, drop and archive.
  A decision targeting that malformed gate refuses before state, log or checkpoint changes. Restore it from
  trusted human-reviewed history; it never supplies approval authority.
- **The worktree fingerprint for verify, review and release** is the git tree id of all files (tracked + untracked,
  excluding ignored files and `openspec/`). It is computed in a temporary index and does not depend on commits:
  committing verified code does not make the verification stale, while any change to the content does.
  Every tracked file on disk is read again: the temporary index trusts no cached stat data, `assume-unchanged` or
  `skip-worktree` bit of a file on disk, file monitor or `core.ignoreStat` (`src/core/fingerprint-index.ts`).
  So an edit of the same size within the same second, or a restored modification time, changes the fingerprint.
  A sparse checkout gets a fingerprint; a file that is absent from disk keeps its entry.
  Failed/empty index-path metadata or an unreadable index yields no fingerprint; it must not silently construct an
  unseeded tree that omits tracked ignored files. A legitimately absent index before staging and the relative
  index-path fallback for older Git remain supported. A run without a fingerprint, for example outside a git
  repository, is always failed. When the missing fingerprint is its only cause, the run carries the reason
  `fingerprint_unavailable` (`src/core/verify-reason.ts`). The rule holds when every required check and required MCP
  check passed, the run was not partial and at least one check ran. JSON, the stored record, the text, the verify
  gate, the stop-hook detail and the next hint then name the fingerprint instead of asking to fix the code.
- **One git runner** (`src/core/git.ts`, rules in `src/core/git-settings.ts`). sdlc starts git only there. An
  agent can write the repository's own git config and `.git/info/attributes`, so every git process runs without a
  file monitor, hooks, signature checks in `git log`, external diff or textconv. Hooks defined in config are
  switched off per event, and these settings go after a caller's own, so they win. A filter driver of the
  repository's config is emptied and not required, and so is one of a committed nested repository, which git
  status runs git in. A signature program set there is replaced by the person's global one or by git's default.
  Drivers of the global or system config, such as git-lfs, are kept: they are outside the project, and without them
  a gate checkpoint would hold large files whole. When the repository's config defines a git-lfs extension, every
  driver is emptied. A listing of these settings that fails refuses the command. Commands that only read settings
  run with the file monitor off and the rest as it is. Only `sdlc init` and `sdlc layout`, which write the person's
  history, run with the repository's settings. The settings and nested repositories are read once per folder in a
  process, from the repository's own index. Limits: a git too old to say where a setting comes from has every filter
  driver emptied. A nested repository that only a temporary index holds keeps its drivers; no command sdlc runs on
  such an index enters it. Fetching keeps the repository's transport settings.
- **Verify run records** (`src/core/verify-runs.ts`). Every `sdlc verify` run appends `verify.started` before its
  first check and `verify.passed` or `verify.failed` after its last, both with the same `run.id`. The start goes to
  the project log only, not to the change history in `.sdlc.yaml` and not to the event outbox. Receivers and the
  run count of `sdlc audit` still see one event per run. The finishing entry's `run` holds the start and end time,
  `duration_ms`, the fingerprint, the commit, `trigger`, `partial` and, per check, the name, duration, exit code and
  timeout flag. It never holds command text or output. `trigger` is `first`, `repeat` (same fingerprint as the
  previous finished run), `after_review`, `after_rework` or `changed`. A start without a finish counts as an
  unfinished run. Without `--change`, a run on branch `change/<id>` belongs to the active change `<id>`. The
  `ci-green` MCP check also keeps the provider's own run time as `provider_ms` when the answer gives it.
- **Verify rules: merge, unstable, reuse, remote.** Each rule has its own module.
  `src/commands/verify.ts` only joins them.
  - `src/core/verify-merge.ts` merges the results of several runs by check name on the same fingerprint.
    `allChecksPassed` is the gate: every required check has a passed result on the current fingerprint with an
    unchanged identity (command, `required` flag, remote mark; server, tool and arguments for MCP checks).
    An optional check needs a result there that was not cancelled; whether it passed does not count.
    Reuse uses the strict `allConfiguredChecksPassed`: every configured check passed.
    `mergeVerification` replaces only the checks that ran, so a partial run never passes alone.
    `failedSelection` picks what `--failed` reruns and refuses it with `--only`, with no record, on another
    fingerprint, after a check's identity changed and when nothing failed.
  - `src/core/verify-unstable.ts` parses `verify.unstable`, builds `SDLC_UNSTABLE_TESTS` and the digest of the list.
    It also gives the weakening warning for an added file. sdlc passes the list on and never skips a check.
  - `src/core/verify-reuse.ts` finds another change's passing run on the same tree when `verify.reuse` is on.
    It needs matching commands, timeouts and unstable digest, and a logged run that confirms each result.
    `--no-reuse`, `--only` and `--failed` never reuse, and the reused run is not counted in run summaries.
  - `src/core/verify-remote.ts` runs a `remote: true` command: a preflight on the HEAD tree, the three
    `SDLC_VERIFY_*` variables, the judge of the answer file and the log cut to its last 8 MiB. It never retries.
  - `src/core/verify-reason.ts` names the run reasons `remote_unavailable`, `remote_no_answer` and `remote_dirty`.
  - `src/core/verify-record-parse.ts` reads the stored verify record and drops every optional field that is not
    well formed, such as the per-result fingerprint, run id, attempt, timeout, remote log and `reused_from`.
  - `src/core/verify-names.ts` derives names for checks that have none and finds equal explicit names.
  - A `${HEAD}` MCP check (`src/mcp/checks.ts`) is called only when the recorded tree is the tree of HEAD.
    The tree of the commit is read with replacement objects off (`src/core/tree-commit.ts`).
- **Log spool** (`src/core/log-spool.ts`). A log record that cannot take a busy writer lock goes to its own file in
  `openspec/.sdlc/log-spool`. The next writer under the lock appends the records and removes the files.
  `sdlc doctor` counts the records that wait (`log_spool_pending`) and names any unreadable file.
- **Plugin slow close** (`src/plugins/runtime.ts`). A worker that closes after the cleanup budget no longer costs a
  finished result. The result is returned, the worker stays quarantined and `plugin_slow_close` goes to standard error.
- **Review round records** (`src/core/review-rounds.ts`). `sdlc review check` appends `review.round` when it sees a
  new pair of source fingerprint and review.md digest for the change. The entry's `round` holds the number `n`, the
  fingerprint, the digest (sha256 of review.md with line endings normalized) and the counts `total`, `open`,
  `blocking` and `open_by_severity`. Severity keys are only `important`, `nit`, `pre-existing` and the
  `review.block_on` values; any other word counts under `other`, so no text of review.md reaches the log. The entry
  is written after the check's verdict; a failed write leaves the output and the exit code as they are. `review.*`
  is not in the default event patterns, so a receiver gets rounds only when it asks for them.
- **Check runtime and containment.** Windows requires PowerShell with `Add-Type` and a kill-on-close Job Object.
  Its absolute executable path and private startup readiness protocol separate the 30000 ms initialization
  ceiling from the real command deadline. Missing PowerShell, execution policy, Constrained Language and
  Add-Type/job failures refuse startup without granting a pass. Windows timeout cleanup uses the owned process
  handle, never a PID. POSIX cleanup requires `ps -A -o pid=,ppid=,pgid=`; handled `SIGINT` and `SIGTERM` reach
  the owned group and finish bounded cleanup, killing or resuming known frozen descendants. A known shell exit
  retains its code after bounded process and pipe cleanup; lingering pipes alone never create a timeout.
  Required cleanup failures still fail verification. An already detached, reparented POSIX orphan outside the
  owned group may survive, and unhandled `SIGKILL` cannot guarantee cleanup.
- **Separation of duties: agents.** `approve`, `reject`, `waive`, `track set`, `tests unlock`, `archive --force`,
  `license set`, `backlog move`, `backlog drop`, `roles migrate` and the other person's commands of `HUMAN_COMMANDS`
  (4.6) refuse to run in an agent session (`CLAUDECODE=1`, `OPENCODE=1`/`AGENT=1`, `SDLC_AGENT`, `CURSOR_AGENT=1`,
  `CODEX_CI=1`/`CODEX_SESSION_ID`, `QWEN_CODE=1`/`QWEN_CODE_SESSION_ID`; `src/core/agent-env.ts`). Hooks also stop the
  agent from calling the commands in `HUMAN_COMMANDS` and from editing `.sdlc.yaml`, `openspec/roles.yaml` and the
  project log `openspec/.sdlc/log.jsonl`. Backlog priority and dropping an item are human product decisions.
  The one bounded exception is a mandate (see "Mandates" under CLI commands): a person grants it ahead of time, and
  the named agent moves or drops open items of its epics with `sdlc mandate move|drop`, never with `backlog move|drop`.
- **Separation of duties: people.** Without `openspec/roles.yaml`, `roles.<role>: [emails]` in sdlc.yaml limits the set
  of approvers, and without a list any person with a git identity can approve (convenient for small teams). With the
  file (`src/core/roles.ts`), the git email names a person, the gate needs one of that person's roles, and
  `checkApproval` applies the separation rules against the change's recorded approvals and its code authors
  (`changeAuthors`: commit authors and `Co-authored-by` since the review base, files outside `openspec/`).
  `sdlc approvals verify` (`src/commands/approvals.ts`) finds the commit that introduced each approval record
  (`git log -S<timestamp>`) and checks its SSH signature against an `allowed_signers` file built from the people's keys;
  `roles.yaml` commits are checked against the maintainers of the previous version. The hook denies agent writes to
  `roles.yaml`. with the file, `team accept` needs `maintainer` and `backlog move`/`drop` need `product-owner`
  (`missing_role` otherwise). See [8. Roles, separation of duties and signed approvals](08-roles-and-signing.md).
- **Tracks:** `full` (all gates) and `lite` (intent and spec are optional, the change starts with the plan) for bug
  fixes, refactorings and minor work.
- **Process hygiene:** after a rework, an approval with the digest approved before it needs a note
  (`src/core/approval-hygiene.ts`); `gates.<gate>.auto_waive` turns into a policy waiver during evaluation
  (`src/core/auto-waive.ts`; not for verify, review, release, nor for a kind chosen in an agent session, recorded as
  `kind_by_agent`); the rework record counts its `cycle`, and at `rework.max_cycles` the next action becomes a person's
  `review-scope` (`src/core/rework-limit.ts`); approvals propose a commit with an `SDLC-Approval` trailer.
- **Loop budget:** the optional top-level `loops:` section of `sdlc.yaml` sets `review_rounds` and `verify_runs` per
  change (`src/core/loop-budget.ts`). The module reads the section itself, so `parseConfig` and the hook never see it.
  - A bad value gives no budget of that kind; `sdlc doctor` reports it and `sdlc status` warns.
  - When a budget is reached and the step would be the agent's, the step becomes a person's `loop-budget`.
  - It wraps the whole advice chain, so an agent step made by the judge, debate or draft-intent rules is caught too.
  - `verify_minutes` and `comparable_min` feed a split proposal (`src/core/split-estimate.ts`): an estimate from
    archived packages shown as a warning in status, next and the plan approval; it never changes the next step.
  - A person's own step stays and gets a warning; `sdlc health` reports `discipline.loop_budget`.
- **Pace:** the optional top-level `pace:` section (`parallel_items`, `release_days`, `release_tags`) is read the same
  soft way by `src/core/pace.ts`. `next --json` and `status --json` carry a `pace` object with the round budget
  (`loops.review_rounds`, else 3 as advice), the changes in progress and the last release. Releases come from
  `src/core/release-history.ts`: matching git tags and archived changes with an approved release gate.
  `sdlc doctor` reports bad keys through `src/core/doctor-pace.ts`; `config propose` refuses them.
- **Answers:** `sdlc answer` (human-only, in HUMAN_COMMANDS) writes the answer into the artifact and an `answers` entry
  into `.sdlc.yaml` (artifact, exact question text, answer, who, when, `seq`); `sdlc approve intent|spec` refuses with
  `open_questions` while a question of intent.md, proposal.md or design.md has no matching entry (`src/core/answers.ts`,
  `open-questions.ts`); the check runs at approval, so earlier approvals stand.
- **Base drift:** on spec approval, the digests of the main specs that the change modifies are recorded. If another
  change has modified them in the meantime, `status` warns. The archive also warns and records that drift.
  Recorded keys that are not safe capability names are skipped.
- **Gate modules:** the lifecycle code (`src/core/lifecycle.ts`) is split into one module per gate. Nothing changes in
  behaviour.
- **The judge:** `gates.<g>.judge` (parsed in `src/core/judge-config.ts`) adds a blocker to an approval gate
  (`src/core/judge-gate.ts`, wired into `planning-gates.ts` and the next-step chain). `sdlc judge` records verdicts in
  `.sdlc.yaml` under the gate, each bound to the digest of the gate's artifacts; only a passing verdict for the current
  digest, or `max_loops` failing ones, clears the blocker. The approval itself is unchanged: the judge is evidence, a
  person approves. A command judge runs with `SDLC_AGENT=judge`.

`sdlc new` records a `track_suggestion`; a person confirms or changes it with `sdlc track set <full|lite> --change <id>`
before plan approval. Agents are refused by the CLI and hook. `review.passes` and `review.lenses` define required
perspectives. `sdlc review check` checks `## Coverage` counts and evidence for zero findings; new projects require
coverage, while existing projects warn until `review.require_lens_coverage: true` is set. A `deferred (D<n>)` finding
must link to an open item in `openspec/deferred-work.md`.

With no active change, `sdlc next` proposes the next ready backlog item (`sdlc backlog start <B-id>`).
`sdlc backlog start` creates the OpenSpec change (source `backlog` / `B<n>`) and a draft `intent.md`. When that change
is archived, the linked backlog item is marked `done`.

## 4.5. Deterministic enforcement (hooks and plugin)

The policy engine applies the same rule classes across supported agent tools.

One engine (`src/core/policy.ts`) and one dispatcher (`sdlc hook pre-tool | session-start | stop`):

| Rule | Class | Behavior |
|---|---|---|
| Code cannot be written without an approved plan (`require_approved_plan`) | process | `warn`: a reminder to the agent once per session; `block`: deny |
| Agent writes to living specs (`living-specs`) | process | Remind in `warn`, deny in `block`; `sdlc archive` merges approved delta specs |
| Agent writes to an uncreated change (`change-not-created`) | process | Remind in `warn`, deny in `block`; create with `sdlc new` or `sdlc backlog start` |
| Protected paths (`protected_paths`) | hard | deny |
| Tests locked (`sdlc tests lock` during a bug fix) | hard | deny edits to `test_paths` |
| Agent approves a gate / edits `.sdlc.yaml`, `openspec/roles.yaml` or the project log | hard | deny |
| Agent edits the guard's own configuration (`openspec/sdlc.yaml`, `.claude/settings*.json`, `.opencode/plugins/sdlc.js`, `.mcp.json`, `opencode.json(c)`, `.cursor/hooks.json`, `.cursor/mcp.json`, `.codex/hooks.json`, `.codex/config.toml`, `.codex/rules/sdlc.rules`, `.qwen/settings.json`, `.gigacode/settings.json`, the generated `sdlc-*` files, the manifest, the review policy, the sdlc schema, `openspec/config.yaml`; user-level `~/.claude/settings.json`, `$CLAUDE_CONFIG_DIR/settings.json`, `~/.config/opencode/opencode.json(c)`, `$OPENCODE_CONFIG`, `~/.codex/config.toml` and `~/.codex/hooks.json` (or under `CODEX_HOME`), Cursor's `~/.cursor/hooks.json`, `~/.qwen/settings.json`, `~/.gigacode/settings.json`), by edit or shell; runs `sdlc uninstall`, or `sdlc init`/`update` with flags that weaken the guard (lower mode, fewer tools, `--no-hooks`, another `--cli`) | hard | deny (rule `guard-config`; the CLI refuses with `agent_cannot_weaken_guard`); `init`/`update` without such flags still restore the files |
| Agent adds a key, token or password in an edit or a shell write (`secret_allow` exempts test data) | hard | deny (rule `secret-in-edit`; the reason names the kind and the file, never the value) |
| Agent calls a registry MCP server outside its `stages` (`mcp.servers`) | process | `warn`: a reminder; `block`: deny (rule `mcp-stage`) |
| Agent attribution in the log | audit | CLI entries in an agent session add optional `agent`; `by` remains the git identity |
| Production release without authorization (`release.commands`) | hard | deny until there is a `release` approval or `SDLC_RELEASE_APPROVAL` |
| Stopping without fresh verification (`verify_before_stop`) | optional | Claude Code, Codex CLI, Qwen Code, GigaCode: `Stop → decision: block`; Cursor: stop answers a `followup_message`; OpenCode: none. A change that cannot be evaluated (an unreadable artifact, a link out of its folder) blocks the stop with the change and the error code; a repeated stop (`stop_hook_active`) is not blocked again |
| Session context | — | Claude Code, Codex CLI, Qwen Code, GigaCode: `SessionStart.additionalContext`; Cursor: sessionStart `additional_context`; OpenCode: `experimental.chat.system.transform` |

`enforcement.mode: off | warn | block`. In `warn`, the hard rules still apply. If the CLI is absent, hooks allow the
action and `sdlc doctor` reports the problem.

A read with a null or descriptor redirect remains allowed when the command has no other write. An unresolved copy
source or destination is denied with the operand named; a found state copy takes priority.

The destination of `cp`, `mv`, `install`, `ln` and `link` is read as GNU tools read their arguments:

- a value glued to its option counts, so `cp a -t.claude` is `cp a -t .claude`;
- an unambiguous prefix of a long option is that option, so `--targ` is `--target-directory`;
- options may stand after the operands, so in `install a dest -m 644` the destination is `dest`, not `644`;
- `--` ends the options.

An option the hook does not know, or an ambiguous prefix, makes it treat every word as a possible destination. An inline string matching
state only as a glob is denied with the string named and a suggestion to put the script in a file.

#### Limits of a static reading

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

A copy through a variable is refused when the hook cannot tell its source or destination, with one exception: every
variable of the copy has an exact value. A value is exact when one plain assignment of a literal stands before every
use, at the top level, separated only by `;` or a new line, and nothing assigns, unsets or declares the variable
again. Then the copy is judged as if the value were written out, so `BASE=/tmp/r; cp -r src "$BASE/"` is allowed and
the same copy into `.claude` gets the refusal of `cp -r src .claude/`. The copy stays refused when a value outside
the project resolves into it through a link or a junction. A command with any of these has no exact values:

- a pipe, `&&`, `||` or `&`;
- a group, a subshell, a function or a compound command;
- a backslash, a substitution or a default such as `${T:-x}`;
- a `cd` or a command that makes a link;
- a use of the variable outside double quotes, such as `$BASE/x`, because bash splits and globs it;
- a PowerShell or cmd assignment.

So `BASE=/tmp/r; cp -r src "$BASE/"; find "$BASE" | sort` stays refused because of the pipe at its end, even though
the pipe only reads. Run the copy as its own command and the listing as another.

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

A failed check follows each tool's hook behavior:

- The OpenCode plugin and Claude Code hook retry once, then block with the reason. OpenCode on Windows can kill a
  check after a few milliseconds.
- Cursor's edit and shell hooks are `failClosed`. An unavailable hook or missing CLI blocks the call.
- Codex CLI, Qwen Code and GigaCode allow a call when a hook fails. The `sdlc` command itself answers `deny` when
  its pre-tool hook fails to load or throws. A missing CLI or timeout can still let a call through.
- Inside the CLI, a project without `openspec/sdlc.yaml` answers "allow". So does an internal error inside a
  check, and `sdlc doctor` reports it.
- A `sdlc.yaml` that exists but fails to load answers "deny" with the rule `config-load`, in every host. The reason
  names the file, the error code, the fix and `sdlc doctor`. Only a raw `enforcement.mode` that reads exactly `off`
  still allows. Session start gets one line; the stop gets one reminder, and none once the stop hook is active.

**Claude Code:** `SessionStart`, `PreToolUse` (`Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell|mcp__.*`; PowerShell
and MCP tools) and `Stop` are merged into `.claude/settings.json`. The response uses the
`hookSpecificOutput.permissionDecision/additionalContext` format. Other hooks are left untouched. The harness recognizes
its own handlers by the `sdlc hook` command.

The Claude Code plugin runs the same PreToolUse check through `hooks/pre-tool.sh` so the plugin directory can follow it.
The script retries a failed check once and then blocks the call with the reason; without the CLI, it exits quietly.

**OpenCode:** `.opencode/plugins/sdlc.js` is loaded automatically:
- `tool.execute.before` calls `sdlc hook pre-tool --agent opencode`; a denial is thrown as an exception;
- `tool.execute.after` appends the reminder to the tool output (this is how "warn" is implemented in OpenCode);
- `shell.env` marks the agent's shell (`SDLC_AGENT`).

OpenCode has no Stop hook, so `verify_before_stop` does not apply there.

### MCP in both directions

- **Server** (`sdlc mcp serve`, `src/mcp/server.ts`; tools in `src/mcp/tools.ts`): low-level SDK `Server`.
  The read tools are `task_export`, `board_list`, `status`, `next`, `instructions`, `trace`, `audit`, `help`,
  `guide`, `explain`, `health` and `report`. An HTTP executor token adds board claim, heartbeat, release, submit
  and bid; accepted plugins add `<plugin>__<tool>`. Board and export tools call services in-process; the other read
  tools run the CLI with `--json` in a child process. No decision is a tool.
- **HTTP transport** (`sdlc mcp serve --http <host:port>`, `src/mcp/http.ts`): the same server and tools over MCP
  Streamable HTTP at `/mcp`. Each request passes four checks before it reaches MCP: the path (only `/mcp`, else 404),
  the bearer token (else 401), the `Origin` header against the listen host and port, against DNS rebinding (else 403),
  and the body size (at most 1 MiB, else 413). The bearer token is the server token from `SDLC_MCP_TOKEN` (an exact
  match), or an executor's token: its SHA-256, compared in constant time, must equal a `token_sha256` of a served
  project's `openspec/executors.yaml`, read on every request — a reissued token or a removed executor stops working at
  once, a broken registry fails closed for executor tokens only. An authorized request's executor identity
  `{ project, executor }` reaches `createServer` as a typed caller; the server token gives an empty one, and tool
  arguments can never set it. The server token is required on localhost too and has at least 16 characters; without it
  the server does not start (`token_required`). It is never a flag and is never printed. The listen URL goes to stderr.
- **Client** (`src/mcp/`): the CLI connects to the registry servers for `sdlc mcp check` and for `verify.mcp` checks.
  The result is evidence written by the CLI, so an agent cannot forge it. Outside an agent session, results are also
  written to `openspec/.sdlc/inbox/` for the next agent session.
- **Registry** (`mcp.servers` in `openspec/sdlc.yaml`): laid out into `.mcp.json`, `opencode.json`, `.cursor/mcp.json`,
  `.codex/config.toml`, `.qwen/settings.json` and `.gigacode/settings.json`, for the configured tools. Entries written
  by sdlc are tracked in the manifest. Secrets are only `${VAR}` references, checked with the patterns of the
  `secret-in-edit` rule.
- **When a wait is recorded** (`src/core/awaiting.ts`, `src/core/policy.ts` `stopCheck`): the session-start and Stop
  hooks record `gate.<g>.awaiting` for every active change whose next step is a person approving `<g>`, unless the
  log holds that wait already. The entry carries `approvals`, the approvals the gate holds for the digest; a gate
  that still waits after an approval gets a new entry with the higher number. The hooks pass `hook: true`, so the
  recording writes the log only and never a policy waiver into `.sdlc.yaml`. A failed write leaves the hook's
  answer unchanged. `sdlc audit` reports each approver's wait in `metrics.approverWaits`
  (`src/core/approver-waits.ts`).
- **Events and the outbox** (`src/mcp/events.ts`, `src/mcp/outbox.ts`): an event is queued in `.git/sdlc/outbox/` and
  delivered to the receivers whose `on` matches; what fails waits for the next command or `sdlc events flush`. a wait
  (`gate.<g>.awaiting`, `gate.<g>.overdue`) gets its id from `project.name` (when set), the change, the gate, the event
  and the digest, not from the time, so every clone and CI send the same id; every other event keeps an id of its own
  entry. Chat handles (`src/mcp/event-chat.ts`) are queued per channel, only for the channels that receivers name, and
  each receiver gets only its own channel's part. `sdlc events summary` (`src/commands/summary-daily.ts`) builds
  `summary.daily` from the report model and records it once per local day in the project log; `summary.*` is not in the
  default patterns of a receiver.
- **Issues through the outbox:** `sdlc backlog import --issues` calls `list_issues` on the server that `issues.server`
  names. Archiving a change whose backlog item has `Issue: GH-<n>` queues `add_issue_comment` and `update_issue` (state
  closed) in the same outbox, so a failing server never fails the archive, and `sdlc events flush` delivers later. sdlc
  holds no GitHub token; the server does.
- **Context pull:** `sdlc context pull` is the only command that reads the knowledge server. It writes
  `docs/context/<name>.md` with the usual header, and `sdlc instructions` keeps reading files, offline. A failing source
  leaves its file as it was; a name that is not a plain file name, or a server outside `mcp.servers`, is refused before
  anything is written.
- **Alert intake:** `sdlc triage intake` (`src/commands/triage.ts`) parses one alert from stdin and adds a backlog item
  with the source `alert:<id>`; the backlog's duplicate check on the source makes a repeat answer `duplicate: true`. It
  never sets the order.

See chapter 10 for the user's view.

## 4.6. Agent integration

Adapters render shared workflows for each tool.

One adapter per tool (`src/integrations/<tool>.ts`; Qwen Code and GigaCode share `qwen-family.ts`) renders the same
workflow templates and subagents. The table covers the first two tools; the paragraphs after it cover the others, and
the [Supported tools](05-guide.md#supported-tools) table in the guide compares all six.

| | Claude Code | OpenCode |
|---|---|---|
| Workflows | skills `.claude/skills/sdlc-<id>/SKILL.md` (`/sdlc-<id>`) + commands `.claude/commands/sdlc/<id>.md` (`/sdlc:<id>`) | commands `.opencode/commands/sdlc-<id>.md` (`/sdlc-<id>`), `$ARGUMENTS`, no `agent:` |
| Skills | `.claude/skills/` | **the same files**: OpenCode reads `.claude/skills/`. `.opencode/skills/` is used only if Claude is not selected (otherwise: duplicate names and a random winner) |
| Subagents | `.claude/agents/sdlc-{verifier,reviewer,researcher,simplifier,health,advocate}.md` (`tools: Read, Grep, Glob, Bash`) | `.opencode/agents/sdlc-*.md` (`mode: subagent`, a `permission` map; a Claude-style `tools:` line would break OpenCode startup) |
| Rules | hooks in `.claude/settings.json` | plugin `.opencode/plugins/sdlc.js` |
| Distribution | project-level install **or** the Claude Code plugin from this repository's marketplace (`/plugin install sdlc@sdlc`) | project-level install |
| Question tool | AskUserQuestion (2–4 choices) | `question` (choices + free text) |
| Todo list | TodoWrite mirrors `tasks.md` during `/sdlc:build` (`tasks.md` stays the source of truth) | `todowrite` mirrors `tasks.md` during `/sdlc-build` |
| Live CLI injection | inline live output of `sdlc … --json` in `/sdlc:status`, `/sdlc:next`, `/sdlc:help` via the tool `!` injection (fallback: run the same command) | same `!` injection form |

OpenCode's `permission` map gives read-only agents `edit: deny`, `bash: allow`, and `webfetch: deny`.
An ordinary file write through bash is not refused; the sdlc plugin checks writes that matter.

### Cursor

The adapter creates:

- skills in `.cursor/skills/sdlc-<id>/SKILL.md` and thin commands in `.cursor/commands/sdlc-<id>.md`
  (`/sdlc-<id>`);
- read-only subagents in `.cursor/agents/sdlc-*.md` and an always-applied rule in `.cursor/rules/sdlc.mdc`;
- the MCP server in `.cursor/mcp.json` and hooks in `.cursor/hooks.json`.

The hooks call `sdlc hook <event> --agent cursor`: sessionStart, preToolUse without a matcher and with `failClosed`,
beforeShellExecution and stop. `src/hook-cursor.ts` maps Cursor's payloads, using `workspace_roots` for the project
and checking a Delete as `rm -r`. It answers in Cursor's JSON format. `CURSOR_AGENT=1` marks the agent's terminal.
See [15. Cursor IDE](15-cursor.md).

### Codex CLI

The adapter creates skills in `.agents/skills/sdlc-<id>/SKILL.md` (`$sdlc-<id>`) and subagents in
`.codex/agents/sdlc-*.toml`. Read-only roles use `sandbox_mode = "read-only"` in `developer_instructions`.
Hooks in `.codex/hooks.json` call `sdlc hook <event> --agent codex` for SessionStart, PreToolUse and Stop.
PreToolUse has no matcher. Codex uses Claude Code's payload and answer formats; `apply_patch` text arrives in
`tool_input.command`.

`.codex/rules/sdlc.rules` has a `forbidden` `prefix_rule` for each person's command, using the configured `cli`.
MCP servers are `[mcp_servers.<name>]` tables in `.codex/config.toml`. `src/integrations/codex-toml.ts` merges
tables and only replaces or removes those sdlc wrote. `CODEX_CI=1` or `CODEX_SESSION_ID` marks the agent's shell.

`src/core/policy-shell-writes.ts` sends shell writes through the plan gate and locked-test rules. It covers:

- redirections and `tee`/`cp`/`mv`/`install`;
- PowerShell `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `New-Item`, `Copy-Item`, `Move-Item`,
  `Rename-Item` and `[IO.File]::WriteAll*`;
- their aliases `sc`, `ni`, `cpi`, `mi`, `copy` and `move`;
- commands inside `Start-Process` and `Invoke-Expression`.

`src/core/policy-shell-tools.ts` adds `git checkout`/`restore`/`mv`/`apply`, `patch`, downloads to a file
(`curl -o`, `wget -O`) and inline `node`/`python`/`perl` code, within the bounds stated there.

See [16. Codex CLI](16-codex.md).

### Qwen Code and GigaCode

One adapter renders `.qwen/` or `.gigacode/` with:

- skills in `<dir>/skills/sdlc-<id>/SKILL.md` and thin commands in `<dir>/commands/sdlc-<id>.md` (`/sdlc-<id>`);
- subagents in `<dir>/agents/sdlc-*.md`, with `disallowedTools` on read-only roles;
- hooks and `mcpServers` in `<dir>/settings.json`.

The SessionStart, PreToolUse (without a matcher) and Stop hooks call `sdlc hook <event> --agent qwen|gigacode`.
`permissions.deny` has `Bash(<cli> <command>[ *])` for every person's command. The tools send Claude Code's
`run_shell_command`, `write_file` and `edit` payloads and read its answers. `QWEN_CODE=1` marks the agent's shell.
GigaCode is experimental and checked against its formats only. See [17. Qwen Code and GigaCode](17-qwen-gigacode.md).

The nineteen workflows are:

- `config`, `help`, `guide`, `next`, `status`, `health`, `adopt`, `team`, `backlog`, `explore`;
- `intent`, `spec`, `plan`, `build`, `verify`, `review`, `release`, `archive`, `triage`.

With `team.mode: solo`, init also installs five execution-role guidance skills (`src/team/solo.ts`): the analyst,
architect, developer, tester and reviewer `sdlc-role-*` skills.

Their bodies are short (3–5 KB versus 10–22 KB in OpenSpec). The agent gets state, templates and instructions from
the CLI at run time (`sdlc status/next/instructions --json`).

Templates are written once (`assets/workflows/*.md`) and rendered for each surface. `{{cmd:x}}` references become
`/sdlc:x`, `/sdlc-x` or, in Codex, `$sdlc-x`; `{{tool:ask}}` and `{{tool:todo}}` name each tool's question and todo
tools; `{{input}}` becomes `$ARGUMENTS` or a description, and `sdlc` becomes the configured prefix
(`npx --no-install sdlc` for a local install).

An answer in chat is never an approval: gate approvals, `track set`, `backlog move`/`drop`, `license set` and other
human decisions are commands the person runs in their own terminal. Offer the choice, explain the consequences, and give
the exact command.

`HUMAN_COMMANDS` (`src/core/human-commands.ts`, read by `src/core/help-catalog.ts`) drives `sdlc help` (actor: human)
and hook denials. It includes:

- `approve`, `reject`, `rework`, `waive`, `drop`, `tests unlock`, `track set`;
- `config apply`, `config dismiss`, `board recover`, `plugins accept`, `plugins revoke`, `plugins recover`;
- `backlog move`, `backlog drop`, `mandate grant`, `mandate revoke`, `license set`, `roles migrate`, `takeover`,
  `release-control`;
- `uninstall`, `team accept`, `answer`, `ci init`, `task executors token`.

## 4.7. CLI commands

The CLI exposes the lifecycle, project setup, reporting and executor interfaces.

### Command surface

The commands include:

- Setup and lifecycle: `init [--statusline]`, `update`, `uninstall`, `new`, `status [--markdown]`, `help [topic]`,
  `statusline`, `next`, `instructions`, `approve|reject|waive`, `roles check|who|migrate`, `approvals verify`,
  `tests lock|unlock`, `verify [--list|--check]`, `review context|check|suggest`, `validate`, `archive`.
- Reporting and policy: `audit`, `log`, `layout check|scaffold|adapt|convert`, `report`, `dashboard`, `license [set]`,
  `doctor`, `hook`, `plugin build`, `ci init`, `team sync|list|check|accept`, `answer`, `rework`, `takeover`,
  `release-control`, `mandate grant|revoke|list|move|drop`.
- Integrations: `mcp serve [--http]|check`, `inbox list|done`, `events list|flush|summary`, `triage intake`,
  `context pull`, `task executors [token]|export|check-result`,
  `board list|dispatch|claim|heartbeat|release|submit|reopen`, `judge --gate <g>`.
- OpenSpec: `openspec …` passes through to the bundled OpenSpec.

Supporting implementations include:

- `audit --export <dir>` uses `src/core/evidence-export.ts` and signatures from `approval-signatures.ts`, shared
  with `approvals verify`.
- `changelog` uses `src/core/changelog.ts` and `readChangeDeltas`.
- The `prepare-commit-msg` git hook in `src/integrations/git-hook.ts` is a POSIX script mirroring `agent-env.ts`.
  A test keeps them in sync.
- `health` uses `src/core/health/` to collect findings by area. `signal.ts` logs `health.degraded` and
  `health.recovered` and builds the session-start line.
  - The delivery area is a pure function of a delivery history at a time (`delivery.ts`). `delivery-history.ts`
    reads releases, changes, commits with an `SDLC-Change` trailer on the base branch, review rounds from the log
    and ready backlog items once per run.
- `explain --change <id>` uses `src/core/explain.ts` to read the lifecycle view without writing.

Every command except `statusline`, `dashboard`, `mcp serve`, `hook` and `openspec` has `--json` diagnostics with
`{severity, code, message, fix}`, as in OpenSpec.

The shared views evaluate each change on its own (`src/core/evaluate-each.ts`):

- `next --me` and `board list` report a change that cannot be evaluated once and keep showing the others; their JSON
  gains an `errors` list, present only when it is not empty;
- the statusline adds a count of such changes;
- `sdlc status` keeps its own message for a broken change.

Planning commands include:

- `sdlc explore <slug> | list`, `sdlc track set <full|lite> --change <id>` and `sdlc defer add | list | close`;
- `sdlc backlog add | epic add | epic edit | list | next | edit | start | move | drop | done | import --issues`;
- `sdlc import bmad <path> (--change <id> | --to-backlog) [--dry-run]`.

BMAD PRD, SPEC and architecture spine map to intent, proposal, specs, design and deferred work. With `--to-backlog`,
BMAD epics or tickets (or a PRD/SPEC) become backlog epics and items. Imported change artifacts start without
approvals and require `sdlc validate`.

### Extension packs

`src/team/pack-contents.ts` reads fetched lenses, workflows and checks. It computes their digest and refusal
problems, including `pack_not_pinned` and `pack_forbidden_command`. The latter uses the hook's human-command match
in `src/core/human-command-match.ts`.

`sdlc team accept --pack` (`src/team/pack-accept.ts`, a person) records the source and digest in
`openspec/.sdlc/team.json`. `src/team/pack-effect.ts` activates contents only while the fetched copy has that
source and digest. Lenses join `review.lenses`; workflows become generated skills through
`src/integrations/pack-workflows.ts`, owned by the manifest. Checks run after `verify.commands` with
`SDLC_AGENT=pack-<name>`.

**The task contract.** `sdlc task export` and `sdlc task check-result` are the interface to executors of any
type. A work item follows the contract `sdlc.task/1`, and the check answers a result; both shapes are published as
JSON Schemas, `schemas/contracts/task.schema.json` and `schemas/contracts/result.schema.json`, so an executor can be
built and tested against them. Export reads the change: the open tasks of `tasks.md`, the plan's files, the spec
scenarios, the verify commands, the forbidden paths and the base commit. It refuses unless the plan gate is approved
and fresh (`plan_not_approved`). Check-result reads the commits of the returned branch, their `SDLC-Change` and
`SDLC-Task` trailers and the files they touch, against the change's tasks, the plan and the forbidden paths. The
files come from a NUL-separated `git diff --name-status --no-renames --no-relative --ignore-submodules=none`
listing (`src/core/changed-paths.ts`); the flags pin the local settings that change the listing, so neither
`diff.renames`, `diff.relative`, `diff.ignoreSubmodules` nor a `.gitmodules` `ignore` entry can hide a path. A
rename gives both paths under their real names, and a moved submodule pointer is listed at its path. A listing that
cannot be read or parsed is the problem `diff_unavailable`, never an empty change. Both
commands are read-only and are not in `HUMAN_COMMANDS`; merging, verification and review stay the usual steps.

**The executor registry.** `openspec/executors.yaml` (`src/core/executors.ts`) is a state file a person fills:
each executor has a type (`representative`, `board`, `market`, `mesh`), a `max_risk` and optional `kinds` and
`capabilities`. The module parses it once at the boundary; any problem is `executors_invalid` naming the executor
and the field. `executorRefusal` is the single allowed-check: risk order `low < medium < high`, the change risk at
most `max_risk`, the kind in `kinds` when given; export and check-result share it. `sdlc task executors` lists the
 registry. `task export --executor` hands work to it with an `SDLC-Agent: <executor>/<agent>` trailer and a
 `task.exported` log entry per task. `check-result` wants that trailer on every commit. It can report
 `missing_agent`, `unknown_executor` or `executor_not_allowed`; each check logs `task.result_checked`.
 Being a state file (`STATE_FILES`, the
`policy-shell` regexes, the `hook.executorsIntegrity` deny reason), the registry is off-limits to agents.

**Mandates.** `openspec/mandates.yaml` (`src/core/mandates.ts`) holds the backlog mandates a person granted. Each
mandate records:

- one agent and its epics;
- the decisions `move`, `drop` and `epic-status`, one or more;
- a count of 1 to 100 and the count left;
- an expiry at most 30 days ahead;
- the SHA-256 of a token that `mandate grant` prints once (`src/core/tokens.ts`, shared with the executor and MCP
  HTTP tokens).

The store is parsed at the boundary. Only a missing store is empty; an unreadable or invalid one refuses every use
with `mandates_invalid`, and `writeMandates` parses its own output before writing. An unreadable store has its own
message. `grant` and
`revoke` are in `HUMAN_COMMANDS` and need a product-owner with `roles.yaml`. `mandate move`, `mandate drop`
(`src/commands/mandate.ts`) and `mandate epic-status` (`src/commands/epic-status.ts`) refuse a person. `src/core/mandate-token.ts` takes `SDLC_MANDATE_TOKEN` when the CLI
starts (`run()` in `src/cli/index.ts`) and deletes it from `process.env`, so no process the CLI starts inherits it.
`sdlc hook` enters through `bin/sdlc.js` without `run()` and keeps the environment it was given.
For an agent the commands take `openspec/.sdlc/mandates.lock` and match the agent name and the taken token in
constant time. The lock is in the local git exclude when git allows it, and doctor inspects it. They check the
state, the decision, the count and the epic. A move must also end in a covered epic, and the item must be open.
They spend one count before the backlog change and log `backlog.moved` or `backlog.dropped` with
`mandate: { id, grantedBy }`. A change that fails gives the count back only when `openspec/backlog.md` is
byte-identical to its state before. A change written before a later step failed stays counted and is logged with
the mandate. A revoke note is trimmed and must be plain text (`src/core/plain-text.ts`).
The fallback agent name `agent` never matches. A use holds the backlog lock, taken after the mandates lock, from its
check to its change, so a person's `backlog` command at the same moment waits for it.

**Mandate ledger.** Each CLI write of the store first appends what it records to
`<git common dir>/sdlc/mandates.jsonl` (`src/core/mandate-ledger.ts`). It records a grant with its count and the
digest of its fixed fields, a revocation, and a spent or returned use. Each record holds the SHA-256 of the store
it writes. The ledger is outside git history, so a revert, a checkout or a stash does not change it. It wins over
the store: a mandate it records as revoked is revoked, and a mandate has no more left than its count minus its
spent uses. The worktrees of one repository share the ledger. A project in a subfolder of its repository has its
own file, named after its folder. The folder is named as the disk names it, so a link to the project or a Windows
short name finds the same file. sdlc finds the ledger without the agent's `GIT_DIR`-like variables. When git
cannot name the git directory, every mandate command refuses with `mandates_ledger_unavailable`.

A store whose digest is none the CLI wrote was changed outside sdlc. A use refuses with `mandates_store_changed`. A
person's grant or revoke refuses too and names the mandates the ledger has no grant for and those whose fixed fields
differ. With `--accept-store` the person accepts the store, and the ledger starts those mandates as they are. A
mandate the ledger holds but the store lacks is listed as not in the store, and a revoke of its id is recorded in
the ledger alone. A new mandate's id is new to the store and to the ledger. A line that is not a record refuses
every mandate; a last line without its newline is an append cut short and is dropped. The ledger is per machine.
A project without a ledger of its own takes the store as it is only when `<git common dir>/sdlc` holds no other
ledger, as in a fresh clone. When it holds one, git may name another top for the project, for example through
`core.worktree`. A store with mandates then counts as changed, and every mandate in it as not granted here, until a
person accepts it. Accepting starts a new ledger, which does not hold the other ledger's revocations. A known limit
remains. An agent can write a `commondir` file into `.git`, or a `.git` into a subfolder project. Either moves the
whole ledger folder. sdlc then finds no ledger at all and takes the store as it is. A revoked mandate can then be
used again.
The hook guards the ledger and `.git/sdlc` of a project at the top of its repository. In a linked worktree or a
subfolder project the ledger is outside the project folder, where the hook does not reach.

**Backlog lock.** Every command that changes `openspec/backlog.md` reads, checks and saves it while holding
`openspec/.sdlc/backlog.lock` (`src/core/backlog-lock.ts`). Two additions with one source at the same moment make
one epic or item and refuse the other with its duplicate code; no id is given twice or lost. A writer that waits
more than 10 seconds is refused with `writer_locked` and writes nothing. The lock is re-entrant within one process,
is a state file the hook guards, sits in the local git exclude when git allows it, and doctor inspects it.
One use of a mandate (the check, the spent count, the refund and the record of a change that stands) is in
`src/commands/mandate-use.ts`, shared by move, drop and epic status.

**Epic status.** How an epic is going is kept as `Status:` lines under the epic heading in `openspec/backlog.md`
(`src/core/backlog-epic-status.ts`), oldest first. Each line holds:

- the state: `on-track`, `at-risk` or `blocked`;
- the time and the author;
- the mandate id, for an agent's assessment;
- the item counts of that moment by status;
- an optional plain-text note.

Author and note are JSON strings. Only a line in the exact form sdlc writes, before the epic's first `###` heading,
is an assessment; any other line is kept as written. `backlog epic status` is a person's command in
`HUMAN_COMMANDS` and needs a product-owner with `roles.yaml`. `mandate epic-status` (`src/commands/epic-status.ts`) is the agent's, under a mandate that allows
`epic-status` over that epic; it spends one count and changes no item. Both log `backlog.epic.status`.

Market state and request receipts are parsed with other `board.json` fields at the boundary.
`board-market.ts` settles elapsed auctions during locked board commands and logs one award or expiry.
`board-requests.ts` keeps a command, argument digest, response and exit code for 24 hours; an identical
retry replays its response without another write. The read-only board snapshot projects auctions and
elapsed awards without changing the file or log. HTTP `board_bid` derives the executor from its token.

### The task board

`src/core/board.ts` holds the rules. `src/core/board-store.ts` holds the file and lock;
`src/commands/board.ts` holds the CLI. The board includes open tasks of active changes whose plan gate is open.
It uses the same `planOpen` rule as export and stores them in `openspec/.sdlc/board.json` with
`{version: 1, claims, dispatches, auctions, requests}`. A broken file is `board_invalid` and is never reset.
Writes use `openspec/.sdlc/board.lock` and exclusive creation, with a shared ownership fence for acquisition
and recovery. Writers record a PID, nonce and operating-system process birth identity when available.
Only proven dead/different instances are reclaimed; a partial publication requires 120 seconds and the fence.
Age alone never displaces a live or unknown legacy owner. Normal contention retains about ten seconds of
headroom. `doctor` reports the complete ownership digest; a person may run
`sdlc board recover --expect-owner sha256:<64-hex>` after inspecting it. Unknown live ownership requires
confirmed quiescence and manual recovery, never a forced automated takeover. Read-only listings project an
atomic board snapshot without taking the writer lock or settling stored decisions.
Both files are state files under `STATE_FILES`, the `policy-shell` regexes and `hook.boardIntegrity`. They are
kept out of Git through the repository's local exclude file (`.git/info/exclude`), together with `log.lock`,
unless `openspec/.sdlc/.gitignore` already lists them. A claim holds a lease (default 900 s, at
most a day) that `heartbeat` renews and `release` ends; `submit` runs `checkResult` and wants every commit's
`SDLC-Agent` executor to be the claim's (`wrong_executor`, added to `result.schema.json`). Expiry is computed on
read — no timer: lease commands drop held claims whose lease passed and log one `task.lease_expired` each;
the claim record stays as a tombstone, so the event logs once and heartbeat still answers `claim_expired`. The
other log events are `task.claimed`, `task.released` (the note as detail) and `task.submitted` (branch + head
sha); heartbeats log nothing. A submitted claim stays recorded for reopening. The board
approves nothing and decides no gate. `src/core/board-reopen.ts` reopens only a submitted claim, retaining its
branch, agent and reason as a terminal `reopened` attempt. List derives `attempts`, `lastReason` and sorted
`excluded` executors from those records; a new claim carries `previousAttempts` in its work item. Escalation
refuses the same executor on a later claim. The log adds `task.reopened` with the reason and `task.escalated`
when requested. Reopen is available to agents too, so its board decision is not a gate approval or rejection.

## 4.8. Key decisions and trade-offs

These choices keep the process compatible with OpenSpec and git.

Dispatches live beside claims in `board.json`, parsed at the boundary and updated under the same board lock.
`src/core/board-dispatch.ts` expires reservations on the next board command and logs each expiry once.
The HTTP MCP server derives the executor and project from the bearer token. It lists board write tools only
for executor callers; claim management checks ownership inside the board lock. The server token and stdio
can list the board but cannot call a write tool. No MCP tool handles dispatch or a human decision.

| Decision | Why | Cost |
|---|---|---|
| OpenSpec as a dependency, not a fork | compatibility, and OpenSpec's fixes to the delta merge come for free; OpenSpec ships releases every 1–2 weeks | a subprocess per operation (~0.2–0.4 s) |
| A custom schema instead of custom formats | `/opsx:*` and `openspec` keep working | some instructions depend on the OpenSpec version (pinned to ≥ 1.13.2) |
| State in `.sdlc.yaml`, not in `.openspec.yaml` | OpenSpec rewrites its metadata through zod and drops unknown keys | one more file in the change folder |
| Digests instead of "approved" flags | an approval cannot "survive" an edit to the artifact | fixing a typo requires a new approval |
| Git tree id instead of "HEAD + diff" | a commit does not make verification stale | without a complete fingerprint, verification is not fresh and code-bound approvals have no digest |
| Hooks allow when the CLI, the project or `sdlc.yaml` is missing; deny with `config-load` when `sdlc.yaml` exists but cannot be read or loaded, unless its raw mode is `off`; allow on any other internal error | a missing installation does not paralyze work, and a broken or refused setting does not open a hole | an internal error inside a check still allows, and `sdlc doctor` reports it; without the CLI the rules do not apply (`doctor` catches this; Cursor's `failClosed` hooks block instead); a check that exceeds the hook timeout (30 s in Claude Code and Codex CLI) is still allowed by Claude Code, Codex CLI and Qwen Code themselves |
| Identity = git user | zero infrastructure | a git email can be forged by a person with access to the repository; `roles.yaml` with `signing: required` and `sdlc approvals verify` in CI close this, together with branch protection (see the playbook) |

## 4.9. Limitations and what comes next

These are current limits of the integrations and command surface.

- OpenCode has no equivalent of the Stop hook; the plugin also has no `ask` decisions (only allow/deny).
- Approvals fail closed in two checkpoint cases:
  - an LFS artifact without git-lfs or without its local object, unless the worktree holds the pointer;
  - an `ident` artifact with `core.autocrlf=true` (the Git for Windows default).
- An artifact that is an absolute link to a target outside the root as given (for example git's top level reached
  through another path while the project is opened through a junction) is approved without a checkpoint: the
  approval is recorded and its digest binds it, but no checkpoint ref is written for that gate.
- OpenSpec stores/multi-repository setups are not supported yet (pass-through commands work; gates are evaluated against
  the local root).
- Continuous evals (Stage 4) and monitoring control bands (Stage 6) are described in the `archive`/`triage` workflows,
  but there are no separate `eval`/`bands` commands yet.
- GitHub Issues are linked through the team's GitHub MCP server: an import into the backlog, and a comment and a close
  when the change is archived. Jira and ServiceNow still work through `--source-ref`/`--source-url`, the team's MCP
  registry and `verify.mcp` checks; there is no two-way sync of their tickets.
- Limits left by the verification release:
  - A project whose hooks run an older sdlc than the one that wrote `sdlc.yaml` can lock its agent out. The older
    sdlc refuses `verify.unstable` and `verify.reuse` as unknown keys.
  - With `enforcement.mode: off` an agent could plant both a passing record and its log entry, which reuse would trust.
    That mode already lets an agent write any record, and reuse stays off unless a person enables it.
  - Under heavy load a plugin result that arrives after its deadline still fails as a timeout.
- Possible next steps: `sdlc eval`, checking code against living specs, a PR bot that uses `status --markdown`.

## 📚 Terms

The [glossary](glossary.md) explains OpenSpec, delta, living spec and gate. It also defines guard, hook and digest.

## 📚 See also

- [User guide](05-guide.md) — follow a change through the gates.
- [Roles and signed approvals](08-roles-and-signing.md) — see how people authorize decisions.
- [AI-ready project](07-ai-ready-project.md) — set up the project layout.

## 4.10. Runtime plugin boundary

Accepted `sdlc.plugin/1` packages run as bounded Wasm workers through `src/plugins/`. The guest imports only
host-owned memory; core owns activation, authorization, validated effects, state revisions and event provenance.
Pure hooks prepare outside board locks; core revalidates snapshots before mutation and retains all core denials.
Own state/receipts/pending events live under guarded `openspec/.sdlc/plugins/`; the project log is a projection.
This relies on Node/V8 and the OS, with bounded linear memory/deadlines, without an OS sandbox, total-process
memory cap or universal power-loss durability. Runtime packages differ from editor plugin distribution.
Queue admission, worker/schema/Wasm startup, guest execution and cleanup have separate bounded phases;
hook preparation shares one thirty-second ceiling across retries. MCP caller identity reaches board/export
services as a host-owned value from the actual token and served project; environment variables cannot
impersonate that caller. These services return values and do not invoke stdout-printing CLI handlers.
See [runtime plugins](33-plugins.md) for the exact ABI, limits, permissions and rollback.
