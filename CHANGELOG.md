# Changelog

All notable changes to sdlc. Versions follow [Semantic Versioning](https://semver.org/); while the major version is 0, a minor version may change behavior.

## 0.41.0 — 2026-12-24

### Added
- How an epic is going. A person records it with `sdlc backlog epic status E5 --state at-risk --note "..."`; the
  states are `on-track`, `at-risk` and `blocked`. An agent records it with `sdlc mandate epic-status E5 ...` under a
  mandate granted with `--decision epic-status`, which opens no move or drop. Each assessment is a `Status:` line
  under the epic heading in `openspec/backlog.md` with its state, time, author, the mandate of an agent, the item
  counts at that moment and the note; `sdlc backlog list --json` shows the last one as `status` and all of them as
  `statusHistory`. Only the exact form sdlc writes is an assessment; other `Status:` lines stay as written.
- `sdlc mandate grant` and `sdlc mandate revoke` take `--accept-store`, to write over a mandates file changed
  outside sdlc after reading what changed.

### Changed
- **BREAKING:** revocations and spent uses of mandates are kept in a ledger in the git directory
  (`.git/sdlc/mandates.jsonl`, shared by the worktrees of a repository; a project in a subfolder has its own). A
  revert, a stash or an older checkout of `openspec/mandates.yaml` no longer brings back a revoked mandate or a spent
  count. Mandate commands now need a git repository: without one, or when git cannot name the directory, they refuse
  with `mandates_ledger_unavailable`. A mandates file changed by hand is refused at use with
  `mandates_store_changed`; a person's grant or revoke on it is refused, naming the mandates not granted here and
  those altered after their grant, unless `--accept-store`. `sdlc mandate list` reports what changed and lists a
  mandate the ledger holds but the file lacks. The hook refuses an agent's write to the ledger.
- **BREAKING:** everyone who revokes mandates needs 0.41.0 before a mandate with `epic-status` is granted: 0.40.x
  refuses the whole mandates file once it holds that decision.
- Every write of `openspec/backlog.md` holds one lock (`openspec/.sdlc/backlog.lock`), so concurrent additions are
  neither duplicated nor lost. A command waits up to 10 seconds for another writer and is then refused with
  `writer_locked`, writing nothing. Commands with several steps (start, link, import, and archive or drop of a
  change that came from the backlog) take the lock before they read and check. `sdlc doctor` reports the lock.
- Backlog text is plain: a title, goal, outcome, acceptance line, source or note that holds a control, bidi or
  invisible format character is refused with `invalid_option`. Text already in the file is read as before. GitHub
  issue titles and alert titles have such characters replaced by a space instead, so one issue cannot stop an
  import.
- A BMAD import whose `tickets.toml` repeats an epic id or an entry id is refused with `invalid_tickets`, naming the
  file and the id, before anything is written; an import is checked whole before its first write.

### Security
- Every git process sdlc starts runs without the file monitor, hooks (in the hooks folder or defined in config),
  filter drivers or diff drivers an agent set in the repository's git settings, nested repositories included. A
  person's `sdlc verify` and `sdlc approve` ran them before. Filter drivers of the global or system config, such as
  git-lfs, are kept unless the repository adds a git-lfs extension; signature programs of the repository are
  replaced by the global ones. A driver name holding `=` refuses the command with `unsafe_git_settings`, as does a
  settings listing that fails. `sdlc init` and `sdlc layout` keep the repository's settings for the person's own
  commits.

### Fixed
- A mandated move or drop whose backlog change stands after a later step failed is logged with its mandate; one
  whose result could not be read back is logged as outcome unknown.
- A mandates file that cannot be read right now gets its own advice (a folder gets another) and is kept; the advice
  for a broken file warns that an older copy brings back revocations.
- A failed git exclude update no longer stops mandate writes.
- A revoke note and a mandated drop note refuse control and bidi characters.

### Known limits
- The mandate ledger is per machine: another clone does not know this clone's revocations until the commit of the
  mandates file arrives, and reverting it there brings the mandate back.
- In a linked worktree, and for a project in a subfolder of its repository, the ledger sits outside the project
  folder, where the hook's check does not reach it; a program an agent runs can remove any ledger, as any state file.
- An agent that writes a `commondir` file into `.git`, or a `.git` into a project in a subfolder, moves the whole
ledger folder. sdlc then finds no ledger and takes the mandates file as it is, so a revoked mandate can be used again.
- A lock release that throws after a mandated change leaves the use spent with no record.
- A nested repository that only a temporary index holds (not committed) keeps its filter drivers; no command sdlc
  runs on such an index enters it. Fetching keeps the repository's transport settings.
- A git setting changed while one sdlc process runs is not seen by that process.
- Repeated epic slugs and repeated SPEC or PRD keys in a BMAD import, and ids beyond the safe integer range, are not
  refused yet.

## 0.40.1 — 2026-12-21

### Added
- `sdlc board submit --expected-head <sha>` and the MCP tool argument `expected_head` bind a submission to the
  commit the caller inspected. A branch whose head is another commit is refused with `candidate_head_mismatch`, and a
  value that is not a full lower-case SHA with `invalid_expected_head`; the claim stays held. The MCP tool passes the
  value whether it answers in process or by running the CLI. A submit without it behaves as before.
- `sdlc approve review` records `reviewCommit`, the HEAD the decision was made on, when every file outside
  `openspec/` holds that commit's content. The working tree is read the way the verify fingerprint reads it, so
  `skip-worktree` or `assume-unchanged` bits, a file monitor or stale stat data cannot hide an edit. Otherwise it
  records none, says the decision is not bound to a commit, and `--json` answers `reviewCommit: null`; committing
  the work and running the same approve command again binds it. A record whose `reviewCommit` is malformed is not an
  approval; records without it stay valid.

### Changed
- **BREAKING:** `sdlc mandate move` checks the epic the item is moved into as well as the one it is in. A move by
  `--epic`, or beside an item of another epic or of no epic, that would leave the mandate's epics is refused with
  `mandate_out_of_scope` and spends no use. A mandate that moved items out of its epics now needs to cover the
  destination epic too.

### Fixed
- The result check of `sdlc task check` and `sdlc board submit` lists a branch's commits by their ids and reads each
  message on its own. A commit message carrying the separators of a combined log could add an old commit to the list,
  and the board recorded the last listed commit as the submitted head. The head compared and recorded is now the
  commit git resolves for the branch.

### Known limits
- `reviewCommit` vouches only for files outside `openspec/`. A commit can carry other content under `openspec/`
  (roles, mandates, specs, change records) than the person's disk held; a caller that lands the commit checks those
  paths itself.
- Files git ignores are not compared, as in the verify fingerprint.
- `reviewCommit` is a record for callers such as Agent Space; sdlc itself does not compare it with what is archived
  or landed.
- A caller that reads `reviewCommit` with a 40-digit pattern treats a SHA-256 repository's commit as unconfirmed.
- Git settings an agent writes in the repository (a clean filter) can still run inside a person's approve process,
  as before this release.

## 0.40.0 — 2026-12-18

### Added
- `sdlc backlog epic add` takes `--source-type` and `--source-ref`, like `sdlc backlog add`. Adding a second open
  epic with the same source is refused with `duplicate_epic` and names the epic that exists, so a caller that lost
  the answer can repeat the call without creating a second epic. `sdlc backlog list --json` shows `source` on each
  epic that has one. A source reference is trimmed and NFC-normalized for epics and items, so a retry with spaces
  or another Unicode form finds what the first call made.
- Backlog mandates. A person grants one named agent a bounded right to reorder and drop backlog items:
  `sdlc mandate grant --agent <name> --decision move --decision drop --epic E5 --count 10 --expires 7d`. The
  decisions are only `move` and `drop`; the count is 1 to 100 and the expiry at most 30 days. With `roles.yaml` only a
  product-owner grants or revokes. The grant prints a token once and stores only its SHA-256.
- The named agent, with the token in `SDLC_MANDATE_TOKEN`, runs `sdlc mandate move` and `sdlc mandate drop` on open
  items of the covered epics. Each use spends one count and is logged with the mandate id, the person who granted it
  and the agent. `sdlc mandate list` shows every mandate with its state; `sdlc mandate revoke` (with an optional
  `--note`) ends one at once.
- The sdlc CLI takes `SDLC_MANDATE_TOKEN` out of its own environment when it starts, so verify checks, the judge
  and MCP runs never see the token. Give it to the agent's mandate commands only, never to a whole session.
- `sdlc backlog move` and `sdlc backlog drop` stay a person's commands, and no mandate opens approvals, test
  unlocks, tracks, answers, configuration or the license. `openspec/mandates.yaml` is sdlc state: the hook refuses an
  agent's write to it.

### Known limits
- The token lives in the agent's process environment; a process that can read it can use the mandate within its
  bounds. An agent working through a shell can pass it only before the one command, so the token is in its
  transcript. `sdlc hook` keeps the environment it was given. The store is not signed, and with
  `enforcement.mode: off` an agent can write it.
- A move or drop that was written but could not be read back keeps its use spent and leaves no log record.
- A store that cannot be read right now, for example one another process holds open, is refused with the advice for
  a broken store, which says to restore it from git. Keep the file instead: an older copy brings back revocations
  not yet committed. On Windows such a process blocks a revoke until it lets go.
- A project reached through a link from another git repository cannot grant, revoke or use a mandate
  (`local_ignore`).
- Git commands the hook allows, such as a stash, can bring back a spent count, as they can a revocation.
- A revocation is a change to a tracked file: reverting the commit that holds it brings the mandate back.
- The backlog takes no lock, so a person's backlog command at the same moment as a mandated use is not ordered with it.
- Two uses at the same moment: the one that waits too long for the lock is refused with `writer_locked`, not
  `mandate_spent`; neither spends a use it did not make.
- A hand-written code block left open in `openspec/backlog.md` can hide the items after it once a move or drop
  rewrites the file; the use stays counted. An item with a status sdlc does not know counts as open.

## 0.39.1 — 2026-12-16

### Security
- sdlc runs git for an A2A agent's workspace from the project's own repository: it finds the workspace as a linked
  worktree registered in the project's git dir, never through the workspace's `.git`, and pins every call (no
  fsmonitor, no hooks, no submodule recursion, no inherited `GIT_*`). In 0.39.0 an agent that wrote only its
  workspace could replace that `.git` so that the person's `sdlc board sync` ran a command, or point it at the
  project's git dir so that the next `sdlc board send` switched the person's checkout. A result lands only from the
  workspace bound at send, checked again before landing.
- An A2A result is built without `git add`: git only lists the changes, and sdlc reads each changed file itself and
  writes it as a blob. A nested repository, a symbolic link, a file that is not a regular file or a file name with
  characters that cleaning would remove refuses the send or the result.
- Text from an A2A agent, its card and the team registry reaches people as one plain line: control, format,
  direction, default-ignorable and unassigned characters become spaces in questions, options, verdict reasons,
  error messages and file names. A card whose version or skill id holds such a character, or whose version is longer
  than 128 characters, is refused with `a2a_card_invalid`; an agent context id with one is refused.
- One task at a time per workspace folder: a second send while the first is being sent is `a2a_workspace_busy`, and
  two executors on one folder, or one workspace inside another, are `executors_invalid`.

### Known limits
- A2A executors are unavailable in projects with submodules: the workspace is refused with `a2a_workspace_invalid`.
- `git status` on the workspace still follows a `.git` that the agent planted in a folder replacing a tracked file;
  on Windows that can be a network connection to a host the agent chose. A directory the agent swaps for a junction
  or symbolic link while the result is read can bring a file from outside the workspace into the result commit, when
  the agent runs as another user. On POSIX the result's file mode ignores `core.fileMode`, a file name that is not
  valid UTF-8 is left out, and a FIFO swapped in during landing can stall it. Until a later release reads the
  workspace without git, use A2A executors only with agents you trust.
- Filters and line-ending settings from your own git config apply to agent files as the agent's `.gitattributes`
  selects them.
- A repository whose file list exceeds 64 MiB is refused.

### Changed
- `sdlc guide executors` has a worked example from a real run: Reckon serve as the executor, SkillForge as the team
  registry, from the card check to the review pass. The guide says to commit the log and the verification evidence
  before `sdlc review a2a`, because the agent reviews the committed tree, and that an agent must be active in the
  registry to be served.
- The documentation has a worked example of an external A2A agent taking one task, from the workspace and the card
  to the review, with the refusals a team meets and the safety model. The SkillForge page explains what the
  registry adds for A2A agents and the order of checks, and the course has a lesson on A2A executors.
- The handbook and the guide describe `sdlc board sync --wait` as it works: it stops when the agent needs a person
  or finishes, and the next brief carries only the agent's own reasons. A review pass keeps the agent's text,
  hidden characters included. The `executors.yaml` examples of the handbook and the course parse as written.

## 0.39.0 — 2026-12-14

### Added
- An A2A agent can be an executor. `openspec/executors.yaml` takes `type: a2a` with `card` (or `registry`),
  `token_env`, `workspace`, `skill`, `review_skill`, `dialect` (`plain` or `reckon`) and `card_sha256`.
  `sdlc task executors check` fetches the card read-only (private addresses only, no redirects, 64 KiB, 5 s) and
  prints its digest; `sdlc task executors accept --expect-digest` is a person's command. Every A2A call fetches the
  card again and reads the token only after the digest matches.
- `sdlc board send --executor <a2a executor>` claims the task, puts the executor's workspace on the task branch and
  sends the whole task: the item, every scenario in full, the plan's files and proof, the forbidden paths and, on a
  resend, the last attempt's reasons. `sdlc board sync` follows the A2A task: a completed task's result lands once as
  a commit under the same checks as any executor's, a failed one releases the claim with the agent's reasons.
  `sdlc board release` cancels the A2A task first.
- An A2A agent's question reaches a person through `sdlc inbox list`. `sdlc task answer` is a person's command; an
  agent session is refused. While the question waits, the claim does not run out.
- `sdlc review a2a --change <id> --executor <id>` asks an A2A agent for a review pass. The brief names the finding
  format, and the answer is parsed strictly into its own section of review.md: findings are always open, every other
  line is kept quoted as a raw report.
- An `a2a` executor may name `registry: <id>`: the card is taken from the team registry's reviewed A2A agent, and a
  new version still waits for a person's digest. `sdlc team sync` lists the registry's A2A agents.

### Fixed
- Under writer contention a command no longer fails with "Unsafe writer ownership metadata" or "Linked log file is
  refused" while another process is deleting its lock file: the deletion is waited out for up to 250 ms. A hard
  link, symlink or non-regular file is still refused at once.
- A fast plugin is no longer refused with "Plugin execution deadline exceeded" when the host was blocked before it
  read the result: the limit is judged by the plugin's own run time.
- The release archive built on the server no longer carries the `prepare` script, like the CI one.
- With `dialect: reckon`, a review pass names the review base instead of carrying the diff and keeps its text short,
  because Reckon serve puts that text on a command line. A task sends `base` only for the review skills.
- An A2A agent's refusal shows its error code and wording, cut to 300 characters, with control characters and the
  token removed.
- A person's answer to an A2A agent returns at once and is recorded; a question nobody can answer any more (the claim
  was released, or the agent moved on) leaves the inbox.
- A Proof item wrapped over several lines reaches the agent as one whole entry.

### Known limits
- If the answer to an A2A agent is delivered but the call fails afterwards, sdlc records no `a2a.answered`; the
  question stays open and a second answer is possible.
- An A2A review pass reads the committed tree: commit the log and the verification evidence before
  `sdlc review a2a`, or the agent may report them as missing.
- On Linux, a writer lock taken in the same moment by several processes can still fail one of them; the case runs
  in the unstable group.
- On Windows, four processes that take the writer lock three times each can still fail one of them with
  `writer_locked` after its 10 s wait. The lock refuses; it never lets two writers in. Each new contender is
  checked with a PowerShell call, so the case takes 7 to 11 s even on an idle machine and fails under load.

## 0.38.0 — 2026-12-05

### Security
- `sdlc config show` and `sdlc config apply` decide whether a settings proposal weakens the process from the check
  that reported each warning, never from its words. Since 0.36.0 a verify command renamed to a name such as
  `x is empty; y`, or an unstable test file with such words in its path, was taken as a harmless note, so
  `config apply` needed no `--yes`. Only the empty-value notes and the unsigned-history note are notes now.
- `sdlc archive` and `sdlc status` read a recorded spec base only for a safe capability name inside `openspec/specs`.
  A key with `..`, an absolute path, a backslash, a colon, or control or bidi characters is skipped: it is never read
  as a path and never printed.

### Changed
- `sdlc archive` checks base drift before it merges the change's specs. When another archive changed a living spec
  after this change's spec gate, the archive prints the warning (also in `--json`) and keeps it, in English, in the
  archived record. Drift never stops an archive; `--skip-specs` skips the check.
- A verify command that keeps its name but changes its run is reported as "verify command run changed: <name>".
- The "How we deliver" section of the generated `AGENTS.md` names a person for each decision (a person sets the lite
  track and merges after the review gate), uses the project's command prefix, gives the full budget command with
  `--reason`, reads `pace` from `next --change <id> --json` or `status --json`, and says a default budget is advice.
  `sdlc adopt --json` returns the rendered section as `delivery_rules` when the project's agents guide lacks it.

### Fixed
- With a second interface language installed, `sdlc <command> --help` shows command and option descriptions in that
  language again; `sdlc help --json` stays English, and English help is unchanged.
- `sdlc events flush` and `sdlc events list` keep one record for every delivery, also when one command delivers the
  same event for two changes, and name the change. Records dated in the future or larger than 4 KB are ignored, and
  the newest twenty are kept by write order.
- Plan drift matches a planned path the same way for the unplanned and the untouched lists (letter case included),
  and the review context says "not listed under Files that change".
- Test fixture repositories turn off Git's background maintenance, which could change a fixture's bytes between a
  snapshot and its check.

### Known limits
- Making a verify check optional or turning off `verify.require_behaviour` is not yet shown as a weakening, so
  `config apply` takes it without `--yes`. This is older than 0.38.0; a person still reviews and applies every
  proposal.
- A spec folder whose name holds a colon or a zero-width joiner gets no base-drift warning.
- On Windows the writer-lock contention test fails about one run in ten on a loaded machine with `writer_locked`
  after its 10 s wait; the lock refuses, it never lets two writers in. The plugin contention test can still see a
  hook judged late while the server waits for the writer lock. Both exist since 0.37.0 or earlier.

## 0.37.0 — 2026-12-04

### Added
- `sdlc health` has a `delivery` area with four warnings about a process that holds back releases and features:
  `delivery.release_cadence` (the last release is older than the project's own pace while archived changes wait),
  `delivery.release_blocked` (an active change has had commits on the base branch for days with no release since),
  `delivery.review_converge` (review rounds keep finding new problems) and `delivery.features` (recent work is all
  process while feature items are ready). Each names the evidence and the choices a person has; none blocks.
  Thresholds are `health.release_gap_days` (3), `health.release_gap_factor` (2), `health.blocked_days` (2),
  `health.converge_rounds` (3), `health.converge_findings` (3) and `health.feature_gap_days` (5). Releases are git
  tags that match `pace.release_tags` and archived changes with an approved release gate.
- An optional `pace:` block in `openspec/sdlc.yaml`: `parallel_items` (3), `release_days` (3) and `release_tags`
  (`v*`). `sdlc next --json` and `sdlc status --json` carry a `pace` object with the review round budget
  (`loops.review_rounds`, else 3 as advice), the changes in progress and the last release, each with its source;
  `sdlc status` prints it on one line. Without settings the values are advice only. `sdlc doctor` names a bad value,
  `sdlc config propose` refuses it, and raising a value is shown as a weakening.
- The generated `AGENTS.md` has a "How we deliver" section: the full track only for sensitive zones and enforcement
  rules, a risky change on its own branch until its review is approved, a review round budget with three choices for
  a person, and releases on the project's cadence. The review, build, plan, release and adopt workflows apply the
  same rules. They name no numbers: agents read them from `pace`, so a settings change needs no new file. The adopt
  workflow offers the section to a project whose `AGENTS.md` lacks it.

### Known limits
- The delivery findings read commits on the base branch: `origin/HEAD`, else `main`, else `master`, else `HEAD`. A
  team that releases from another branch gets no blocked-release finding.
- A release gate approval in an archived record counts as a release even when the record was written by hand, so the
  cadence is a signal, not evidence.
- An older sdlc refuses a configuration with a `pace:` block or the new `health.*` delivery keys, because it does not
  know them. Keep the team on one version before you set them.
- A session opened in a project that lies inside another sdlc project is judged by the nearest project only, an
  installed skill folder reached through a link still counts as a project of its own, and the writer-lock race from
  0.30.0 remains (see 0.36.0).

## 0.36.0 — 2026-12-02

### Added
- `sdlc events flush` and `sdlc events list` say what left the outbox: each event delivered by any command is
  recorded with its receiver (server and tool), the command that delivered it and the time, never its arguments or
  body. Both commands print up to five of the newest records, and their `--json` answers gain `sent`. The newest
  twenty are kept in `<git dir>/sdlc/outbox/sent/`. A failed, dropped or stale event is never recorded, and recording
  never changes an exit code.

### Fixed
- A config proposal that renames a verify command and keeps its run now warns "verify command renamed: <from> to
  <to>; results recorded under <from> no longer count" instead of "verify command removed". The rename still weakens
  the process, so `sdlc config apply` still needs `--yes`. A command removed without a new name keeps the removal
  warning.
- `sdlc review context` and `sdlc health` read plan drift from the plan's "Files that change" section, as the plan
  gate does. Backticked words in the plan's prose are no longer planned paths, and the change's own `plan.md` and
  `tasks.md` are never untouched. Glob, brace and folder entries are never reported untouched.
- `sdlc status` of an archived change no longer warns that the living spec changed after its spec gate: the change's
  own archive made that change. An active change still gets the warning.

### Known limits
- A session opened in a project that lies inside another sdlc project is judged by the nearest project only; the
  outer project's rules do not reach the inner one's files. A later release lets every enclosing project judge.
- An installed skill folder reached through a link or a junction from elsewhere in the project still counts as a
  project of its own, so a config inside it governs commands run from that link. A later release follows the link
  to the skill root that holds it.
- On Linux, a writer that reads another writer's lock ticket while that ticket is being deleted can stop with
  `writer_locked` ("Unsafe writer ownership metadata") instead of waiting; running the command again succeeds. The
  same race on Windows is the known `EPERM` case. Both exist since 0.30.0.

## 0.35.0 — 2026-11-27

### Fixed
- The SkillForge lines for registry rules use SkillForge's agent ids: Claude Code is `--runtime claude-code`.
  SkillForge refused the sdlc tool id `claude` as an unknown runtime. Codex and Qwen Code are served too: they get
  their lines, and `sdlc doctor` no longer calls them not connected.
- The `tools` of a registry role and of a role file are parsed: each entry is a tool name with an optional
  `(pattern)`, and line breaks, control and format characters are refused. A role's tools can no longer add a key to
  the front matter of a generated subagent.
- A config inside an installed skill folder no longer becomes the project the hook judges: a folder under a skills
  root belongs to its enclosing project, and the guard, the team record and the installers know the same skills
  folders.
- A base must be a plain git ref: letters, digits and `._/~^@{}:+-`, not starting with `-`, no commit-message search
  (`^{/text}`), no spaces, at most 200 characters. `review.base`, every `--base` option and the `base` of
  `board_submit` over MCP refuse any other value and name where it came from; the default guess skips such an
  `origin/HEAD`. `sdlc review context` prints the diff command with the resolved commit, never the base text.
- A registry id or skill file path in a refusal is printed escaped and cut to 64 characters.

### Changed
- A role's `tools` holds at most 64 entries of at most 200 characters each.
- `sdlc update`, `sdlc init`, `sdlc doctor --fix`, `sdlc license set` and the team commands that write stop before
  they write while an accepted role file is refused. The error names `docs/agents/<role>.md`; the fix is to correct
  the file and accept the role again with `sdlc team accept <role>`. An edited or unrecorded file never blocks them.
  `sdlc team check` and `sdlc team skills` list such a role as refused and go on.
- `sdlc review context` fails with `unknown_ref` when its base does not resolve to a commit, instead of printing a
  diff command that cannot run.
- `sdlc team sync` prints one `skillforge install rule/<id> --runtime <agent>` line per rule that fits the project;
  the line that installs every active rule is the alternative. `sdlc team check` names an installed rule that the
  registry lists and the fit notes do not propose, with the line that removes it.
- `sdlc team sync --json`: `rules.install` now holds the per-rule lines; the lines that install every active rule
  moved to `rules.installAll`.
- In team mode, a stage whose role has an accepted subagent tells the main agent to hand the stage's work to that
  subagent, or to say in the final report why it did the work itself. Solo mode, a subagent configured without a
  role and a stage without resources read as before.

### Known limits
- A session opened in a project that lies inside another sdlc project is judged by the nearest project only; the
  outer project's rules do not reach the inner one's files. A later release lets every enclosing project judge.
- An installed skill folder reached through a link or a junction from elsewhere in the project still counts as a
  project of its own, so a config inside it governs commands run from that link, as in 0.34.1. A later release
  follows the link to the skill root that holds it.
- On Linux, a writer that reads another writer's lock ticket while that ticket is being deleted can stop with
  `writer_locked` ("Unsafe writer ownership metadata") instead of waiting; running the command again succeeds. The
  same race on Windows is the known `EPERM` case. Both exist since 0.30.0.

## 0.34.1 — 2026-11-24

### Fixed
- A verify check with `required: false` again fails neither `sdlc verify` nor the verify gate, as before 0.34.0. It
  still runs and is recorded, and it still needs a result on the current code that was not cancelled; a changed
  `required` flag makes older results stale. A required check must pass as before, and reusing another change's run
  still needs every configured check passed. The 0.34.0 notes said the gate needs every configured check; it needs
  every required one.
- A 0.34.0 record that failed only on an optional check stays failed until `sdlc verify --failed` reruns that check;
  no record is rewritten. A record of 0.34.1 that passed beside a failed optional check reads as stale in 0.34.0.

### Changed
- The reference guide, the architecture, the course and the handbook, and the `sdlc guide` pages on verify, config
  and health describe the unstable group, failed-only reruns, remote checks, evidence reuse and the log spool.

### Known limits
- A config proposal that makes a required verify check optional gives no weakening warning.
- Changing the `expect` or `wait_while` of an MCP verify check does not make its older results stale.
- On Linux, a writer that reads another writer's lock ticket while that ticket is being deleted can stop with
  `writer_locked` ("Unsafe writer ownership metadata") instead of waiting; running the command again succeeds. The
  same race on Windows is the known `EPERM` case. Both exist since 0.30.0.

## 0.34.0 — 2026-11-20

Verification you can trust and afford. A known unstable test fails only its own check and is rerun alone, a heavy
suite can run on the project's own server, and a change on an already verified tree can reuse that evidence when a
person allows it. The verify gate keeps its meaning: every configured check passed on the current code.

### Added
- `verify.unstable` in `sdlc.yaml` lists known unstable test files, each with the backlog item that fixes it and the
  date it was listed. It changes only through a person's config proposal; adding a file is a weakening warning.
  `sdlc verify` passes the list to every command in `SDLC_UNSTABLE_TESTS`, so a project's runner can run those files
  in one required check of their own. sdlc never skips or loosens a check itself. `sdlc health` reports a file listed
  longer than `health.unstable_days` (14 by default).
- `sdlc verify --failed` reruns only the checks that did not pass, when the code and the commands are unchanged; it
  is refused otherwise. Each result records the fingerprint, run id and attempt it ran with, and the evidence row
  names a rerun's attempt.
- A verify command marked `remote: true` runs on the project's own server through the project's own script. It runs
  only when the files outside `openspec/` are the HEAD commit, gets `SDLC_VERIFY_COMMIT`, `SDLC_VERIFY_ANSWER` and
  `SDLC_VERIFY_LOG`, and passes only on exit 0 with a JSON answer that names the same commit with status `passed`.
  A busy or silent server fails with `remote_unavailable` or `remote_no_answer`, and a tree that is not the commit
  with `remote_dirty`; the texts of `sdlc verify`, `sdlc next` and `sdlc explain` then point at the server or the
  commit, not at the code. sdlc never retries. The full log stays in the change's `verification/remote/`, one file
  per check, cut to its last 8 MiB. The guide gives a server wrapper that survives a lost connection.
- `verify.reuse: true` (off by default; enabling it is a weakening warning) lets a full `sdlc verify` record another
  change's passing run on the same code tree instead of running the checks. Every configured check, its command,
  timeout and the unstable list must match, and each result must be confirmed by the source change's own logged run.
  The record names `reused_from`, the terminal and the evidence name the source, and run summaries and metrics do not
  count it as a run. `--no-reuse` always runs the checks; `--only` and `--failed` never reuse. Each command result
  now records its timeout.
- Verify checks without a name are named by what they run (`typecheck`, `test`, `lint`), not by the first word of the
  command, and the names are distinct. Two equal explicit names stop `sdlc verify` and are a doctor error; an
  unknown `--only` name stops verify before any check runs and lists the names there are. `sdlc verify --list`
  shows the remote mark.
- A plugin worker that closes after the cleanup budget no longer costs a finished result: the result is returned,
  the worker stays quarantined, and `plugin_slow_close` names the plugin and the operation on standard error.

### Changed
- The verify gate passes when every configured check has a passed result on the current fingerprint with an
  unchanged command, even when the results come from several runs on that fingerprint. Before, one run had to pass
  every check, and a later `--only` run replaced a full pass. A partial run still never passes on its own, and an
  archived change keeps the verify state it was archived with.
- A `${HEAD}` MCP check such as `ci-green` counts only when the tree verify recorded is the tree of the commit it
  asks about; otherwise the evidence names the changed files. Replacement objects behind HEAD are ignored.

### Compatibility
- An older sdlc refuses `verify.unstable` and `verify.reuse` as unknown keys, and its hooks then cannot read the
  project's configuration. Upgrade every machine that runs the hooks before a person applies either key.
- An older sdlc ignores `remote: true` and runs such a command as an ordinary check, with no commit check and no
  answer check.
- Verify records gain optional fields (per-result fingerprint, run id, attempt, timeout, remote fields, `reused_from`,
  `unstable_digest`). An older sdlc ignores them and reads a record as one run.
- Derived check names changed, so an `--only` selector written for an old derived name needs the new one.

### Known limits
- A project whose hooks run an older sdlc than the one that wrote `sdlc.yaml` can lock its agent out (see
  Compatibility). A fix is planned.
- With `enforcement.mode: off` an agent could plant both a passing record and its log entry, which reuse would then
  trust. That mode already lets an agent write any record; reuse stays off unless a person enables it.
- Under heavy load a plugin result that arrives after its deadline still fails as a timeout.

### Fixed
- The verify fingerprint no longer trusts git's cached file times and index flags: every tracked file on disk is read
  again, so an edit that keeps the size within the same second, an assume-unchanged or skip-worktree file, or a
  restored modification time changes the fingerprint. A sparse checkout gets a fingerprint.
- A project log record that could not take a busy writer lock was lost. It is now kept in `openspec/.sdlc/log-spool`
  and appended by the next writer; `sdlc doctor` names waiting spool files, and the hook refuses agent writes there.
- The release workflow retries the push of the release branch and keeps an already published release on a re-run, so
  installs from the release branch no longer stay on the previous version after a network error.

## 0.33.0 — 2026-11-17

sdlc now records where a change's time goes: every verify run, every review round and every wait for a person. A
loop budget turns a long run of agent steps into a person's decision, `sdlc timeline` shows a change over time, and a
large change gets a split proposal before its build. No gate and no answer of the hook changes.

### Added
- Every `sdlc verify` run leaves a start and a finish entry in the project log with the same run id. The finish
  records the duration, the source fingerprint and commit, why the run happened (`first`, `repeat`, `after_review`,
  `after_rework`, `changed`) and each check's duration and exit code, never command text or output. A killed run
  stays visible as unfinished. The start entry stays out of the change history and the event outbox, so receivers
  still get one event per run.
- `sdlc audit --json` sums each change's runs and minutes per source fingerprint (`metrics.verifyLog`), and the
  change page of `sdlc report` shows them under "Verify runs".
- In a worktree on branch `change/<id>`, `sdlc verify` without `--change` records the run on that change.
- The `ci-green` MCP check keeps the CI provider's own run time (`provider_ms`) when the answer gives it.
- `sdlc audit --json` reports each approver's wait (`metrics.approverWaits`): a gate that needs several approvals
  starts a new wait after each one, with the number of approvals it already holds (`approvals` on the entry and in
  the event id from the second wait on).
- `sdlc review check` records each review round in the project log (`review.round`): the round number, the source
  fingerprint, a digest of review.md and the finding counts, never finding text. A repeated check on the same code
  and review.md is not a new round, and a failed write never changes the check's result. `sdlc audit`
  (`metrics.reviewRounds`) and the change page of `sdlc report` show the rounds per change.
- A loop budget per change in a new `loops:` section of `sdlc.yaml`: `review_rounds` and `verify_runs`. When one is
  reached and the next step would be the agent's, `sdlc next` and `sdlc status` give a person's step
  (`loop-budget`) with three choices: split the change, accept the known limits, or extend the budget. A person's
  own step stays and gets a warning. `sdlc health` reports `discipline.loop_budget`, and `sdlc audit` prints the
  verify runs repeated on unchanged code. A bad value is ignored and reported by `sdlc doctor`; the hook keeps
  working.
- `sdlc health` warns about a source verified three times or more (`quality.repeat_runs`) and about three review
  rounds or more on one change (`quality.review_rounds`). `loops.repeat_runs` and `loops.round_warn` tune them.
- `sdlc timeline <change> [--json]` shows a change over time: stages between gate approvals, waits for people,
  verify runs and review rounds. Overlapping spans are not summed, the command writes nothing, and its trace and
  span ids stay the same on every run. Plugins can no longer use the name `timeline`.
- A split proposal before a large change's build: with `loops.verify_minutes` set, a change covering two or more
  backlog items gets an estimate of its full-verification minutes from archived ones (median minutes per run times
  median runs per change). Above the budget, `sdlc status`, `sdlc next` and `sdlc approve plan` name the inputs and
  a `sdlc backlog epic edit` command for a person. Below `loops.comparable_min` archived changes (default 3) no
  number is given.

### Compatibility
- Once `sdlc.yaml` has a `loops:` section, `sdlc config propose` of an older sdlc refuses it as an unknown key. Older
  versions still read the file and run the hook, and ignore the section.
- `timeline` is now a command name: a plugin that registered `timeline` no longer loads.

### Known limits
- The verify fingerprint hashes the files through a copy of git's index. Where git compares file times in whole
  seconds, an edit that keeps a file's size and lands in the second the index was written can be missed. A verify
  result can then be bound to the code before that edit. A fix is planned.
- The split proposal prints `sdlc backlog epic edit` for a person, but an agent can run that command too: an epic's
  granularity is not a gated decision.
- `sdlc timeline` reads the change's state and the project log as `sdlc status` and `sdlc trace` do, following links.

### Fixed
- A wait for a person started at the next sdlc command, often seconds before the approval, so the audit reported
  hours of waiting as seconds. The Stop and session-start hooks now record `gate.<g>.awaiting` when the agent's turn
  ends, without changing the hook's answer. OpenCode has no Stop hook, so there a wait starts at session start.

## 0.32.1 — 2026-11-15

SkillForge is the team registry through its own plugin. Registry rules are installed by SkillForge, not by sdlc. The
stage commands of Claude Code and OpenCode print their stage's skills. Read Changed and Compatibility before you
update a project that accepted rules on 0.32.0.

### Fixed
- A registry that answers without `list_roles` or `get_role`, such as SkillForge with its plugin `sdlc-registry` off,
  was read as unreachable: `team sync` exited 0 and filled the team with built-in roles. `team sync`, `team accept`
  and `team check` now exit 1, name the missing tools and the plugin, and write nothing. A registry that does not
  answer keeps the fallback.
- A role accepted before the registry gave its source marker never got it. `team sync` now keeps a draft with the
  marker and names the `sdlc team accept` command that records it (`markerOnly` in JSON).
- A copy through a variable with an exact value, such as `BASE=/tmp/r; cp -r src "$BASE/"`, was refused. It is now
  judged as the same copy with the path written out. A copy inside the project gets the refusal that really applies
  (guard-config, protected-path, tests-locked, plan-gate) instead of state-integrity. The value counts only where
  it is used inside double quotes.
- `cp`, `mv`, `install` and `ln` with a value glued to its option (`cp a -t.claude`), an option after the operands
  (`install a .claude/settings.json -m 644`), `install -d`, or a one-operand `ln` could write a guarded file without
  a refusal. The hook now reads their destination as GNU tools read their arguments.
- The refusal of a skill with too many files names the limit of 64.

### Added
- `sdlc team skills --stage <stage>` prints the SKILL.md texts of a stage's skills, read-only, at most 48 KiB. The
  stage commands of Claude Code and OpenCode run it at their start.
- `sdlc team check` shows the registry's rules with their checksums. `sdlc team sync` lists every rule and the
  `skillforge sync --type rule --runtime <tool>` line for Claude Code, Cursor and OpenCode.
- `sdlc doctor` names each registry rule still in the AGENTS.md block, and says for Codex, Qwen Code and GigaCode
  that registry rules are not connected.
- An event of a gate names the stage of that gate in `stage` (intent `plan`, spec `design`, plan `build`, verify
  and qa `test`, review and release `deploy`); a `verify.*` event names `test`. An event queued by an older sdlc
  gets it when it is delivered.

### Changed
- **BREAKING for projects that accepted rules on 0.32.0.** sdlc writes no registry rule. `sdlc update` empties the
  rules block of AGENTS.md, drops the rules section from role subagents and removes the `.claude/rules/<id>.md`
  files sdlc wrote, unless they changed since. Run `skillforge sync --type rule --runtime <tool>` after it.
  `sdlc team accept --rule` is refused for everyone.
- The SkillForge page describes the plugin and the two-server setup (registry and events, two tokens) instead of an
  adapter, and says that sdlc never calls `record_usage`.

### Compatibility
- team.json `rules` is kept and read, so going back to 0.32.0 and running its `sdlc update` restores the block.
- A registry that serves skills but not roles now fails.
- A receiver that lists the event's keys gets one more, `stage`, on gate and verify events.

### Known limits
- Codex, Qwen Code and GigaCode get no registry rules until SkillForge installs rules for them.
- A `.claude/rules/<id>.md` that SkillForge wrote with exactly sdlc's 0.32.0 text is removed by the first update;
  `skillforge sync --type rule` restores it.
- An inline `node -e` script with a regular expression can still be refused.
- A copy through a variable stays refused when the command also has a pipe, `&&` or a group anywhere, even a read
  such as `ls "$BASE" | head`. Run the copy as its own command.
- SkillForge 0.5.13's plugin still matches the gate id against the roles' stages; it credits the right roles once
  it reads `stage`.
- A stage started in plain words, without its command, gets the load step but no printed skill texts.

## 0.32.0 — 2026-11-14

Field findings from running sdlc on OpenCode with a team registry. Two ways to hide a write behind a here-document
are closed. Team rules from the registry reach the agents. Read Changed, Compatibility and Known limits before you
update.

### Fixed
- A here-document whose delimiter is partly quoted, such as `<<'E'OF`, hid every later line of the command from the
  plan gate, locked tests and protected paths.
- A here-document body that bash runs, as in `bash <<'EOF'` or `cat <<'EOF' | bash`, was not checked by the write
  check. Every line of a body is now read as a command by every check.
- Before the plan gate, string literals of a read-only `node -e` script, such as the event names of
  `process.stdin.on('data')` and compared values, were taken for files it writes. They are not any more.
- A refusal for an empty path named no file. It now says the path is empty.

### Added
- Team rules. A registry may serve `list_rules` and `get_rule`. `sdlc team sync` proposes the rules that fit the
  project, and a person accepts one with `sdlc team accept --rule <id>`. A rule without paths goes into a block of
  `AGENTS.md` that sdlc owns. A rule with paths goes into the code roles' subagents and, for Claude Code, into
  `.claude/rules/<id>.md`.
- `sdlc init` creates `AGENTS.md` when the project has none, and the thin `CLAUDE.md` for Claude Code.
- A registry role may carry a source marker, `marker: { key, value }`. sdlc checks it and writes it into the role's
  subagents, so the registry can tie them to their source.
- A workflow of a stage with skills asks the agent to load them first and to name the loaded skills in its report.
- New hook rule `mcp-events`: an agent's call to the tool an `events` entry names is refused, in block and in warn.

### Changed
- A server named by `team.registry` or by `events` defaults to `agents: false`, so agents no longer see it. An
  explicit `agents: true` is kept, and `sdlc doctor` warns about it.
- Read-only subagents on OpenCode get `edit: deny`, `bash: allow` and `webfetch: deny`, as on Claude Code. A headless
  run no longer fails a review on the first `echo`. Writes that matter still meet the plugin's checks.
- The team rules of Claude Code (`.claude/rules/`) are guard files: an agent cannot rewrite them.
- A registry's source marker is accepted only under a key that ends in `-source`.
- The role facts and the `sdlc.yaml` header say that test paths lock only during a bug fix with `sdlc tests lock`.

### Compatibility
- Run `sdlc update`. It removes the registry and events servers that sdlc wrote into the agents' MCP files, and
  regenerates the OpenCode subagents and the stage workflows.
- `openspec/.sdlc/team.json` gains `rules` and the role marker. Older files read as before. No other stored format
  changed.

### Known limits
- Every line of a here-document body is read as a command, so a harmless body can be refused, for example Markdown
  with a backtick code span or a script with `rm` in a word. Write such a file with the editor tool instead.
- An agent can edit the team rules block of `AGENTS.md`. `sdlc doctor` reports the edit and `sdlc update` restores it.
- Roles accepted before this version get the registry's source marker with their next accepted version.
- A multi-line `node -e` script that writes through a variable is still refused. Put the script in a file.
- The `mcp-events` rule governs MCP calls only. An agent that can read the registry's token can still call the
  registry's own API. Keep the token where only the CLI reads it.
- OpenCode has no path scoping. A rule with paths reaches only the role subagents there.
- The load-the-skills step is guidance. An agent may skip it, and its final report then shows that.

## 0.31.1 — 2026-11-13

### Fixed
- Local Git exclusions and candidate path checks handle Windows short paths for the same project directory.
- Claude plugin hooks follow the plugin directory's hook policy.

### Known limits
- A project reached through a parent junction above the Git root can still receive a safe refusal for a local exclusion.
- The H9 isolation check does not automatically retain the original command output; save it separately when needed.

## 0.31.0 — 2026-11-08

The hook follows a write through a shell variable and reads one list of known writers in every check, so a write it
refuses in its plain form is refused in its hidden forms too. Agents get new refusals: read Changed and Known limits
before you update.

### Added
- A literal assignment in the same command is followed. `T=openspec/roles.yaml; rm "$T"` is refused like
  `rm openspec/roles.yaml`. This works through `export`, a `for` list, PowerShell `$T = '...'` and cmd `set`.
- A value assigned away before the write stops counting. A value that may or may not be assigned still counts.
- One list of known writers feeds the state, guard, protected-path, locked-test and plan-gate checks. It adds the
  clobber redirect `>|`, `install`, `eval` of a string, curl and wget output options, `sort -o`, rsync, patch, touch,
  tar, unlink, chmod, chown, sponge and `yq -i`.
- The list also adds `git show --output`, `git diff --output`, `git config -f`, and the PowerShell Export-Csv,
  Set-Item, `ri`, Start-Process output and .NET file forms.
- The limits of a static reading are written in the architecture document, the guide and `sdlc guide denials`.

### Changed
- A delete of a project file counts as a write for the plan gate and locked tests. Files outside the project stay free.
- `git stash` in its writing forms, `git reset --hard` and `git clean -f` count as a write of the whole tree for the
  plan gate and locked tests, in any folder. `git stash list` and `show`, `reset --soft` and `clean -n` stay allowed.
- Forms that hid a target no longer hide it: an input redirect before a git subcommand, a `cd` the hook cannot
  resolve, and a variable prefix such as `$PWD/` before a state, guarded, protected or test path.
- A command whose variables give more than 16 possible spellings is refused with shell-parse. Split the loop or put
  the commands in a script file.
- A long command is refused the same way past a work budget: its spellings times its words over 512, or spellings
  over 512 words or 32,768 characters in all.
- The work that literal values add has a time limit. Past it the command is refused with shell-parse; the command as
  written is always checked first and keeps its own refusal.
- Text after a `#` is read like any other command text, so a path named in a comment can be refused. Keep comments
  out of commands.

### Compatibility
- These refusals apply to agents only; a person's own terminal is not affected. Before the plan is signed, an agent's
  `rm` of a project file, `git reset --hard` and `git clean -f` are refused.
- No stored format changed. To go back, install 0.30.1 and run `sdlc update`.
- Run `sdlc update` to reach the new hook. As in 0.30.1, the update regenerates files that count in the verified code,
  so for a change in progress verification goes stale. Finish a change past verify before you update, where you can.

### Known limits
- The hook reads the text of one command. It is not a security boundary: where an approval must hold, turn signing on
  and run `sdlc approvals verify --mode required` in CI.
- It does not follow an assignment in an earlier shell call, `source`, aliases, functions, `xargs`, values read at
  run time, or a program the agent wrote. The guide lists every limit under "Limits of a static reading".
- A delete of a folder that holds protected paths or locked tests, such as `rm -rf src`, is not refused by those two
  checks. `mkdir` is not a write for them.
- After the plan is approved, whole-tree git writes and branch switches, merges, pulls and rebases are not checked.
- One long step of the added checks, for example after a `cd` into a folder hundreds of levels deep, can keep the
  hook past the host timeout, and the host then allows the call. A watchdog in the hook is planned.
- `bash -lc` and other option clusters with `c` are not followed into the body, and writes inside
  `Start-Process -ArgumentList` are not refused.
- The release branch was not updated at 0.30.1, so an install from `#release` gave 0.30.0. The release URL always
  gives the published version.

## 0.30.1 — 2026-11-03

Field findings from running sdlc with an external team registry: a role's skills now reach the role's work, harmless
reads are no longer refused, and refused copies name what could not be resolved. Read Compatibility and Known limits
before you update.

### Added
- An accepted role's installed skills reach its subagent: the `skills:` field for Claude Code, and for the other tools
  a line in the instructions that tells the subagent to load them. Skills that wait for a person or were refused are
  left out.
- A stage's workflow lists the installed skills of the roles that own it, after the skills configured for that stage.
- A registry role's description reaches its draft.
- `sdlc team check` calls JSON and YAML files in a skill data, not scripts. They still wait for a person, and they are
  not harmless: see Known limits. URL lists show a few and the total.
- `sdlc team check` and the team workflow say which skills will wait for a person before any role is accepted.
- `sdlc validate` flags a task that only the verify stage can do and points to the Proof section of `plan.md`; the
  plan instructions keep such work in Proof.
- A refused copy names the operand it could not resolve, as written, with its role. An inline script refused for a
  string that looks like a glob names that string and suggests putting the script in a file.

### Changed
- A read with a null or descriptor redirect (`2>/dev/null`, `2>&1`, `2>$null`) is no longer refused as a change of the
  guarded or state file it reads. The same redirect beside `>`, `>>` or `tee` to that file is still refused.
- The check of copies of state-bearing change folders by cp, robocopy, xcopy and Copy-Item is stricter. It reads a
  backslash path the same way on Linux and macOS, refuses a variable under a backslash path, and looks at every
  uncertain copy in a command, not only the first.
- A change built on the base branch is reviewed from its first commit, so on a project without branches
  `review context` and `review suggest` see its files. This needs the change folder committed and a base branch named
  main or master, or set by `origin/HEAD`. A given base always wins.
- The untouched list of plan drift holds only paths from the plan's Files that change section, not sample strings.
- The release tarball has no `prepare` script, so `npm install` of it prints no warning. A clone still builds on
  install.

### Compatibility
- Run `sdlc update` to regenerate subagents and workflows. Generated files count in the code a change is verified on,
  unless git ignores them. So for a change in progress the update makes verification stale, and signed review and
  release approvals need a new decision. Intent, spec and plan approvals stay. Finish a change past verify before you
  update, where you can.
- No stored format changed. To go back, install 0.30.0 and run `sdlc update`; the same goes stale again.
- `stages.<stage>.skills` keeps working and is listed first. A setting can be removed if it mirrors installed skills
  of a role that owns the stage.

### Known limits
- The fixes for Windows separators in write paths and for path aliases, promised for 0.30.1 in the notes of 0.30.0,
  are planned for 0.30.2. The limits listed under 0.30.0 stay, except that a recursive copy spelled with `\` after an
  uncertain copy is now refused.
- The hook reads a known set of writers; it does not stop every write to a state file or the project config. Among
  those it misses: `>|`, `sort -o`, `yq -i`, `touch`, `curl -o`, `chmod`, `unlink`, a path after `$PWD/`, a write
  through a shell variable, and a relative write after a `cd` it cannot resolve. All were so before this release. The
  hook alone does not prove an approval: where one must hold, turn signing on and run
  `sdlc approvals verify --mode required` in CI.
- Copies are checked for cp, robocopy, xcopy and Copy-Item only. Other programs, such as rsync, tar and scp, and a
  move through a variable are not checked.
- On a change built on the base branch the separation check can find no code authors, so the author of the code may be
  able to sign its review. Verify evidence and health keep the old base there.
- A config nested in an installed skill's folder can change what the hook enforces for a command run from that folder,
  and a registry role's tools field can add keys to its generated subagent. Read a skill's data files and a registry
  role before you accept them.
- Skills named for a stage are a hint to the main agent, which may skip them. Only the `skills:` field of a Claude
  Code subagent preloads them; on the other tools the subagent is told to load them. A recorded skill whose folder was
  deleted is still listed.
- Some refusals name an operand imperfectly: `--target-directory=$X` and a variable destination of robocopy, xcopy or
  Copy-Item appear as a source, and `"$A b"` is cut at the space. The decision is right in these cases.
- A heredoc whose body holds an apostrophe is refused as a broken shell quote.
- The review base for a reused change id starts at the earliest commit of that id, and other commits on the base
  branch appear in the review context.

## 0.30.0 — 2026-11-01

Field feedback and hardening: recovery after crashes, stricter enforcement of shell commands, clearer setup, and
reliable verification on Windows and POSIX.

### Added
- `sdlc board recover --expect-owner sha256:<64-hex>`: a person recovers a board writer that has stopped, after checking
  the complete ownership digest that `sdlc doctor` reports. Refused to agents and over MCP.
- `sdlc init --team-mode solo|team` (also offered by the wizard): the solo profile installs five execution-role
  skills (`sdlc-role-analyst`, `-architect`, `-developer`, `-tester`, `-reviewer`) and names the active role in each
  workflow. Roles are guidance only; signing roles, approval separation and `roles.yaml` are unchanged. Without
  `team.mode` the existing behaviour stays.
- Epic size is remembered: `sdlc backlog epic add|edit --granularity package|feature|small`; the backlog workflow
  reuses the owner's choice instead of asking again.
- `sdlc init` offers to install OpenCode 1 when it is selected and missing, only after a yes; another installed
  OpenCode major is reported and never replaced.
- `sdlc doctor` names stuck log, board and plugin locks with their owner, pending plugin events (count, bytes,
  oldest), and malformed persisted decisions with their change, gate and position.
- When a step needs a person's answer or commit, the agent prints an editable literal draft the person runs; the
  agent never submits it.
- CI runs the full suite on native Windows (Node 24) next to Linux (Node 20, 22, 24).

### Changed
- **Crash recovery.** Log, board and plugin writers record a process-instance identity. A lock left by a dead or
  provably different process is reclaimed by the next writer; an abandoned partial lock after 120 seconds. A lock
  held by a live or unknown owner is never taken over by age. This resolves the 0.29.0 known limit on Linux and
  Windows.
- The local hook-log queue keeps lines it cannot parse byte-for-byte; a failed log append leaves a diagnostic and
  never changes the hook's decision.
- **Shell enforcement.** Hooks read the settings of the project that actually contains the edited path, protect
  the configured launcher, and interpret shell words (quoting, wrappers, interpreters, copies of protected state,
  parent-relative paths) within stated bounds. Quoted attempts at person-only commands are refused.
- **Approvals.** Malformed persisted decisions keep their original bytes through unrelated writes, drop and
  archive; a decision on a malformed gate is refused before any state, log or checkpoint change. Approval digests
  survive Git filters and CRLF conversion. A replacement signature explains what it replaced. Text gate snapshots
  are framed, show terminal control characters and print the fingerprint and verification identities.
- One configured CLI prefix (`cli:` in `openspec/sdlc.yaml`) is used in every hint, preview and personal queue.
- `sdlc init` sets up only the tools in the final selection: a detected `CLAUDE.md` or `AGENTS.md` no longer adds
  its tool to an explicit choice. Generated plugin rules for Codex and Qwen are refreshed after `plugins accept`
  or `revoke`, without touching user-owned entries.
- **Verification.** On Windows, PowerShell is resolved to an absolute path and wrapper start-up has its own
  30-second bound before the command timeout starts; start-up failures are named and never pass. On POSIX,
  `SIGINT` and `SIGTERM` reach the owned process group, cancellation stops the remaining checks, and a shell's own
  exit code is kept when a background process still holds the output.
- **Plugins.** Queue, start-up, guest execution and cleanup have separate time limits, so worker start-up no
  longer eats the 1-second hook budget. Receipts keep only the reply; older receipts stay readable. Pending events
  are bounded at 1024 records or 1 MiB and refuse with `plugin_backpressure` before any change. On POSIX a commit
  also flushes its directory. Guests see only their own `ext` namespace.
- **MCP.** Caller identity comes from the actual token and served project; environment variables cannot set it.
- Harness: credential preflight before any provider call, realistic client deadlines, and failures of one
  candidate or validator no longer discard the others.

### Compatibility
- Callers that relied on an environment-only MCP identity, or on quoting a person-only command past the hook, are
  now refused.
- An `openspec/sdlc.yaml` that exists but cannot be read now fails the commands that load it, and `sdlc doctor`
  reports an error; before, the defaults were used. Only a missing file keeps the defaults.
- `sdlc task check-result` reads both sides of a rename and matches forbidden paths relative to the project in a
  nested project, so a result that moves a locked test or protected file out of place is now refused.
- Text gate snapshots gain framing and identity lines; tools should read `--json`, whose fields are unchanged.
- Locks written by 0.29.0 are read as legacy owners and protected while a process with their PID is alive. Stop
  all sdlc writers of a checkout before upgrading it.

### Known limits
- Some file paths written with Windows separators (`\`) are not yet seen by the protected-path, locked-test,
  plan-gate, `openspec/` write and launcher checks, as they were in 0.29.0; state files, the guard's configuration
  and changes a person holds are protected for both separators. A recursive copy spelled with `\` after another copy
  whose source cannot be read statically may not be refused. Both are fixed in 0.30.1.
- On Windows, a path written through an 8.3 short name (`SDLC~1.YAM`), another letter case, a junction or an NTFS
  stream name may not be matched to the protected file it names, and a project opened through a short path writes
  local Git excludes that do not match. Long spellings are checked as before. A fix is planned for 0.30.1.
- Where the operating system gives no process birth identity (for example macOS), and for locks written by
  0.29.0, a lock naming a live process id, even one reused by another program, stays protected. Stop all sdlc
  writers of the checkout, then follow `sdlc doctor`.
- A POSIX process that detached and was reparented outside the owned process group before cleanup may survive
  verification cleanup; an unhandled `SIGKILL` of sdlc has no cleanup guarantee.
- Live use of the Harness Runtime against a provider is not yet accepted: it needs owner access, a region, a
  price and credentials.

## 0.29.0 — 2026-10-30

### Added
- **Runtime plugins** ([guide](docs/en/33-plugins.md)): local `sdlc.plugin/1` packages compiled to WebAssembly
  without WASI or host functions. A plugin can add namespaced commands (`sdlc <plugin> <operation>`), MCP tools
  (`<plugin>__<tool>`), hooks that only restrict or signal, facts for fact policies, its own state and events, and
  typed `ext.<plugin>` data on task contracts, claims and bids. Core restrictions always run first; a plugin never
  approves a gate or downgrades a core denial.
- A plugin is enabled under `plugins:` in `openspec/sdlc.yaml` with the full digest of its package, through the
  guarded `sdlc config propose` / `sdlc config apply`. `sdlc plugins list` and `sdlc plugins inspect` report its
  status; `sdlc plugins accept --expect-digest`, `sdlc plugins revoke` and `sdlc plugins recover` are a person's
  commands and are refused to agents and over MCP. A changed package byte needs a new pin and a new acceptance.
- Mutating plugin operations are transactional: a request id makes a retry replay the committed result, and plugin
  events are projected into the project log once. `sdlc doctor` reports plugin profile, configuration and state
  problems.
- Two runnable example packages, `examples/plugins/economy` and `examples/plugins/harness`, with their WebAssembly
  text source and a reproducible build (`npm run build:plugins`).
- JSON Schemas `schemas/contracts/plugin-manifest.schema.json` and `plugin-api.schema.json`; `task.schema.json`
  gains the optional `ext` object and `result.schema.json` the `plugin_refused` problem with the refusing plugin's
  name, version and digest.
- MCP: the read tool `task_export` returns a task contract; `board_claim` and `board_bid` accept `ext`. These are
  listed for every client, including projects without plugins.

### Changed
- Project log appends go through a writer lock (`openspec/.sdlc/log.lock`, git-ignored) and are flushed and read
  back before they count as written.
- A board lock is broken only when its owner process is gone, not only because it is older than about 30 seconds.
- Harness candidates run the core result check through the shared check; some refusals now use the codes
  `harness_validator_missing` and `harness_bundle_invalid` instead of `harness_refused`.

### Known limits
- A process killed while holding `openspec/.sdlc/log.lock` stops project log writes, and an empty
  `openspec/.sdlc/board.lock` left by a crash, or one naming a process id that was reused, blocks board writes.
  When no sdlc command is running, a person deletes the leftover lock file. A fix is planned for 0.29.1.

## 0.28.0 — 2026-10-29

### Added
- **Documentation:** [Why work with sdlc](docs/en/32-why-sdlc.md): what it costs to run, how simple the setup is,
  the console-first design and a case of what skipping the gates cost; two deck slides say the same.

### Changed
- **Breaking:** a folder under `openspec/changes/` whose name is not a change id only adds restrictions in the hooks.
  Its locked tests, takeover and stop reminder still apply; its approved plan, approved release and stage no longer
  let an agent edit code, run a release command or call a stage-bound MCP server. Rename the folder to a lowercase
  change id.
- **Breaking:** `sdlc approvals verify`, the project audit, the evidence export and `sdlc validate --all` read every
  change folder, including one whose name is not a change id. An unsigned approval in such a folder fails CI, and
  `validate --all` fails until the folder is renamed.
- **Breaking:** when `openspec/sdlc.yaml` exists but fails to load, every agent call is denied with the rule
  `config-load` in every host, reads included. The reason names the file, the error code, the fix and `sdlc doctor`.
  Only a raw `enforcement.mode` that reads exactly `off` still allows; `OFF`, `false` or no mode deny. An
  `sdlc.yaml` that exists but cannot be read is treated the same way. Session start gets one line in every mode,
  and the stop one reminder unless the mode is `off`. A project without `sdlc.yaml` is unchanged.
- **Breaking:** the `cli` value starts with the sdlc program alone or exactly `npx`, `pnpm`, `yarn`, `bunx` or `node`,
  and names the program once, last. Between the launcher and the program only `--no-install`, `-y`, `--yes` and
  `--offline` (after `npx`) and `exec` (after `pnpm` or `yarn`) are allowed. `true sdlc`, `npm exec sdlc`,
  `npx.cmd sdlc`, `npx sdlc sdlc`, `node --version sdlc`, `pnpm dlx sdlc`, `npx -p <package> sdlc` and a launcher
  given by its path (`C:/nodejs/node ./bin/sdlc.js`) are refused; the refusal ends with "then run `sdlc update`".

### Fixed
- Hook messages and `--change` errors no longer build a command from a folder name that is not a change id. They
  quote the name and ask a person to rename the folder; `--change` with such a name says the folder was skipped.
- A quoted `--change` value with spaces or shell characters, or with no closing quote, is read whole, so an agent's
  sdlc step on such a held folder is denied.
- Past `roles.yaml` versions read from git history are no longer checked against the role-name rule, so
  `sdlc approvals verify` and the export work after a role was renamed. The current file stays strict, and the
  role-name and `cli` refusals carry a fix line.
- An archived change no longer gets a `track set` suggestion, so an archived folder name never reaches a suggested
  command.
- `sdlc task check-result`, `sdlc board submit` (also over MCP) and the harness candidate check no longer pass a
  branch that moves a locked test or a protected file away, edits a non-ASCII protected path, moves a submodule
  pointer under a forbidden path while a local setting ignores submodules, or makes the diff fail. Both sides of a
  rename are checked under their real names, and an unreadable or malformed listing is the
  new problem `diff_unavailable` (also in the result contract). The old path of a rename may add an
  `outside_plan` warning.
- A verification check that times out after its shell has already exited no longer signals the old process id. On
  POSIX the cleanup stops the process group only when it outlived the shell, and it skips descendants already gone.
  A group frozen while the shell was still running is killed even when the shell is collected during the cleanup,
  so the check's processes are never left stopped, and the old id is never used to find descendants. On Windows the
  wrapper is stopped through the handle Node holds, not by id, so a reused id is never reached. When nothing was
  signalled, the verify evidence says so.
- An agent can no longer stop without fresh verification by making an artifact unreadable or linking it outside its
  change: a change that cannot be evaluated blocks the stop, naming the change and the error code.
- One change that cannot be evaluated no longer breaks `next --me`, `board list` or the statusline. It is reported
  once with its error code, and the other changes are still shown; JSON gains `errors` only when it is not empty.
- Approval records the parser rejects are kept unchanged instead of being erased on the next write, also across
  `drop` and `archive`. They never count, and `sdlc doctor` names each one.
- Checkpointed approvals work in a project opened through a junction or a symlinked root, and for artifacts with git
  filters such as `ident`. Forged keywords and escaping paths are still refused.
- A review or release approval no longer refuses itself when it records a policy waiver for the first time. A refused
  approval no longer leaves the gate's checkpoint ref on an unapproved snapshot.
- A verify run that fails only because there is no worktree fingerprint says so: JSON and the record carry
  `reason: fingerprint_unavailable`, and the text, the verify gate, the stop-hook detail and the next hint name the
  fingerprint instead of asking to fix the code. The run still fails.

### Compatibility
- The verify record gains an optional `reason`. Older versions keep it when they rewrite the record; records written
  before this version have no reason and keep the generic message until the next run.
- `next --me --json` and `board list --json` gain an optional `errors` list; healthy output is unchanged.
- Approvals still fail closed for an LFS artifact without git-lfs or its local object and for an `ident` artifact
  with `core.autocrlf=true` (the Git for Windows default). An artifact that links to a target outside the root as
  given is approved without a checkpoint.
- Hook commands written earlier from a `cli` value that is now refused, such as `true sdlc hook pre-tool` in
  `.claude/settings.json`, `.codex/hooks.json`, `.qwen/settings.json`, `.gigacode/settings.json` or
  `.cursor/hooks.json`, keep running after the upgrade, because they never reach sdlc. A person sets an accepted
  `cli` in `openspec/sdlc.yaml` and runs `sdlc update`, which rewrites every hook command. Until then `sdlc doctor`
  fails on the config.
- No stored format changes: `.sdlc.yaml`, `sdlc.yaml`, `roles.yaml` and the log are read and written as before.

## 0.27.0 — 2026-10-25

### Added
- `sdlc next --me --no-branches` skips other-branch discovery and omits `otherBranches` from JSON.
- `sdlc gate read <gate> --change <id> --json` returns normalized artifact texts and their digest from one evaluation.
  Code-bound snapshots include the fingerprint; QA snapshots include the recorded verification identity.
- A developer Harness Runtime prototype: registry type `harness`, a typed DigitalOcean API client, a coordinator
  and a host bundle bridge for credential-free preparation, lease renewal and independent candidate verification.
  Live provider acceptance is deferred until access is configured; no hosted-task CLI command is exposed.
  Candidate checks require an explicit isolated validator, with no host execution fallback, and must report fresh
  complete clean evidence matching the immutable candidate tree. Unrelated history and mismatched task/agent
  trailers are refused.

### Fixed
- Embedded provenance-shaped lines remain covered by digests and survive stamping; only the final stamp is excluded.
- Approval rechecks content after slow checks and inspects immutable checkpoint artifacts before recording the ref.
  Covered ignored artifacts are explicitly included in the temporary checkpoint index; the real index stays intact.
  In-project artifact links resolve against that immutable tree, including ignored targets and link chains.
  A failed optional checkpoint attempt also rechecks the digest before recording the approval.
- Missing or incomplete fingerprints cannot yield code-bound approval digests or fresh verification, including
  MCP-only runs. Fingerprint exclusions are relative to a nested project's location within the repository.
  Failed/empty index-path metadata and unreadable index files are refused; valid older-Git fallback is retained.
- Approval records and log entries are parsed before use; malformed entries are skipped and legacy entries remain
  readable. Unknown approval/check extension fields survive round trips. `approveCommand` is organized as short
  named steps with the original refusal order. Checkpoint proof uses the task-checkbox normalization of each
  planning gate, including schemas that map the tracked task artifact to intent or spec.
- Timed-out checks terminate their Windows Job Object or POSIX group and observed descendants across sessions.
  POSIX cleanup freezes parents and discovers detached children through bounded process-table scans; timeout
  cleanup also waits for signalled owned PIDs to disappear before completing. Output-pipe waiting has an
  independent deadline. Windows checks run inside a
  non-breakaway kill-on-close job created before the check starts, avoiding a race with new descendants.
- Harness Runtime responses are limited while streaming; oversized and HTTP-error bodies are cancelled before
  full buffering, while diagnostics continue to omit provider bodies.

### Compatibility
- Stored record versions and default queue output remain unchanged. Code verification now requires a complete git
  fingerprint. Approvals that relied on excluding embedded provenance lines become stale and need a new decision.
- During review or release approval, concurrent changes to the raw checkpoint tree require a retry, including edits
  that leave normalized code unchanged. Windows checks require PowerShell with Add-Type enabled to create their job.
  POSIX descendant discovery requires `ps` with PID, PPID and PGID output. Detached descendants already reparented
  outside the owned group before cleanup may survive; reparenting-proof containment is deferred.

## 0.26.0 — 2026-10-22

A repository could reshape the approval command sdlc suggests into another decision: a role named
`product-owner --change other` approved another change, a `cli` of `sdlc waive --note` turned approvals into
waivers, and a change folder name put shell syntax into the command. The values that go into a suggested approval
now have a fixed shape.

### Changed
- **Breaking:** role names are plain tokens: a letter, then letters, digits, `.`, `_` or `-`. A role name in
  `openspec/roles.yaml` (`roles:`) or in `openspec/sdlc.yaml` (`roles:`, `approvers`, `high_risk_approvers`) that is
  not one is refused when the file is read (`invalid_roles` or `invalid_config`), and the message names the file, the
  field and the role.
- **Breaking:** the `cli` setting ends with the program: `sdlc`, or a path ending in `/sdlc` or `/sdlc.js`. A launcher
  and its options may come before it (`npx --no-install sdlc`, `node ./bin/sdlc.js`). Words after the program and empty
  words are refused with `invalid_config`.

### Fixed
- A folder under `openspec/changes/` whose name is not a change id (lowercase letters, digits and hyphens) is no
  longer listed as a change, so its name never reaches a suggested command. `sdlc doctor` names each such folder with
  a warning, and the text of `sdlc status` and `sdlc next` warns about it.
- Enforcement still reads every folder: locked tests, the plan gate, the stop check and takeovers apply to a folder
  with any name.

### Compatibility
- A project with a refused role name or `cli` value stops loading until it is renamed; the message says which value
  and why. A Windows npm shim path (`…/sdlc.cmd`) is refused: use `sdlc` on PATH or `node <path>/sdlc.js`.
- No stored format changes. JSON outputs keep their fields.

## 0.25.0 — 2026-10-21

0.24.0 was not released; its changes are part of this release.

### Changed
- Interface languages are found at run time: a catalog in `assets/locales/<code>.json` (with `assets/guide/<code>/`
  and `assets/roles/<code>/` when present) is used for that language, and English for any language without an
  installed catalog. The repository and the released package carry English only. `--locale` takes `en` or another
  installed catalog; the "Open questions" heading of a proposal is recognised in every installed catalog.
- The documentation is rewritten for reading: each page opens with what it is about, then an outline, short
  sections, lists instead of long enumerations, small diagrams and links onward. It describes the current behaviour
  only. A glossary explains the terms.
- The Claude Code plugin runs its PreToolUse check through `hooks/pre-tool.sh` inside the plugin (the same rules:
  quiet without the CLI, one retry, then a block with the reason), so the Claude plugin directory can follow it. The
  project install's hook command is unchanged.

### Added
- `sdlc approve <gate> --expect-digest <digest>` approves only the version the person read. When the gate's digest
  changed since, the approval is refused with the error code `digest_changed`, naming both versions, before anything
  is written: no approval, no log entry, no wait record, no checkpoint. It takes only the full `sha256:<hex>`: a
  shorter form could be matched by an agent that writes both versions. A gate without a digest gives the error the
  approval gives without the option (`gate_blocked` with its reason, or `gate_not_ready`); two different values are
  refused.
- `sdlc approve <gate> --preview` prints the gate's full digest and suggests the approval with `--expect-digest`
  filled in (the text line and the JSON `cli`); its JSON gives `digest`. With `--expect-digest` the same check is
  listed as a refusal at the place the approval checks it.
- `sdlc report --json`: each gate of an active change gains `digest` (when it has one), and every gate gains
  `approvals` and `staleApprovals`, each approval as `{role, by, person?, at, digest}`.
- `sdlc next --me --json`: an `approve-gate` item gains `digest`, from the same evaluation as its `cli`.
- The `gate.<g>.approved` and `gate.<g>.rejected` log entries carry `digest` as a field, so `sdlc log --json` shows
  which version was decided. Integration event bodies are unchanged.
- The plugin carries a listing icon (`.claude-plugin/icon.png`), and its README says what it stores and where it can
  send data. `PRIVACY.md` states that the authors collect nothing.
- Tests check that every relative link and anchor in the documentation resolves, and readability rules for the
  rewritten pages.

### Fixed
- The plugin manifest pointed to an unrelated npm package; it now points to the GitHub release.
- Three links of the user guide pointed to missing pages. The documentation called the MCP server read-only: it also
  offers the executors' board operations, never a person's decision. After a review rejection the course said the
  gate still waited for the reviewer; `sdlc next` hands the change to the agent.

### Compatibility
- A project that used an interface language other than English keeps working; its messages are English until that
  language's catalog is installed locally in `assets/locales`.
- Every JSON output only gains fields. Older log entries without `digest` read as before, and older versions read the
  new entries.

### Known limits
- The digest proves that the version did not change after the read that gave it, not that the files a person opened
  elsewhere are those bytes. Read the digest first, then the files, and read them again when it changes.

## 0.23.7 — 2026-10-18

### Changed
- `sdlc next` names the unticked tasks whose commits (trailers `SDLC-Change` and `SDLC-Task`) are already in HEAD and
  says to mark them done in tasks.md, for example after board results were merged.
- `sdlc board list` says when `openspec/.sdlc/log.jsonl` has uncommitted changes: the board host writes the board trail
  there and has to commit it.

### Fixed
- A queued wait event whose gate no longer waits on that digest (approved, rejected, waived, archived or changed) is
  dropped when the queue is sent, instead of reaching the chat out of date.
- Reading commands never create or rewrite a tracked file: when `openspec/.sdlc/.gitignore` lacks the queue's rule,
  it goes into `.git/info/exclude`; an existing file that has the rule is not rewritten (CRLF or LF).

## 0.23.6 — 2026-10-18

### Changed
- `sdlc init` and `sdlc update` change only the lines of the keys they set in `openspec/sdlc.yaml` (for example
  `tools`); every other line stays byte for byte.
- One name per tool: hook decisions record Claude Code as `claude-code`, like commit trailers and log events; the
  audit groups older `claude` entries with it.
- A team role that takes the place of a built-in subagent keeps what sdlc parses: the reviewer role keeps the exact
  finding format and the coverage line of `review.md`.
- `sdlc doctor` and the Codex guide say that a headless `codex exec` may run no project hooks after trusting them in
  `/hooks`; sdlc's command rules still apply.

### Fixed
- On Windows, `sdlc doctor` warns when Claude Code will not find Git Bash (no `CLAUDE_CODE_GIT_BASH_PATH`, no Git under
  Program Files): sdlc's hooks would not run and every tool call would be blocked. The fix names the variable and the
  bash.exe next to the git on PATH.
- A denied shell command records the files it writes in the hook decision, like an edit.
- `sdlc mcp serve --http` keeps idle connections for 65 seconds: a client that paused about five seconds between
  calls (an executor between board calls) no longer got `fetch failed` / `ECONNRESET`.

## 0.23.5 — 2026-10-18

### Changed
- `outputPath` in the JSON of `sdlc instructions` is relative to the project root (`openspec/changes/<id>/plan.md`),
  so an agent that writes it from the repository root puts the artifact into the change folder.
- Each claim of a task gets its own result branch: the first is `sdlc/<change>/<task>`, later ones
  `sdlc/<change>/<task>-<n>`. A retry no longer overwrites a rejected attempt, and `previousAttempts` keeps the head
  commit (`head`) of each one.
- The board tools over MCP accept numbers (`lease`, `minutes`, `cost`) as JSON numbers as well as strings.

### Fixed
- `sdlc board submit` and `sdlc task check-result` fetch a result branch the executor pushed to `origin` when the board
  host does not have it yet; only from `origin`, only a valid branch name, into a private ref. A name that is not a
  branch name is refused before any git call.
- `sdlc board list` shows a dispatched task without an agent as its executor, not `executor/?`.

## 0.23.4 — 2026-10-18

### Changed
- A settings proposal refuses an unknown key in an `mcp.servers` entry, an `events` receiver or a `context.sources`
  entry, and a source without `server`, naming the path (for example `events[0].events` written instead of
  `events[0].on`). A file already in place keeps working; `sdlc doctor` names its unknown keys.
- `sdlc config show` warns about an empty value in `args`, `headers` or `env` (a shell may have expanded `${…}`); the
  `sdlc-config` workflow says to single-quote such values.
- Event texts and the event's `project` field name `project.name`, else the package.json (or pyproject.toml,
  Cargo.toml, go.mod) name, else the folder. The stable event id still uses only `project.name`, so it stays the same
  in every clone.
- A secret in a person's free text (every `--note`, `answer --text`, `config propose --reason`, backlog titles) is
  masked before it reaches the log, the change record, events or the output, and the command says so.

### Fixed
- `${VAR}` in a receiver's `args` is expanded from the environment when the event is sent; the outbox keeps the
  reference. An unset variable keeps the event waiting and is named by `sdlc events list`, `flush` and `sdlc doctor`.
- The hint about an artifact at the repository root matches the exact file name (the project's `REVIEW.md` is not a
  misplaced `review.md`) and is translated.
- Messages in another language write MCP plainly.

## 0.23.3 — 2026-10-18

### Fixed
- Records written before 0.23.2 stay readable. A closed settings proposal (applied or dismissed) whose roles.yaml
  content has a `signing_key` that 0.23.2 no longer accepts no longer breaks `sdlc config show` and `sdlc config propose`;
  an open one is listed, `config show` marks its validation as failed and `config apply` refuses it. Past roles.yaml
  versions read by `sdlc approvals verify` treat such a key as no key; the current roles.yaml stays strict.

## 0.23.2 — 2026-10-18

### Added
- `sdlc health` reports `discipline.log-gaps` when a gate decision in a change record (approved, rejected, waived)
  has no entry in the log, for example after a line was deleted from `openspec/.sdlc/log.jsonl` by hand.
- `sdlc tests unlock --note <text>` records why the tests were unlocked; the log and `sdlc audit` show it.
- The evidence bundle of `sdlc audit --export` names the signing mode and the `signing_since` cutoff, and its legend
  explains `pre-signing`.
- `sdlc trace` lists every task, numbered or not, and reports the gaps `task-without-number` and
  `review-coverage-mismatch` (a coverage count in review.md that the findings do not match).

### Changed
- Commands that only read (status, next, list, show, log, health, audit, the dashboard) record waits in the
  git-ignored local queue, like hook decisions: running them, or an agent that runs them, leaves the working copy
  clean. The next command that writes the log moves the waits into the shared log.
- `sdlc config propose --set` changes only the lines of the keys it sets and keeps everything else byte for byte:
  alignment, flow mappings, comments and CRLF line ends. `sdlc config show` prints a minimal line diff.
- A proposal names the other open proposals for the same file; the `sdlc-config` workflow asks for one proposal per
  change.
- A roles.yaml proposal that turns signing on without `signing_since` says how many approvals are unsigned and will
  fail `sdlc approvals verify`.
- `sdlc next` says where an artifact found at the repository root belongs (`openspec/changes/<id>/plan.md`); the
  plan, build, verify, review and release workflows name `resolvedOutputPath`. The agent guide (AGENTS.md) says that
  the process settings change only through `sdlc config propose`.
- Review coverage may use one `### <pass>` heading per pass; the refusal shows the line a pass needs.

### Fixed
- `signing_key` in roles.yaml must be an OpenSSH public key line; a path or other text is refused naming the person.

## 0.23.1 — 2026-10-17

### Added
- `signing_since: <commit>` in `openspec/roles.yaml`: with `signing: warn` or `required`, approvals recorded in that
  commit or before it count as pre-signing, so a project with history can require signatures from now on. `sdlc
  approvals verify` names the cutoff; a value git cannot resolve is refused there, in the evidence export and in a
  roles.yaml proposal, and `sdlc doctor` reports it. A proposal that adds the key or moves it later is a weakening.

### Changed
- `sdlc guide bugfix` follows the plan gate: the plan names the test that reproduces the bug, a person approves the
  plan, then the agent writes the failing test, `sdlc tests lock`, the fix. The plan workflow says the same.
- The gates topic of the guide describes the judge: it runs before the person, records a verdict and never approves;
  its answer needs `pass`, `route` and `rework`, and `route` is recorded as advice.
- With `signing: off`, `sdlc approvals verify` says that signatures are not checked and how to turn signing on; the
  CI files from `sdlc ci init` say so next to the step.
- Hook decisions (`hook.denied`, `hook.warned`) go to the git-ignored `openspec/.sdlc/hook-log.jsonl` and move into
  the shared log with the next CLI command that writes it, so an agent's denied attempts no longer leave the working
  copy dirty. `sdlc log`, `health`, `audit`, the report and the dashboard read both; agents cannot write the queue.
- The log of config proposals names the person as `Name <email>`, like every other event; `sdlc config show` of an
  applied or dismissed proposal shows the diff as it was then.

### Fixed
- The read and search tools of Qwen Code and GigaCode (`grep_search`, `read_many_files`, `list_directory`,
  `search_file_content`, `web_fetch`, `google_web_search`) are reads: they work before the plan is approved and
  during a takeover, as the denials guide says.
- `sdlc validate` and `--all`, the CI step, report missing delta specs only for a full-track change that reached its
  spec stage; a new change and a lite or docs change pass. `sdlc approve spec` still refuses a gate without deltas.
- `sdlc license set` changes only the license block of `openspec/sdlc.yaml`; the YAML writer no longer adds default
  values the file did not have.

## 0.23.0 — 2026-10-17

### Added
- Settings changes by proposal. Agents cannot edit `openspec/sdlc.yaml` and `openspec/roles.yaml`; now an agent
  (or a person) runs `sdlc config propose --set <key>=<value> --reason <text>` (or `--file`, `--target roles`):
  the result is validated with the CLI's own parser and stored against the file as it is, and the file does not
  change.
- `sdlc config show [id]` lists the proposals or shows one: the diff, the validation and the warnings when it weakens
  the process (a lower enforcement mode, a gate no longer required, removed verify commands, protected or test paths,
  `auto_waive` on lite, fewer approvals; signing turned down or an emptied role in roles.yaml).
- `sdlc config apply <id>` and `sdlc config dismiss <id> --note` are a person's decisions: refused to agents by the
  CLI and the hooks, a maintainer with roles.yaml, a weakening needs `--yes`, and a proposal made before the file
  changed is stale. Applying keeps the file's header and logs `config.applied`.
- The `sdlc-config` workflow: the agent proposes the change, explains the warnings and gives the person the exact
  apply command; the health and adoption workflows use it for settings outside the adoption draft.

## 0.22.4 — 2026-10-17

### Changed
- The adoption draft shows each person's last commit; `sdlc adopt --apply` writes into roles.yaml only people with a
  commit in the last 12 months, the current git identity and people CODEOWNERS resolved, and says how many it left out.
- `sdlc new` prints the track it suggests, why, and the command a person runs (`sdlc track set lite --change <id>`).
- Scaffolded documents take the project name from package.json, pyproject.toml, Cargo.toml or go.mod instead of the
  folder name.

### Fixed
- `sdlc init` no longer adds a verify command that the test script's `pretest` or `posttest` already runs, so
  lint does not run twice; the summary says where it runs.
- The audit plans the high-risk approvals: on a change with risk high, a gate with `high_risk_approvers` counts one
  more approval per extra role.

## 0.22.3 — 2026-10-16

### Added
- `sdlc drop <change> --note <text>`, a person's decision: closes a change created by mistake. It is logged, moved
  to the archive with the reason (the record says `dropped`), its deltas never reach the living specs, and its backlog
  item goes back to open. Agents are refused, as for approvals.
- `sdlc backlog link <B-id> --change <id>` ties a change created with `sdlc new` to a backlog item: the item is in
  progress with the change, and archiving the change marks the item done.
- `sdlc init` and `sdlc doctor` say when git ignores the process files (`openspec/`, the agent folders, REVIEW.md) and
  which lines to add to `.gitignore`; projects whose `.gitignore` is an allow-list need them.
- `sdlc doctor` names a change record with git conflict markers and how to merge it, and warns when an `auto_waive`
  policy lists the `lite` track, which waives the gate for every change on lite.
- `sdlc status` and `sdlc next` warn when a gate of the change has no one who may approve it (roles, distinct
  approvers, the per-person limit), pointing to `sdlc roles who <gate> --change <id>`.
- Two worked examples in the documentation: adopting a large existing codebase, and tracks, small changes and human
  decisions.

### Changed
- On a high-risk change, `sdlc approve --preview` and `sdlc roles who` name every role the gate needs, so the product
  owner sees that the tech lead must approve as well.
- The guide and the `openspec/sdlc.yaml` header say that `auto_waive` matches the kind or the track.
- The adoption draft leaves out bots named "bot" or "robot" and addresses such as `npm-cli+bot@github.com`.

### Fixed
- After `sdlc rework`, the next step is the agent revising the artifact from the rework note, also when the gate had
  been rejected and approved before; the person is asked to approve only once the artifact changed.
- `sdlc new` and `sdlc backlog start --change` refuse the id of an archived change instead of creating a second change
  with the same id.
- A change whose plan gate was waived needs no tasks.md: a passing `sdlc verify` satisfies the verify gate.
- Running `sdlc approve` again for content you already approved records nothing and says "already approved".

## 0.22.2 — 2026-10-16

### Added
- Changes on other branches are named as a hint: `sdlc next --me` (`otherBranches` in JSON), `sdlc health` (the
  `info` finding `flow.branches`), `sdlc report` and the dashboard list the changes found on other local and
  remote-tracking branches as of the last fetch, with the branch to switch to. Health and the report still count only
  the checked-out branch.
- The health finding `quality.rejections`: a gate of one change rejected two times or more inside the window, with
  the threshold `health.rejections`.
- The dashboard shows the agent's share of the log ("Agent log events") next to the agent's commits.
- The first tour step opens with what a person joining a project that already uses sdlc runs: clone, `npm install`,
  `sdlc doctor --fix`, an entry in `openspec/roles.yaml`, `sdlc next --me`.
- Two worked examples in the documentation: a newcomer's first change, and the dashboard and the process health.

### Changed
- `sdlc report` in Markdown lists the events newest first: the latest 20, or with `--since` the whole period.
- `sdlc trace` reports one `tasks-without-trailers` gap for a change whose commits name none of its tasks, instead of
  one gap per task.
- `sdlc guide lifecycle` shows the qa gate and says how the agent's workflows are called in each tool; they are not
  `sdlc` subcommands.
- The health workflow gives the exact `sdlc backlog move` forms a person runs to order the drafted items.

### Fixed
- Fractional day thresholds (`stalled_days`, `lock_days`, `deferred_days`) work: the age is no longer rounded down to
  whole days before the comparison, and facts show it to one decimal.
- `sdlc explain` with no active change points to the ready backlog item instead of `sdlc new`.
- `sdlc backlog start` names the change `b<n>` when the item's title has no Latin letters, instead of an id made of
  its digits only.
- On the lite track the stepper no longer marks intent as the current step.

## 0.22.1 — 2026-10-16

### Fixed
- An open rejection stays visible: a gate whose latest decision is a rejection shows it on its row in `sdlc status`,
  with the person and the note, even while an earlier gate blocks it, and `sdlc next` carries the note until the gate
  is approved. Before, a qa rejection that sent a change back to build disappeared from both.
- `sdlc approve spec` validates the delta specs first: errors (a requirement without a scenario, no deltas) refuse the
  approval as `spec_invalid`; warnings such as the RFC 2119 "SHALL or MUST" advice are shown to the approver and
  recorded with the approval. `sdlc validate` judges the same way, so requirements written in another language than
  English are valid.
- The tasks template no longer ends with a "Run sdlc verify" task, which the verify gate itself kept blocked. In a
  change that still has such a task, a passing `sdlc verify` ticks it once every other task is done.

### Added
- Two worked examples in the documentation: a team adopting sdlc on an existing project, and a team building an
  application from scratch.

## 0.22.0 — 2026-10-15

### Added
- Market mode for the task board (B119): a person or the lead agent opens a timed auction for an open task
  (`sdlc board auction`); executors of the registry bid with an estimate (`sdlc board bid … --minutes [--cost]`, also
  the MCP tool `board_bid` for an executor token); when the window ends the next board command reserves the task for
  the winner by `board.market.rule` (`fastest`, `cheapest` or `first`); a person may award at once or reassign
  (`sdlc board award`). Auctions, bids and awards are in the log.
- Mesh executors (B120): every board write takes a request key (`--request <key>`, MCP argument `request`); a relayed
  or retried call with the same key and arguments answers as the first one and writes nothing new, the same key with
  other arguments is refused with `request_conflict`.
- Two process rules for agents (deny in `block`, a reminder in `warn`): `living-specs` — the living specs
  (`openspec/specs/**`) change only through `sdlc archive`, never by an agent's edit or shell write;
  `change-not-created` — an agent writes into a change folder only after `sdlc new` (or `sdlc backlog start`)
  created it; `openspec new change` from an agent's shell gets the same answer.
- The log records the agent of every CLI step run in an agent session (`agent`, next to the person's `by`); `sdlc log`
  shows it, and `sdlc audit` counts the agent's entries (`agentEvents`) next to the commit trailers.

### Fixed
- `sdlc backlog start` with a title without Latin letters starts the change as `b<n>` instead of failing on an empty
  id; a refused id points to `--change`.
- `sdlc update` in a fresh clone installs the local git hook and leaves the working tree clean: the manifest keeps one
  key order and is not rewritten, and nothing is logged, when nothing changed.
- `sdlc doctor` reads Qwen Code's folder trust: with folder trust off (Qwen Code's default) every folder is trusted;
  with it on, doctor warns only when the project folder is not trusted, the case where Qwen Code ignores the
  project's hooks and deny rules. The documentation said the opposite and is corrected.
- The `agent-marker` refusal names the variables the command clears, Qwen Code's and Codex CLI's included.
- A project without the `claude` tool gets no `CLAUDE.md` from the AI-ready layout, and its `AGENTS.md` lists the
  commands of the project's own agents.

## 0.21.3 — 2026-10-15

### Fixed
- A table in `sdlc guide` fits the terminal window: the widest columns are narrowed and their cells wrap by words
  within the column, instead of the whole row breaking at the window edge. The width is the terminal's, or `COLUMNS`
  when the output is not a terminal; output to a file or a pipe keeps the natural width.

## 0.21.2 — 2026-10-15

### Changed
- `sdlc guide` prints plain text in a person's terminal: headings underlined, tables as aligned columns, code blocks
  indented, without Markdown marks. An agent session still gets the Markdown; `--markdown` asks for it anywhere, and
  `--json` is unchanged.
- In every locale the names of the stages and the gates stay the English identifiers: a stage title starts with the
  stage name and its gates, as in "Plan (intent)", and the messages, the report and the built-in guide name the gates
  as intent, spec, plan, verify, qa, review and release.

## 0.21.1 — 2026-10-14

### Changed
- The documentation covers 0.21.0 everywhere: the README, the overview and roles lessons of the course and the
  handbook, and their command references (every command of the CLI) describe the executor registry, executor
  tokens and the task board.
- The built-in guide (`sdlc guide`) explains the executor registry and tokens (`roles`), the board tools over MCP
  (`mcp`), the registry and the board file among the records agents cannot edit (`denials#state-integrity`), and how
  to hand tasks to a swarm (`faq`).

### Fixed
- The documentation said that sdlc offers only read tools over MCP, and that executor tokens came in 0.20.x; a
  glossary row of the command reference held two terms.

## 0.21.0 — 2026-10-14

### Added
- An executor registry, `openspec/executors.yaml`: a person lists the executors (swarms of type representative,
  board, market or mesh), the highest risk and the kinds of change each may take, and labels for what it can do.
  It is a state file: agents cannot edit it. `sdlc task executors` shows it. With a registry, `sdlc task export`
  hands work only to a named executor allowed for the change (`--executor`), and `sdlc task check-result` wants
  every commit to carry `SDLC-Agent: <executor>/<agent>` naming such an executor. Each handed-out task and each
  check is in the log.
- Executor tokens: a person issues an executor its own token with `sdlc task executors token <id>`; the token is
  printed once and only its SHA-256 is kept in the registry. `sdlc mcp serve --http` accepts it besides
  `SDLC_MCP_TOKEN` and knows the calling executor from it; a new token or a removed executor revokes the old one at
  once.
- A task board: `sdlc board list|claim|heartbeat|release|submit`. The open tasks of changes whose plan is approved
  are on the board; an executor's agent claims a task with a lease, keeps it with heartbeats, releases it or submits
  a result branch, which goes through the result check. Two agents cannot hold one task; a task whose agent stops
  sending heartbeats is open again. The board lives in `openspec/.sdlc/board.json` of the clone that serves it (not
  committed, agents cannot edit it); every claim, release, expiry and submission is in the log.
- `sdlc board reopen --change <id> --task <n.m> --reason <text> [--escalate]`: a rejected result opens its task again
  with the reason, which the board and the next work item show; `--escalate` keeps the executors that failed it from
  claiming it again.
- `sdlc board dispatch`: a person or the lead agent reserves a task for one executor, typically a swarm's
  representative, with a lease; unanswered, the task returns to the pool.
- Board tools over MCP: `board_list` for every client; `board_claim`, `board_heartbeat`, `board_release` and
  `board_submit` only for a client that presents an executor token, and the executor always comes from the token,
  never from the arguments. No MCP tool dispatches, reopens or takes any decision.
- The dashboard and `sdlc report` show the board: open, dispatched, claimed and submitted tasks per change with
  their executor, agent and lease end, and the count per executor. They only read.

### Changed
- The task contract (`schemas/contracts/task.schema.json`, `result.schema.json`) gains the executor, the
  `SDLC-Agent` trailer, the earlier attempts of a reopened task and the new problem codes.
## 0.20.3 — 2026-10-14

### Fixed
- A plan-gate denial points to `sdlc guide denials#plan-gate` once instead of twice.
- `sdlc next` after a debate no longer names the next step as an agent's.
- A literal credential after `Bearer`, `Basic`, `Token` or `Bot` in the MCP registry is refused whatever its shape,
  and an agent edit that adds a credential after `Bearer` or `Basic` is denied.
- `sdlc next` and the Claude Code status line name the stage in the reader's language, as `sdlc status` does.
- The daily summary text names the active changes and the changes waiting for people separately; with nothing
  waiting, it no longer calls the active changes waiting.

### Changed
- The documentation: the status line reads the session on stdin; `sdlc mcp check` exits 1 for an unavailable server
  only with `--strict`; `unknown_person` is the `--json` code; the guide warns that `sdlc audit --export` into a
  folder inside the project that git does not ignore makes the verification of the active changes stale.

## 0.20.2 — 2026-10-13

### Fixed
- `sdlc status` shows who approved a gate in the reader's language (an English word was left in other languages), and
  with no active change it names only the project's own tools to start one.
- The approval line in other languages no longer assumes the approver's gender.

## 0.20.1 — 2026-10-13

### Fixed
- A person's note, a reason or a judge's text that ends with a period no longer reads with two periods in a message
  (for example after a failing judge verdict in `sdlc next`); the message after `max_loops` puts a colon before the
  judge's text.
- `sdlc team list` shows the packs of `openspec/sdlc.yaml`: whether each is synced, waits for a person
  (`sdlc team accept --pack <name>`) or is in effect, and its lenses, workflows and checks (JSON `packs`).
- The 0.19.0 section of this changelog had lost its heading.

### Changed
- The documentation is checked against the CLI: every command and workflow is described in the reference documents
  and in the command reference of the course and the handbook; the course and the handbook have lessons on the judge
  gate and on extension packs; the demo accepts a company pack with a review lens.

## 0.20.0 — 2026-10-13

### Added
- A judge gate. `gates.<g>.judge` names a judge for an approval gate: a command (`run`) or an MCP tool of the registry
  (`server`, `tool`), a rubric file of the project (`rubric`) and `max_loops` (default 3). `sdlc judge --gate <g>
  --change <id> [--json]` (anyone, an agent too) sends the rubric and the gate's artifacts to the judge and records its
  verdict `{ pass, route, rework }`, bound to the digest of those artifacts. Until a verdict passes for the current
  artifacts, the gate is blocked: a person cannot approve, and `sdlc next` asks the agent to run the judge or to rework
  the artifacts with the judge's instruction. A changed artifact makes the verdict stale. A passing verdict is
  evidence only: a person still approves. After `max_loops` failing verdicts the loop stops and `sdlc next` hands the
  gate to a person. A command judge runs as an agent, so it can never approve or unlock. An answer that is not a
  verdict is refused (`judge_invalid_answer`) and records nothing.
- Extension packs bring review lenses, workflows and gate checks, next to roles and skills. A pack may hold
  `lenses/<id>.md` (a review lens named `<pack>-<id>`: `sdlc review context` gives its text and `sdlc review check`
  requires its coverage line), `workflows/<id>.md` (a workflow generated as the skill `sdlc-<pack>-<id>`; it never
  replaces a built-in one) and `checks.yaml` (`verify:` checks, named `<pack>/<name>` and run by `sdlc verify` as an
  agent). Nothing a pack brings is in effect before a person accepts it with `sdlc team accept --pack <name>` (the
  maintainer role with `openspec/roles.yaml`), bound to the digest of its contents: a new version waits for a new
  acceptance. A pack with workflows or checks must be pinned to a git commit (40 hex digits) or an exact npm version
  (`pack_not_pinned` otherwise). A pack that calls a person's sdlc command in a check or a workflow is refused
  (`pack_forbidden_command`).

## 0.19.0 — 2026-10-13

### Added
- `sdlc mcp serve --http <host:port>` serves the same read-only tools to remote MCP clients over Streamable HTTP at
  `/mcp`. A bearer token is always required, on localhost too: the environment variable `SDLC_MCP_TOKEN`, at least
  16 characters (there is no flag for it). Without it the server does not start (`token_required`). A request without
  the token or with another one gets 401, a browser `Origin` of another host or port gets 403, any path but `/mcp`
  gets 404, and a request body is at most 1 MB. Port 0 picks a free port; the server prints its URL on stderr. New
  read-only tools in both transports: `health`, `report` and `explain`. There is still no decision over MCP.
- Events across clones. `gate.<g>.awaiting` and `gate.<g>.overdue` get an id from `project.name` (when set), the
  change, the gate, the event and the digest the gate waits on, not from the time. Every clone and CI send the same
  id for the same wait, so a receiver keeps one. A person in `openspec/roles.yaml` may list chat handles
  (`chat: { telegram: "@alice_tg", slack: U0ALICE }`). A receiver in `events` with `chat: telegram` gets
  `waitingForChat` with those handles, and its message mentions them; a receiver without `chat` never gets handles.
- `sdlc events summary [--since <date>] [--json]` records the event `summary.daily`: the counts of changes done,
  active, waiting for people and blocked, and the waiting changes. It goes to the receivers whose `on` matches
  (`summary.*` or `summary.daily`). It is not in the default patterns, so a receiver opts in. One summary per project
  and day. A Telegram MCP server is a receiver like any other: sdlc has no chat API of its own. The example script
  `assets/examples/daily-summary.mjs` still writes a file.
- `sdlc triage intake [--json]` reads one alert as JSON on stdin (`{ id, title, severity?, url? }`) and adds a backlog
  item with the source `alert:<id>`. The same alert again adds nothing (`duplicate: true`); input that is not JSON, or
  an alert without an id or a title, is refused with `invalid_alert`. It never sets the priority: a person orders the
  backlog.
- GitHub Issues and the backlog stay linked through the team's GitHub MCP server:
  `issues: { server: github, repo: owner/name }` in `openspec/sdlc.yaml`, where `github` is a server in `mcp.servers`
  (sdlc holds no token). `sdlc backlog import --issues` adds one item per open issue that is not linked yet, with the
  field `Issue: GH-<n>`; pull requests are skipped, and a second import adds nothing. Without `issues` it is refused
  with `issues_not_configured`. Archiving a change whose item has an issue comments on the issue and closes it,
  through the event outbox: a failing server does not fail the archive, and `sdlc events flush` delivers later.
- Context packs from the team's knowledge server: `context.sources` in `openspec/sdlc.yaml`, a list of
  `{ name, server, resource | tool, args?, stages, owner, fresh_days? }`. `sdlc context pull [--name <name>] [--json]`
  writes `docs/context/<name>.md` with the usual header (`source: mcp:<server> <resource or tool>`, `updated:` today).
  The packs stay in git and under review, and `sdlc instructions` stays offline. A failing source leaves its file as
  it was.
- The task contract for executors of any type. `sdlc task export --change <id> [--task <n.m>] --json` gives one work
  item per open task (contract `sdlc.task/1`): the task, the risk, the base commit, the plan's files, the spec
  scenarios, the verify checks, the forbidden paths, and where the result goes (the branch `sdlc/<change>/<task>` and
  the trailers `SDLC-Change` and `SDLC-Task`). It works only while the plan gate is approved and fresh
  (`plan_not_approved` otherwise). `sdlc task check-result --change <id> --branch <ref> --json` checks a returned
  branch: a missing trailer, an unknown task or a forbidden path is a problem (exit code 1); files outside the plan are
  a warning. Both commands only read: they merge nothing and approve nothing, and any actor may run them. The JSON
  Schemas are `schemas/contracts/task.schema.json` and `schemas/contracts/result.schema.json`.

### Changed
- The CI configuration from `sdlc ci init` (GitHub and GitLab) now ends with `sdlc events flush`, also when a check
  failed, so the waits seen in CI reach the receivers. An existing file gets the step with `sdlc ci init --force`.
- Internal: the lifecycle code is split into one module per gate, with no change in behaviour.

## 0.18.0 — 2026-10-13

### Added
- `verify.require_behaviour: true` (default `false`) makes the verify gate also need the behavioural table of
  `verification.md`: one row per spec scenario, as `sdlc verify --check --strict` checks it. Without the rows the gate
  is not satisfied, its reason names the uncovered scenarios, and `sdlc next` asks the agent to fill the table.
- An optional `qa` gate between verify and review: `gates.qa: { required: true }` (default `required: false`,
  `approvers: [qa]`). After verification passes, a person with the `qa` role accepts the evidence with
  `sdlc approve qa --change <id>`; review waits for it. The approval covers `verification.md` and the recorded verify
  run, so a new `sdlc verify` makes it stale and `sdlc next` asks again. `sdlc reject qa` sends the change back to the
  agent to fix and verify again. When the gate is not required, it does not appear. An agent can never approve it.

### Changed
- Team decisions go by role. With `openspec/roles.yaml`, `sdlc team accept` needs the `maintainer` role, and
  `sdlc backlog move` and `sdlc backlog drop` need `product-owner`. A person without the role is refused with
  `missing_role`, and the message names who may. Without the file any person may decide, as before; an agent never.
- `sdlc team list` shows "a newer draft waits" (JSON `newerDraft: true`) when a draft in `docs/agents/drafts/` differs
  from the accepted role.

## 0.17.0 — 2026-10-13

### Added
- `sdlc ci init --provider github|gitlab [--check <server>] [--force]` writes a starter CI configuration. It installs
  this sdlc version from the release package and runs `sdlc validate --all` and `sdlc approvals verify` on a full
  clone. GitHub gets `.github/workflows/sdlc.yml` (`fetch-depth: 0`, Node 20). GitLab gets `.gitlab/sdlc.yml` (one
  job, `GIT_DEPTH: "0"`) and, only when there is none, a `.gitlab-ci.yml` with `include: [{ local: .gitlab/sdlc.yml }]`.
  An existing `.gitlab-ci.yml` is never edited: the command prints the include line to add. An existing file is kept;
  `--force` rewrites it. Only a person may run the command: it is refused in an agent session and by the hook.
- `sdlc ci init --check <server>` adds a `ci-green` check of that registry server to `verify.mcp`: GitHub
  `list_workflow_runs` with `head_sha: "${HEAD}"`, GitLab `list_pipelines` with `sha: "${HEAD}"`, waiting up to
  900 seconds while a run is pending. Confirm the server's tool and argument names with `sdlc mcp check --args`.
- The build workflow runs the `sdlc-simplifier` subagent after the last task and before `sdlc verify` by default.
  `stages.build.simplify: false` turns it off; only the build stage takes `simplify`. Existing projects get the step
  with `sdlc update`.

### Changed
- A `verify.mcp` or `release.mcp` check whose arguments use `${HEAD}` is not called while the working tree has
  uncommitted changes outside `openspec/` (modified, staged or untracked files). It fails with a reason to commit (and
  push) first. Checks without `${HEAD}` run as before.

## 0.16.3 — 2026-10-12

### Fixed
- `signing: required` can pass after a signed first-key bootstrap in an existing `roles.yaml` history.
- A stale branch merge, deleted `roles.yaml`, shallow clone or graft can no longer make required verification pass.

### Changed
- Roles history reports `pre-signing`, `bootstrap`, `merge` and `bootstrap-conflict` statuses.
- Required verification needs the full git history. CI should check out with `fetch-depth: 0`.

## 0.16.2 — 2026-10-12

### Added
- Registry servers can set `agents: false` to serve the CLI without being added to agent MCP settings or workflows.
  Turning it on removes sdlc's entries and keeps entries added by a person. The default is `true`.
- `sdlc audit --since <date>` filters the plain audit; archived change audits include active-period commits and
  `agentCommits: { agent, total }` for commits with that change's `SDLC-Change` trailer.
- Personal CODEOWNERS handles in `roles.yaml` resolve for reviewer suggestions and adoption drafts; adoption text
  names unresolved handles.

### Docs
- List all seven `sdlc mcp serve` tools, including `guide`.
- Explain where `mcp-stage` recognizes MCP tool names and where live tool names remain unverified.
- Document the signed `roles.yaml` key bootstrap and the verification output observed in a temporary repository.

## 0.16.1 — 2026-10-12

### Added
- `sdlc init --roles` creates or keeps the starter `openspec/roles.yaml`; only a person may run it.
- `sdlc dashboard --watch` rebuilds on `openspec/` changes and can serve the page with auto-refresh.
- `sdlc doctor --fix` repairs sdlc-owned files, hooks and a missing `REVIEW.md`, and lists manual work.
- Event receivers can opt into masked rejection or rework notes with `include_note: true`.

## 0.16.0 — 2026-10-12

### Added
- `$any` matches at least one item in an MCP check's answer list for `expect` and `wait_while`.
- `sdlc mcp check` shows tool argument schemas in JSON and with `--args` in text.
- `sdlc log` filters by event and date; `sdlc health` supports one-run windows with `--since` or `--days`.

## 0.15.4 — 2026-10-12

### Fixed
- Git hooks installed by `sdlc init` and `sdlc update` mark GigaCode-only commits as `SDLC-Agent: gigacode`.
- `report --out`, `dashboard --out` and `audit --export` warn when an unignored project output makes verification stale.
- `import bmad` rejects paths outside the project, including links; `--change` used to read and import such folders.
- `approvals verify` keeps committed approvals' status after `archive`, before the archive move is committed.

## 0.15.3 — 2026-10-12

### Fixed
- The `Next:` line after a command, the status line, `sdlc instructions` and the waits recorded by `sdlc events` now
  check whether the code changed after verification, as `sdlc next` and `sdlc status` do. Before, after a later code
  change and a new `sdlc verify`, the `Next:` line said "archive" while a code owner had to re-approve the review,
  and the status line said "Done" while the code was unverified. The status line takes about 0.3 s longer.

## 0.15.2 — 2026-10-12

### Fixed
- `next --me` lists questions awaiting my answer; `next` asks for the answer first, and `explain` names the people.
- `backlog start` sends an incomplete draft intent to the agent before asking the product owner to approve it.
- With `min_approvals: 2`, hints name only people who have not yet approved.
- `roles who --change` uses the change's risk and omits people refused only for lacking the required role.
- With `design.debate: true`, `next` sends an incomplete debate to the agent, not the product owner.
- The `state-integrity` denial for `openspec/roles.yaml` names that file and its approval policy.
- `trace` preserves `deferred (D1)` findings and their deferred item links.
- `approvals verify` text output reports each approval's trailer status.
- `import bmad --dry-run` prints a text summary unless `--json` is given.
- Repeated `import bmad --to-backlog` skips epics and items already imported and reports them.
- The BMAD importer renders actor-first requirements as "The system SHALL let the policyholder see …".

### Changed
- Imported backlog epics may record `Source: bmad <folder>#<key>` below `Goal:`; older files still read as before.

## 0.15.1 — 2026-10-11

### Added
- `verify.mcp` and `release.mcp` checks can wait for a pending answer with `wait_while` and `wait_seconds`.
- `sdlc mcp check --strict` exits 1 when a registry server cannot be reached, for CI use.
- `sdlc doctor` warns when a registry `${VAR}` in `env` or `headers` is unset, naming the server and variable.
- `sdlc backlog add` refuses an open item with the same source type and ref; `--allow-duplicate` overrides this.

### Fixed
- The test suite uses one temporary root per run and removes it, leaving no temporary folders behind.

## 0.15.0 — 2026-10-11

### Added
- **Events as a ready message.** A receiver in `events` may set `message: <argument>` (for example `message: text`). sdlc then calls the tool with the static `args` plus that argument set to one line of text, and without the `event` object, so a Telegram bot's `send_message(chat_id, text)` takes events directly, with no adapter. The text names the project, the change, the gate and the people by their names from `roles.yaml`, in the locale of the command; it never carries an email, a note, a command or its output. The text is built when the event is queued, so an event that waits in the outbox reads the same when it is sent.
- **`sdlc verify --list` shows the MCP checks.** The `verify.mcp` checks are listed with their name, server, tool and whether they are required, next to the commands.

### Fixed
- **After a rework or a rejection, the gate waits for a person again.** Before, `sdlc next` kept asking the agent to revise. Now, once the agent has changed the gate's artifacts, `sdlc next` names the person, `sdlc next --me` lists the gate for them, and the `gate.<g>.awaiting` event is sent. Until then the agent revises. A rejected review works the same way: the agent fixes what review.md asks, then the reviewer decides again.

## 0.14.7 — 2026-10-11

### Added
- **Team skills for every configured tool.** When a person accepts a role, its vetted skills are installed into the skills folder of every tool the project is set up for: `.claude/skills/<id>` (Claude Code; OpenCode reads it too, so with Claude Code there is no `.opencode` copy), `.opencode/skills/<id>` (a project with OpenCode but without Claude Code), `.cursor/skills/<id>` (Cursor), `.agents/skills/<id>` (Codex CLI), `.qwen/skills/<id>` (Qwen Code) and `.gigacode/skills/<id>` (GigaCode). Before, only Claude Code and OpenCode projects got the team's skills. The hook guards every copy, and `sdlc team check` checks every copy. `openspec/.sdlc/team.json` records all the folders of a skill (`dirs`); older records with only `dir` are still read.

### Fixed
- **Cursor's user-level hooks are the guard's configuration.** An agent's edits and shell writes of `~/.cursor/hooks.json` are denied (rule `guard-config`), as for the user settings of Claude Code, OpenCode, Codex CLI, Qwen Code and GigaCode: they can switch the guard's hooks off. This is a security fix of the guard.

## 0.14.6 — 2026-10-11

### Changed
- **The plan gate opens only the files of the plan when several changes are active.** With one active change, an approved plan opens code edits as before. With several, the agent may edit code, or write it through the shell, only in files that an approved plan lists under "Files that change"; any other file meets the plan gate (denied in `block` mode, a reminder in `warn` mode). An approved plan that lists no file opens nothing while another change is active. Editing plan.md after its approval voids the approval.

### Fixed
- **The takeover holds every path the plan lists.** Under "Files that change", plain list items (`- src/greet.js (modified)`) and globs (`src/legacy/**`) now count as well as paths in backticks. The takeover, rework and the warning about planned files the change did not touch read this list with one parser; plan drift in the review context still reads the whole plan.
- **The takeover fails closed.** A plan whose "Files that change" list names no path holds the whole project, as a change without plan.md does.
- **The `Next:` line and the status line agree with `sdlc next`** after a review or release approval, instead of naming the review gate again.

## 0.14.5 — 2026-10-09

### Added
- **A course for every role.** [sdlc in practice](docs/en/course/README.md): twelve modules of short lessons that take a team — product owner, tech lead, developer, QA, code owner, release manager, platform engineer, engineering manager and an auditor — through a new project and the conversion of an existing one, with Claude Code and MCP servers for GitHub (issues, pull requests, Actions), a knowledge base and Telegram. Every command in it was checked against the CLI, and the outputs come from real runs. It is written to be cut into training videos.
- **A supported-tools table** in the user guide: for each of the six tools, how a workflow is called, what holds the gates, the agent marker and the main limit.

### Fixed
- **`sdlc help` knows every supported tool.** `sdlc help --json` gives each workflow's invocation for Claude Code, OpenCode, Cursor, Codex CLI, Qwen Code and GigaCode; the text help shows the invocations of the tools the project is set up for. Help never fails on a broken `openspec/sdlc.yaml`.
- **The health and team workflows have a title and a description** in `sdlc help`, in English and other languages, instead of their key names.
- **The documentation covers every supported tool** where it still spoke of Claude Code and OpenCode only.

## 0.14.4 — 2026-10-09

### Security
- **No code of an npm pack runs, on any npm.** npm 10 runs a package's `prepare` script when `npm pack` is given a folder or a git spec, even with `--ignore-scripts` (npm 11 does not), so with npm 10 a team pack listed as `npm: ./folder` or `npm: github:…` could run its code during `sdlc team sync`. An npm pack is now only a registry package (`name`, `name@1.2.3`, `@scope/name@^1`) or a `.tgz` (a path or an `https://` URL); a folder or a repository is refused when the configuration is read — put a repository in a `git:` pack, which never runs anything. npm also runs with `npm_config_ignore_scripts=true`. If you used a folder or a git spec under `npm:` with npm 10, review what its `prepare` script does.

### Fixed
- **The release build on Linux.** A test wrote a team's own git hook without the executable bit, which Linux ignores; the product was not affected. Every push and pull request is now tested on Linux with npm 10 and npm 11 before a release is tagged.

## 0.14.3 — 2026-10-09

### Fixed
- **A failing hook no longer opens the gates in Codex, Qwen Code and GigaCode.** Codex lets a tool call through when its hook exits non-zero (exit 2 too), crashes, prints bad JSON or times out — only a JSON `deny` blocks (checked live with codex-cli 0.158.0); Qwen Code documents the same. When sdlc's pre-tool hook fails to load or throws, the sdlc command now answers that `deny` itself for these tools, as Claude Code's guard and the OpenCode plugin already block a hook that cannot run. A CLI that is not installed still lets the call through, and `sdlc doctor` warns about it.

## 0.14.2 — 2026-10-09

### Changed
- **More shell writes count as edits, in every tool.** Before the plan is approved, `git checkout -- <paths>`, `git restore`, `git mv`, `git apply` and `patch` (the files the patch names), downloads (`curl -o`, `wget -O`, `Invoke-WebRequest -OutFile`), file writes in one-line `node -e` and `python -c`, and commands inside `iex`, `Invoke-Expression` and `Start-Process` are denied like an edit of code. Branch switches, `git restore --staged`, `git apply --check`, reads and discarded downloads are not affected.
- **The second layer covers more spellings.** With `cli: sdlc`, Codex's command rules and Qwen Code's and GigaCode's `permissions.deny` also refuse a person's commands spelled `scdl`, `sdlc.cmd` and `scdl.cmd`, and they refuse `sdlc adopt --apply`; `sdlc uninstall` removes these entries too.

### Fixed
- **Codex's `config.toml` with multi-line strings.** A line inside a `"""…"""` or `'''…'''` string that looks like a table header is no longer taken for one, so adding or removing sdlc's MCP tables keeps such a file intact.

## 0.14.1 — 2026-10-09

### Added
- **Qwen Code and GigaCode as tools.** `sdlc init --tools qwen` (or `gigacode`) writes the workflows as skills with thin commands (`/sdlc-next` and the like), the subagents (read-only roles cannot write files) and, in `.qwen/settings.json` or `.gigacode/settings.json`, the tool's own hooks, `permissions.deny` rules for a person's commands and the MCP servers; your own settings stay. Edits before the plan is approved (`write_file`, `edit`, a shell write) and a person's decisions in the agent's shell are denied — the deny rules hold even in YOLO mode — protected files stay protected, and the session starts with the change and who acts next. `QWEN_CODE=1` marks the agent's shell, so `sdlc approve` refuses there and commits from it carry `SDLC-Agent: qwen`; clearing it is denied, also in cmd.exe syntax (`set QWEN_CODE=`). `sdlc doctor` reminds you that Qwen Code runs a project's hooks only in a trusted folder. An agent cannot write `~/.qwen/settings.json` or `~/.gigacode/settings.json`. **GigaCode support is experimental**: it follows GigaCode's formats and Qwen Code's behaviour and was not checked on a live installation. See [Qwen Code and GigaCode](docs/en/17-qwen-gigacode.md).

## 0.14.0 — 2026-10-09

### Added
- **Codex CLI as a tool.** `sdlc init --tools codex` writes the workflows as skills (`.agents/skills/sdlc-*`, `$sdlc-next` and the like), the subagents (`.codex/agents/sdlc-*.toml`), the sdlc MCP server and the team's servers as `[mcp_servers.*]` tables in `.codex/config.toml` (your own tables stay), Codex's own hooks (`.codex/hooks.json`) and command rules (`.codex/rules/sdlc.rules`). An `apply_patch` or a shell write to code before the plan is approved is denied, a person's decisions in the agent's shell are denied by the hook and refused by the rules, protected files stay protected, and the session starts with the change and who acts next. `CODEX_CI=1` and `CODEX_SESSION_ID` mark the agent's shell, so `sdlc approve` refuses there and commits from it carry `SDLC-Agent: codex`. `sdlc doctor` reminds you that Codex runs a project's hooks only after you trust them in `/hooks`. Checked live with codex-cli 0.158.0. See [Codex CLI](docs/en/16-codex.md).

### Changed
- **A write through the shell counts as an edit, in every tool.** Before the plan is approved, `echo … > src/app.js`, `tee`, `cp`, `mv`, `install`, `sed -i`, `perl -i`, `touch`, `truncate`, `dd of=`, PowerShell's `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `Tee-Object`, `New-Item`, `Copy-Item`, `Move-Item`, `Rename-Item` and the .NET `File` writers to code are denied like an edit — also inside `bash -c`, `cmd /c` and `powershell -Command`, and for an `apply_patch` run through the shell — and so are such writes to locked tests and to `enforcement.protected_paths`. Quoted text and here-strings are content, not commands; reads, `2>&1`, `/dev/null`, paths outside the project and the change folder under `openspec/` are not affected.
- **Codex's user-level settings are the guard's configuration.** An agent's edits and shell writes of `~/.codex/config.toml` and `~/.codex/hooks.json` (or under `CODEX_HOME`) are denied, as for Claude Code's and OpenCode's user settings: they can switch the project's hooks off.

### Fixed
- **A `cli` with a Windows drive letter.** `cli: node C:/tools/sdlc/bin/sdlc.js` was written by `sdlc init` but refused when the configuration was loaded, so every later command failed and the hooks let everything through. The colon is allowed now, and `sdlc init --cli` refuses a value the configuration could not load before it writes anything.
- **`npm test *> $null` in PowerShell** is no longer denied as a write to the guard's configuration (`*>` is PowerShell's all-streams redirect, not a glob).

## 0.13.1 — 2026-10-08

### Added
- **The team's MCP servers in Cursor.** `sdlc update` lays the registry (`mcp.servers`) out into `.cursor/mcp.json` too — stdio as `{ command, args, env }`, http as `{ url, headers }`, secrets as Cursor's `${env:VAR}` — next to the sdlc server; servers added by hand stay.

## 0.13.0 — 2026-10-08

### Added
- **Cursor IDE as a tool.** `sdlc init --tools cursor` writes the workflows as skills (`.cursor/skills/sdlc-*`) with thin commands, the subagents, an always-applied rule about the process, the sdlc MCP server (`--mcp`) and Cursor's own hooks (`.cursor/hooks.json`): edits before the plan is approved and a person's decisions in the agent's shell are denied, protected files stay protected, the session starts with the change and who acts next. `CURSOR_AGENT=1` marks the agent's terminal, so `sdlc approve` refuses there, and commits from it carry `SDLC-Agent: cursor`. `sdlc doctor` checks the hooks and says that separation of duties in Cursor rests on that marker, and on Windows that Git Bash terminals can break Cursor's hooks. See [Cursor IDE](docs/en/15-cursor.md).

## 0.12.0 — 2026-10-08

### Added
- **Evidence export for auditors.** `sdlc audit --export <folder> [--since <date>] [--change <id>]` writes one folder with every approval and its signature and trailer status (`index.json`, `index.md`), the change folders and the project log of the period. Only files inside openspec/ go in; links are skipped; an existing non-empty folder is refused.
- **Changelog from the specs.** `sdlc changelog [--change <id> | --since <date>]` lists the requirements added, changed and removed by the delta specs; the release workflow puts it into release.md.
- **Commits made by agents are marked.** sdlc installs a `prepare-commit-msg` git hook that adds `SDLC-Agent: <agent>` to commits made in an agent session (also with `--no-verify`) and never to a person's; `sdlc audit` and the dashboard show the agents' share. A hook the project already has is kept (doctor shows how to chain it), and a hooks folder outside the project is never written.
- **The debate lens.** With `design.debate: true`, two read-only `sdlc-advocate` subagents argue the key design decision from opposite priorities, and the spec gate waits for the `## Debate` section in design.md with both positions and the decision. Off by default.
- **A daily summary example.** `assets/examples/daily-summary.mjs` writes done, next, blocked and waiting on people to a file from `sdlc report`; run it from a scheduler. It publishes nothing by itself.

## 0.11.4 — 2026-10-08

### Added
- **People answer the open questions.** `sdlc answer <n> --change <id> --text "…"` records a person's answer to an open question of intent.md, proposal.md or design.md, in the artifact and in the change record; `sdlc answer --list` shows them. The intent and spec gates cannot be approved while a question has no recorded answer; an answer written into the file by hand or by an agent does not count, and a reworded question needs a new answer. `questions.required: false` turns it off; approvals given before are not touched. A change record with answers is format version 3, so an older sdlc refuses it instead of dropping the answers.
- **Participation of people, planned vs actual.** `sdlc audit` and the dashboard compare, per change and for the project, the decisions the track plans (gates and approvals, counting `min_approvals`) with what happened: approvals, reworks, takeovers, waivers, answers and the hours gates waited for a person.
- **A guided tour.** `sdlc guide tour [step]` walks a newcomer through the calculator demo in seven short steps, in English and other languages.

### Fixed
- **A policy waiver stays as it was.** The first evaluation by a person's command that applies an `auto_waive` policy records the waiver on the change (an agent's session never does), so removing the policy later does not un-waive it, and archived changes are never waived by a policy.
- **Rework cycles of older records.** A rework recorded before 0.11.2 counted as one cycle; the count now comes from the change history, so the rework-limit hint appears when it should.

## 0.11.3 — 2026-10-08

### Added
- **Project health.** `sdlc health` lists findings on flow, quality, discipline and configuration — long waits on people, stalled changes, old deferred work, first-pass verification, the most common rework reason, plan drift, open findings, trace gaps, frequent waivers, the lite track on behaviour changes, forced archives, repeated approvals, repeated hook denials of one rule, long test locks, missing verification commands, enforcement off or warn, one person holding every role, signing off, stale context packs and doctor problems — each with a level, the facts and a recommended improvement. No single score; thresholds under `health` in `openspec/sdlc.yaml`.
- **The health workflow** (`/sdlc:health`) and a read-only `sdlc-health` subagent explain the findings and draft improvements as backlog items with source `health`; ordering them stays a person's decision.
- **Health where people look.** A bad finding shows as one line at the agent's session start, `health.degraded` / `health.recovered` go to the log and to event receivers (both are among the default events), and the dashboard has a health section.
- **`sdlc explain --change <id>`** says why a change is where it is: the stage, the open gate and its reason, what it waits for, the steps that unblock it and the latest decisions.
- Guide topic `sdlc guide health`.

### Fixed
- **A slow tool is no longer reported missing.** `sdlc doctor` (and the init wizard) said "not on PATH" for codegraph or the OpenSpec CLI when they answered `--version` slowly on a busy machine; a tool that is on PATH is now found, and doctor's own PATH check no longer spawns a shell.
- The init wizard tests no longer run the real dependency installer or the codegraph indexer.

## 0.11.2 — 2026-10-08

### Added
- **Re-approval after a rework needs a change or a reason.** Approving a gate again with nothing changed since the approval before the rework is refused without `--note`; `approve --preview` shows it.
- **Auto-waive policy.** `gates.<gate>.auto_waive: { kinds, tracks }` waives the intent, spec or plan gate for matching changes (never verify, review or release; a kind chosen by an agent does not count), logged as `gate.<gate>.auto_waived` and shown in the audit as a policy, not a person's decision.
- **Approval trailer.** `sdlc approve` proposes a commit message with `SDLC-Approval: <change>:<gate>:<digest>`; `sdlc approvals verify` reports whether that commit exists.
- **Rework cycle limit.** After `rework.max_cycles` reworks of one gate (default 3), `sdlc next` asks a person to take over or review the scope.
- **Planned files that did not change** (listed under "Files that change" in plan.md) are reported by `sdlc verify` and in the evidence (a warning, not a failure).
- **Verification limits and attachments.** `verification.md` has a "Not run / limits" section, and the files in the change's `verification/` folder are listed as links.

## 0.11.1 — 2026-10-07

### Fixed
- **Agents cannot weaken the review policy or the artifact rules.** The review policy (`REVIEW.md`, its usual places, or the path in `review.policy`), the sdlc schema in `openspec/schemas/sdlc/` and OpenSpec's `openspec/config.yaml` are guard files: an agent's edits and shell writes are denied, also in `warn` mode; `sdlc init` and `sdlc layout scaffold` still write them. The adopt workflow proposes policy changes to the person instead of editing.

## 0.11.0 — 2026-10-07

### Added
- **The agent team.** Role agents — analyst, architect, developer, tester and reviewer — defined in `docs/agents/<role>.md` and generated as subagents for Claude Code and OpenCode, wired to their stages. sdlc adds to every role where it writes (the artifacts of its stages) and the facts of the project (checks, protected and test paths, people and separation rules, language, documents, context packs and MCP servers of its stages), so roles follow the project. The built-in roles (in several languages) are written for sdlc's artifacts and boundaries.
- **Where roles come from:** `sdlc team sync` takes them from the team's MCP registry (`team.registry`: list_roles, get_role, list_skills, get_skill, checked by checksum), then from packs (`packs`: a git repository at a pinned ref or an npm package; no code of a pack runs), then from the built-in set; everything arrives as drafts. The team workflow (`/sdlc:team`) drafts a Project rules section into each role from the code, or from the idea of an empty project.
- **A person accepts.** `sdlc team accept <role>` (a person's command) makes a draft the role, says whether it differs from its source, and records it in `openspec/.sdlc/team.json`; a role edited afterwards is not generated until accepted again. Skills install with a matching checksum only, and skills with scripts only after `sdlc team accept --skill <id>`; `sdlc team check` reports every skill. Accepted tester and reviewer roles replace `sdlc-verifier` and `sdlc-reviewer`.
- **Guide topic** `sdlc guide team`, and a documentation chapter with user cases: [The agent team](docs/en/12-agent-team.md).

### Fixed
- **Agents cannot edit the files sdlc generates for them** (the `sdlc-*` subagents, workflow skills and commands) or accepted roles and team skills: an agent could rewrite the tester or the verify workflow to pass anything.

## 0.10.0 — 2026-10-07

### Added
- **Events to other systems.** `events` in `openspec/sdlc.yaml` names MCP servers that receive process events (gates waiting for a person, approvals, verification results, archives) after each command, with a stable id, the project name and the people a waiting gate waits for (from `roles.yaml`, never emails). Delivery never fails or noticeably slows a command; undelivered events wait in `.git/sdlc/outbox/` for the next command or `sdlc events flush`. `gates.<gate>.overdue_hours` raises `gate.<gate>.overdue` once when a gate waits too long.
- **One MCP server for several projects.** `sdlc mcp serve --project <path>` (repeatable) serves projects from outside their folders; with several, tools take the project's name (`project.name`, else the folder name).
- **MCP resources.** The sdlc server offers the team's knowledge read-only: context packs (with owner, date and a stale mark), living specs, change artifacts and documents for agents. State, configuration and anything outside the project are never offered.
- **MCP checks in the release gate.** `release.mcp` checks (for example an approved change ticket) are called when a person approves the release; a failing one refuses the approval, and the results are kept with it. `sdlc release check` runs them beforehand.

## 0.9.1 — 2026-10-07

### Added
- **Ask the agent how sdlc works.** A guide workflow (`/sdlc:guide`, `/sdlc-guide`, or a plain question) answers how to work with sdlc for your project: stages, gates and approvals, roles, tracks, bug fixes, the backlog, rework and takeover, verification, review, MCP, configuration and hook denials. The material ships with sdlc in English and other languages (`sdlc guide [topic[#section]]`), so it always matches the installed version; the session start mentions it; every hook denial names the section that explains it (`sdlc guide denials#<rule>`); the sdlc MCP server offers it as the `guide` tool.
- **`sdlc next --me`**: every gate across the active changes that you may take now, with the command.
- **`sdlc approve <gate> --change <id> --preview`**: what you are about to approve — the artifacts, what changed since the last approval, the approvals so far and needed, open findings and verification for review and release, and whether you may approve. It writes nothing.

## 0.9.0 — 2026-10-06

### Added
- **sdlc as an MCP server.** `sdlc mcp serve` (stdio) lets other AI systems read the process: `status`, `next`, `instructions`, `trace`, `audit`, `help`, each answering exactly what the CLI's `--json` prints. It offers no decisions. `sdlc init --mcp` (or the wizard's question) registers it in `.mcp.json` and `opencode.json`, keeping other servers.
- **The team's MCP servers, described once.** `mcp.servers` in `openspec/sdlc.yaml` is laid out into `.mcp.json` (Claude Code) and `opencode.json` (OpenCode). Secrets are only `${VAR}` references; a literal secret is refused (`mcp_secret_literal`). `sdlc mcp check` connects to each server, lists its tools and warns about servers that can write files.
- **MCP checks as gate evidence.** `verify.mcp` checks are called by the CLI itself during `sdlc verify` (`${HEAD}`, `${CHANGE}` in the arguments, `expect` as a subset); a mismatch or an unreachable server fails the verification with the reason.
- **The inbox.** MCP check results from runs outside an agent session (a person's terminal, CI) wait in `openspec/.sdlc/inbox/`; the next agent session sees them, and the agent marks them read with `sdlc inbox done <id>`.
- **Skills, subagents and MCP servers per stage.** `stages.<stage>.skills` and `.agents` in `openspec/sdlc.yaml`, with the registry's `stages` for servers: each generated workflow lists only its stage's resources, and the Claude Code skill pre-allows that stage's MCP tools.
- **MCP servers by stage.** The Claude Code hook also sees MCP tools; a call to a registry server outside its `stages` is denied in `block` and reminded in `warn` (rule `mcp-stage`).
- **No secrets in agent edits.** An agent's edit or shell write that adds an AWS key, a GitHub, GitLab or Slack token, a Google API key, a private key, a password in a URL or a long assigned password is denied, also in `warn` (rule `secret-in-edit`). The reason names the kind and the file, never the value; `enforcement.secret_allow` exempts test data.
- **`sdlc review suggest`** proposes a reviewer: the people who may approve the review gate, owners of the changed paths by CODEOWNERS first, then fewer open reviews; the code's authors never.
- **Context packs.** Files in `docs/context/` with a header (owner, source, updated, fresh_days, stages) reach the agent through `sdlc instructions` at their stage; stale ones are marked.
- **Documentation:** a new chapter with user cases, [Integrations: MCP, context, secrets and reviewers](docs/en/10-integrations.md).

### Changed
- New dependency: `@modelcontextprotocol/sdk` (the official MCP SDK).

## 0.8.2 — 2026-10-06

### Fixed
- **An agent can no longer switch the guard off.** Its edits and shell writes of the files that configure the guard are denied, also in `warn` mode (rule `guard-config`): `openspec/sdlc.yaml`, `.claude/settings.json` and `.claude/settings.*.json`, `.opencode/plugins/sdlc.js`, `.mcp.json`, `opencode.json(c)` and the manifest `openspec/.sdlc/manifest.json`. In an agent session `sdlc init` and `sdlc update` refuse a lower enforcement mode, a dropped tool, `--no-hooks` and another `--cli` (`agent_cannot_weaken_guard`); without such flags they still restore the generated files. `sdlc uninstall` is a person's command.
- **User-level agent settings are protected too.** `disableAllHooks` in the user's Claude Code settings or the global OpenCode config switches the hooks off for every project: an agent's edits and shell writes of `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`), `~/.config/opencode/opencode.json(c)` and `$OPENCODE_CONFIG` are denied, and `sdlc doctor` warns when user or project settings already carry `disableAllHooks: true`.
- **Claude Code: writes through the PowerShell tool reach the rules.** The PreToolUse matcher covers `PowerShell`; run `sdlc update` to refresh `.claude/settings.json`.

## 0.8.1 — 2026-10-06

### Fixed
- **The order of decisions no longer depends on the clocks of the machines.** `.sdlc.yaml` travels through git between machines; an approval recorded where the clock ran ahead kept counting after a later rework, and a rework or rejection recorded with a skewed clock hid a real re-approval. Every decision now carries a sequence number in the record and is ordered by it; records written before keep the time rule.
- **An edit of a hard link to a state file is denied** (the file is compared with the state files by inode when it has more than one link).

## 0.8.0 — 2026-10-05

### Added
- **The `Next:` hint names people.** With `openspec/roles.yaml`, a decision that needs a person names the people who may take it now (the same as `sdlc roles who`, minus those who already approved); JSON `next.people`. The workflows name them too.
- **Several approvers for one gate:** `gates.<g>.min_approvals: N` waits for approvals from N different people. A second approver of the same role no longer displaces the first.
- **`sdlc rework <gate>`** sends a change back to a gate's stage with a reason category and a note; approvals made before it stop counting. Approving a gate records a checkpoint, and `rework --reset` restores the planned files and the change folder from it. Human-only.
- **`sdlc takeover` / `sdlc release-control`**: a person takes a change from the agent (the hook denies agent edits of its files meanwhile) and hands it back with a note the agent sees. Human-only.
- **The audit shows waits, reworks and attempts.** The log records when a gate starts waiting for a person (`gate.<g>.awaiting`, once per digest); `sdlc audit` reports the wait per gate, the reworks with reasons, approvals per gate and verify attempts to the first pass, and the project audit adds median waits and the most frequent rework reasons.
- **A page per change in the dashboard:** the timeline, waits on people, reworks with reasons, trace gaps and who acts now by name, linked from the list of changes.
- **`sdlc trace <change>`** links intent, requirements, scenarios, tasks, commits, verification evidence and review findings, and lists the gaps. Commits link to tasks through the trailers `SDLC-Change` and `SDLC-Task`, which `/sdlc:build` now asks for.

### Fixed
- **Claude Code: a failed check no longer lets the call through.** The PreToolUse command ended with `|| true`; it now runs the check once more and then blocks the call with the reason (a machine without the CLI still works), as the OpenCode plugin does since 0.7.1.
- **Agents cannot pass for a person by clearing their markers:** unsetting, blanking or un-exporting `CLAUDECODE`, `OPENCODE`, `AGENT` or `SDLC_AGENT` is denied.
- **State files are protected however the path is spelled:** a write after `cd` by bare name, through a glob, or through a symbolic link is denied, as are Windows and PowerShell writes (`del`, `copy`, `[IO.File]::WriteAllText`), `sed -E -i`, `perl -pi`, `find -delete`, `git -C … checkout`, writes to a whole folder that holds state (`rm -rf openspec/changes/<id>`, `git checkout -- openspec/`), creating a hard link to a state file, and uninstalling the sdlc CLI.

### Changed
- A change record that holds a rework or a takeover is written as `version: 2` of `.sdlc.yaml`; older sdlc versions refuse it with an explicit error instead of silently dropping what they do not know. Other records stay `version: 1`.
- Without `roles.yaml`, `sdlc approve --by` is refused on a gate that needs several approvers: the text after `--by` is not an identity check and must not add approvers.

## 0.7.3 — 2026-10-05

### Fixed
- **CLI writes keep what people wrote in `openspec/backlog.md`.** Every backlog command rewrote the whole file from what it understood and dropped notes under items and epics, unknown fields, fenced blocks, extra sections and an unknown status such as `[blocked]`. Since agents may change the backlog only through the CLI, a routine agent edit could erase a person's notes. A command now changes its own item or epic and leaves everything else as it was.
- **Settings writes keep comments and hand-added keys in `openspec/sdlc.yaml`.** `adopt --apply`, `license set`, `init` and `layout adapt` rewrote the file; now only the changed keys are written, and a file with nothing new is not touched.
- After `sdlc init --layout worktree` the output leads with the new worktree; the start hints that follow belong to the worktree, not to the main copy, which has no sdlc.

### Documentation
- The guide (5.2) and the README describe the path for an existing project step by step: `sdlc init` → `/sdlc:adopt` → `/sdlc:explore` per idea → `/sdlc:backlog` → `backlog start` → the gates → `archive` → the next item; where each step needs a person.

## 0.7.2 — 2026-10-05

### Added
- `sdlc backlog epic edit <E-id>` changes an epic's title or goal (`--title`, `--goal`, `--clear-goal`), for example to retarget an epic to another version; items and their order never change. Any actor may run it.

## 0.7.1 — 2026-10-05

### Fixed
- **OpenCode: a failed check no longer lets the call through.** On Windows OpenCode sometimes kills the plugin's `sdlc hook` run after a few milliseconds; the plugin took every failure for "sdlc is not installed" and allowed the call, so an agent's edit of a protected file could pass unchecked (gate approvals were still refused by the CLI). The plugin now runs a failed check once more and then blocks the call with the reason; only a missing CLI is let through, with a warning.

### Changed
- A refused human decision gives the exact command to run in your own terminal and explains that a `!` command in the OpenCode or Claude Code chat runs in the agent's shell, so it counts as the agent's.

### Added
- **`sdlc init` makes the project AI-ready.** In an empty folder the wizard creates the agent documents at once and offers `git init`. In an existing project it shows how the project differs from the AI-ready layout and offers to build the AI-ready project in a new git worktree in a folder you name — the setup, the moved documents and the missing ones in one commit on `sdlc/ai-ready`, your working copy untouched — or to adapt in place. Flags: `--layout scaffold|adapt|worktree|none`, `--worktree <path>`, `--git-init`; only a person may create the worktree.

## 0.7.0 — 2026-10-05

### Added
- **`/sdlc:backlog` (`/sdlc-backlog`): the backlog from the agent.** Without input it shows the list, the next ready item and what blocks the others; with an epic or an idea it proposes items with an outcome and acceptance criteria and adds only the ones you confirm; with `B<n>` it brings the item to ready and offers to start it. Reordering and dropping stay yours: the workflow gives you the command.
- **`sdlc backlog edit <B-id>`** changes an open or in-progress item's title, outcome, acceptance criteria, dependencies, kind or risk, never its place or status.
- **`sdlc adopt`** analyses an existing project (stack, CI, CODEOWNERS, git authors) and drafts the verify commands, protected paths and `openspec/roles.yaml`; `sdlc adopt --apply` writes them, and only a person may run it.
- **`/sdlc:adopt` (`/sdlc-adopt`)** prepares an existing project for agents: layout check, adapt and scaffold, documents filled from the code with file references, then the settings draft. `sdlc init` suggests it.

### Fixed
- The hook catches state-file writes it used to miss: `git checkout`/`restore` of an older copy, PowerShell cmdlets (`Set-Content`, `Copy-Item`…), backslash and `./` spellings, `ln`, patch renames, and paths written in another letter case on Windows and macOS (protected and test paths too). Human-only commands are recognized after global options (`sdlc --locale en approve …`), through `sdlc.cmd` and across line continuations.
- `sdlc backlog add` refuses a dependency on a dropped item.

### Changed
- Agents can no longer edit `openspec/backlog.md` directly; they use the `sdlc backlog` commands, so the order and removal of items stay a person's decision. People still edit the file by hand.

## 0.6.4 — 2026-10-04

### Added
- **The rest of the CLI follows the locale.** Commander's own messages (missing argument, unknown command or option, "did you mean"), every command's `--help` (titles, the description of every option, `-h` and `-V`) and the key hints of the init wizard's prompts are translated. English output is unchanged; the JSON help catalog stays English.
- CONTRIBUTING.md explains how to add a language: copy `assets/locales/en.json`, translate the values, add the code to `LOCALES` and run the tests, which check completeness and placeholders.

### Fixed
- A translated catalog no longer leaves English words in its messages (owner, workflow, branch, drift and others); a test keeps it that way.

## 0.6.3 — 2026-10-04

### Added
- **Every command speaks the locale.** Besides help, status, hints, the wizard, hook reasons and reports, the text output of every command, all error messages with their fixes and all warnings now follow `--locale`, `SDLC_LOCALE`, `locale:` in `sdlc.yaml` or the system locale (in every shipped language). JSON output and error codes stay English and identical in every locale.
- The demo scenario runs in the deck's language, so a deck in another language shows the CLI output in that language.

### Fixed
- `/sdlc:explore`, `/sdlc:intent` and `/sdlc:triage` started without a subject now ask for it instead of inventing one.
- Indexing with codegraph from the init wizard no longer writes `.claude/` into an OpenCode-only project: a bare `codegraph init` asked its own questions and defaulted to Claude Code. The wizard now runs `codegraph install --target <the chosen tools> --location local --yes --init` (index only, `codegraph init --yes`, when no tool is chosen).
- An exploration that pauses for answers or research leaves the note saying where it stopped: open questions go under the new **Open questions** section, unfinished sections are marked `_pending: …_`, and the next run continues from there; without answers the agent continues on recorded assumptions.
- Every workflow talks to the person, and writes notes and artifacts, in their language (or the project's `locale:`), keeping command names, ids and template headings as they are.
- `sdlc doctor` no longer prints Node's DEP0190 deprecation warning on Windows.

## 0.6.2 — 2026-10-04

### Changed
- **The package is now called `sdlc`**, like its command and its repository (`marin-ai-tech/sdlc`). The old name `scdl` pointed every link and install command at a repository that does not exist. Renamed: the npm package, the Claude Code plugin marketplace (`/plugin marketplace add marin-ai-tech/sdlc`, then `/plugin install sdlc@sdlc`; if you added the old marketplace, add the new one and reinstall the plugin), the license names (`sdlc Additional Permissions`, `sdlc Commercial License`, `LICENSES/sdlc-Additional-Permissions.md`) and all links.
- Projects written by `scdl` keep working: records with the old `scdl:` key and the old provenance line are read as before, so approvals do not go stale; new records use `sdlc:`. The `scdl` command still works for one more version and prints a deprecation warning; the hook still denies `scdl approve` and the other human-only commands to agents.

### Fixed
- **Installing works again.** `npm install -g github:marin-ai-tech/sdlc` failed with "tsc is not recognized": npm 11 leaks `-g` into the dependency install it runs to build a git package, which installs the clone globally on top of the real install. Install the latest release instead: `npm install -g https://github.com/marin-ai-tech/sdlc/releases/latest/download/sdlc.tgz`, or from git with the `release` branch, which carries the built code: `npm install -g github:marin-ai-tech/sdlc#release`. A version tag now runs `.github/workflows/release.yml`: tests, the `npm pack` archive attached to the GitHub release (as `sdlc-<version>.tgz` and `sdlc.tgz`), and the `release` branch updated.
- Hints no longer say `npm install -g sdlc` or `npx sdlc`: an unrelated package named `sdlc` is on the npm registry. Project-local installs use `cli: npx --no-install sdlc`.

### Added
- **English and other languages.** Help, `Next:` hints, `sdlc status`, the init wizard, hook reasons, the session context, the Markdown report and the dashboard follow the locale: `--locale <code>`, then `SDLC_LOCALE`, then `locale:` in `openspec/sdlc.yaml`, then the system locale; English when there is no translation. JSON output, the log and change records stay English.
- **Interactive `sdlc init`, like `openspec init`.** Run in a terminal with no flags, it welcomes you, asks for the tools (detected ones preselected), enforcement mode, Claude Code status line, OpenSpec `/opsx` workflows, artifact language and an optional starter `openspec/roles.yaml`, and writes nothing until you confirm the summary. Re-running it offers the current settings. Flags, `--json`, non-terminals and agent sessions never prompt.
- **Interactive `sdlc init` offers the OpenSpec CLI and codegraph.** When either is missing, it asks to install it (OpenSpec pinned to the version sdlc ships, codegraph from npm) and offers to index the project with `codegraph init`; installs run only after a yes, once the settings are written, and a failed install warns with the command to run by hand. Agents, scripts and flag runs never install anything. `sdlc doctor` reports both tools and whether the project is indexed.

## 0.6.1 — 2026-10-01

### Fixed
- `sdlc help` examples are runnable: 13 of them used the word `example` as a gate, id or path (`sdlc roles who example --change example`), three added `--json` to commands that do not have it (`statusline`, `dashboard`, `hook`), and some lacked options the CLI checks at run time (`import bmad`, `defer add`/`close`, `archive`).

### Changed
- The calculator demo shows working with OpenSpec: the change is a plain OpenSpec change (`openspec list`, `status`, `show`), strict validation refuses a delta requirement without a scenario, the `sdlc` schema validates as an OpenSpec schema, and the archived requirement lives in the spec. The deck has three more slides (20).
- The demo team's surnames follow the deck's language (`SDLC_DEMO_PEOPLE`); `npm run demo:deck` runs the scenario once per language, and each deck has its own transcript (`docs/demo/calculator-transcript.en.json`).
- Documentation brought up to date: architecture (roles and signing in the gate model and data model, the full CLI list, which commands have `--json`), README features (AI-ready layout, reports and dashboard, people and roles), the playbook mapping, a CODEOWNERS line for `openspec/roles.yaml`.

## 0.6.0 — 2026-09-30

### Added
- **People and roles in git: `openspec/roles.yaml`** (optional). The file holds:
  - people with their emails and optional SSH signing keys;
  - the roles each person holds;
  - separation rules: the authors of a change's code cannot approve its review or release; listed gate pairs need different people; a per-person gate limit.

  With the file, `sdlc approve` identifies the person by the git email, requires a role the gate accepts, and applies the separation rules. `--by` can no longer record someone else. The approval record gains `person: <id>`. Without the file, behavior is unchanged.
- `sdlc roles who <gate> --change <id>` (who may approve and why others may not), `sdlc roles check`, `sdlc roles migrate` (moves `roles:` from `sdlc.yaml`; human-only). Agents cannot edit `roles.yaml`: the hook and the plugin deny it.
- **Signed approvals: `sdlc approvals verify [--mode off|warn|required]`**:
  - every approval must arrive in a commit signed (SSH) by the key of the person who approved;
  - every change to `roles.yaml` must be signed by a maintainer of the version before it.

  `warn` reports problems; `required` fails, for CI.
- **The calculator demo**: `test/e2e-calculator.test.ts` runs every CLI command on a small project with three people and agents and records a transcript. `npm run demo:deck` turns the transcript into a PowerPoint deck in English and other languages (`scripts/demo/`).
- **Example background process** `scripts/examples/dashboard-watch.mjs`: rebuilds the dashboard page when `openspec/` changes and can serve it on localhost with an auto-refresh. Examples run it as a Windows task, a systemd or launchd service, or a CI step.

## 0.5.0 — 2026-09-30

### Added
- **`sdlc help [topic] [--json]`** and the **`/sdlc:help`** workflow: every workflow with its invocation in Claude Code and OpenCode, every CLI command with usage, example and who runs it (an agent or a person).
- **`Next:` hints**: commands that change state (`new`, `approve`, `reject`, `waive`, `verify`, `archive`, `track set`, `defer add`, `backlog start`, `import`) end with who acts next and how — the exact command when a person must act — and add `next` to their JSON. The session-start context names the next ready backlog item when no change is active.
- **Questions with choices and todo lists in the tools' own UI**: workflows ask through Claude Code's `AskUserQuestion` or OpenCode's `question` tool with 2–4 choices; `/sdlc:build` mirrors `tasks.md` into the todo list (TodoWrite / `todowrite`); `/sdlc:status`, `/sdlc:next` and `/sdlc:help` inline live CLI output. Tool names are rendered per tool, never mixed.
- **Progress drawing**: a stage stepper and a task bar in `sdlc status --change`, a bar per epic in `sdlc backlog list`, Mermaid diagrams (lifecycle per change, epic progress) in the Markdown report with sanitized labels.
- **Claude Code status line**: `sdlc statusline` (one line: change · stage · who acts), opt-in with `sdlc init --statusline`; a user-defined status line is never replaced.

### Changed
- The workflow contract states that an answer in chat is never an approval: human decisions are commands the person runs in their own terminal.
- One list of human-only commands drives both `sdlc help` and the hook; the hook now also denies `sdlc license set` from agents.

## 0.4.0 — 2026-09-30

### Added
- **Backlog in the repository**: `openspec/backlog.md` lists planned changes (one item = one future OpenSpec change) grouped by epics; the order in the file is the priority; ids are never reused. An item is ready when it has an outcome, at least one acceptance criterion and every dependency is done — readiness is computed, never stored.
- `sdlc backlog add | epic add | list | next | start | move | drop | done`. `start` turns a ready item into a change (kind, risk and source from the item, track rules unchanged) with a draft `intent.md`; the intent gate still needs the product owner. `move` and `drop` are human decisions: refused in agent sessions and denied by the hook.
- Archiving a change closes its backlog item (and a deferred-work item the item came from), which unblocks the items that depend on it.
- `sdlc next` with no active change proposes the first ready backlog item.
- `sdlc import bmad <path> --to-backlog [--dry-run]`: BMAD-METHOD epics and tickets (`tickets.toml`, epic and story files) or a PRD/SPEC become backlog epics and items with their acceptance criteria and dependencies.
- The report and the dashboard show the backlog: counts, progress per epic, what is next and what is blocked.

### Changed
- `/sdlc:explore` hands a proceeding idea to the backlog; `/sdlc:next` starts the proposed backlog item.

## 0.3.0 — 2026-09-30

### Added
- **`/sdlc:explore`** and `sdlc explore <slug> | list`: an optional step before intent that researches an idea and pressure-tests it through four lenses (user, technical, cost, risk) and ends with proceed / reshape / stop. Notes live in `openspec/explorations/`; a change can name one as its source (`--source-type exploration`).
- **Review lenses with recorded coverage**: besides the passes from `REVIEW.md`, reviews run the lenses adversarial, edge-cases and verification-gaps (`review.passes`, `review.lenses` in `openspec/sdlc.yaml`). `review.md` records a `## Coverage` line per pass and lens — a count of findings or `none found — checked: …`. `sdlc review check` and the review gate block on missing or unevidenced coverage when `review.require_lens_coverage` is true (the default for new projects).
- **Track suggestion with human confirmation**: `sdlc new` suggests a track from kind and risk. `full` is applied directly; `lite` is only suggested (also when an agent passes `--track lite`) until a person runs `sdlc track set lite --change <id>`. `track set` is refused in agent sessions and denied by the hook, and not allowed after the plan is approved.
- **Deferred-work registry** `openspec/deferred-work.md` with `sdlc defer add | list | close`. A review finding with status `deferred (D<n>)` must point at a registry item (`sdlc review check` blocks otherwise). Open items appear in `sdlc report` and the dashboard.
- **`sdlc import bmad <path> --change <id> [--dry-run]`**: BMAD-METHOD PRD, SPEC and architecture spine become a draft OpenSpec change (intent, proposal, delta specs with traced CAP/FR ids, design) that passes `sdlc validate`; sources are kept in `sources/bmad/`, BMAD "Deferred" items go to the registry, nothing is approved.

### Changed
- An agent can no longer create a `lite` change by itself: its `--track lite` becomes a suggestion for a person to confirm.
- New projects require review coverage of every pass and lens. Existing projects keep working and get warnings until they set `review.require_lens_coverage: true`.

## 0.2.0 — 2026-09-30

### Added
- **AI-ready project layout** (`docs/en/07-ai-ready-project.md`): ten document roles with canonical paths and common aliases — `AGENTS.md` as the main agent guide, a thin `CLAUDE.md` that imports it, `README.md`, `REVIEW.md`, `docs/architecture.md`, `conventions.md`, `glossary.md`, `runbook.md`, `security.md` and `docs/decisions/`. Templates for every role in `assets/project/ai-ready/`.
- `sdlc layout check`: readiness per role (canonical, mapped, alias, missing), `ready` and a 0–100 score.
- `sdlc layout scaffold`: creates the missing documents from templates; never overwrites.
- `sdlc layout adapt`: adaptation mode — records documents found at aliases in the new `layout:` section of `openspec/sdlc.yaml` and creates only what is missing; moves nothing.
- `sdlc layout convert`: conversion mode — a dry-run plan by default; `--apply` converts in a new git worktree on a new branch and commits there, leaving the main working copy untouched; `--in-place` converts the current working copy. Moves use `git mv`; relative Markdown links are rewritten; pinned paths and `openspec/` are never moved. Agent sessions may plan but not apply in worktree mode.
- `sdlc report --format md|json|html [--since] [--change] [--out]`: progress report with stages, blocked changes, changes awaiting a person, lead-time medians, verification first-pass rate, project-log events and layout readiness.
- `sdlc dashboard`: the same model as one self-contained HTML page (no network, light and dark themes, responsive).

### Changed
- Lead-time metrics are shared by `sdlc audit` and the report.
- `dist/` is built on install by the `prepare` script and is no longer expected in git.

### Fixed
- Every file copied from the package (plugin legal files, the OpenSpec schema and templates) is emitted with LF; `.gitattributes` enforces LF checkouts.

## 0.1.0

Initial release: lifecycle stages and gates on top of OpenSpec, content-bound approvals, separation of duties, verification evidence, multi-pass review, deterministic guardrails for Claude Code and OpenCode, audit and metrics.
