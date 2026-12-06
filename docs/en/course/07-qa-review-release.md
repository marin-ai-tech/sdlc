# Module 7. Quality, review and release

The code of `add-due-dates` is written. Now three people take over the decisions. **Grace** (QA engineer) makes sure
the evidence is real and says what it does not cover. **Paul** (code owner) reviews the change and approves the
review gate. **Emily** (release manager) authorizes the production release. The agent does the preparation for each of
them; none of them asks the agent "is it done?", they read the records.

## On this page

### In this module

- [Lesson 7.1 — Verification evidence: `sdlc verify` and `verification.md`](#lesson-7-1)
- [Lesson 7.2 — CI results as evidence: `verify.mcp` and the inbox](#lesson-7-2)
- [Lesson 7.3 — Independent verification and the trace](#lesson-7-3)
- [Lesson 7.4 — The agent's review: context, passes and lenses, `review.md`](#lesson-7-4)
- [Lesson 7.5 — Findings: fix, accept or defer; the debate lens](#lesson-7-5)
- [Lesson 7.6 — The code owner approves the review](#lesson-7-6)
- [Lesson 7.7 — Release: `release.md`, release checks and the production rule](#lesson-7-7)
- [Lesson 7.8 — Archive and the changelog](#lesson-7-8)
- [Terms](#terms)
- [See also](#see-also)

In this `tasklet` example, `gates.release.required: true` makes release approval required (Lesson 2.5). The `github`
MCP server answers CI questions (Lesson 2.4); your server's tool names may differ.

This diagram shows who makes each decision after the build:

```mermaid
flowchart LR
  B[Build complete] -->|checks evidence| G[Grace]
  G -->|hands evidence to| P[Paul]
  P -->|approves review| E[Emily]
  E -->|authorizes release| A[Archive]
```

> [!IMPORTANT]
> Each person reads the record and acts in their own terminal. An agent cannot approve a gate for them.

---

<a id="lesson-7-1"></a>
## Lesson 7.1 — Verification evidence: `sdlc verify` and `verification.md`            (video: ~6 min)

**Role:** Grace (QA engineer), with the agent   **Project:** tasklet   **You need:** a change whose tasks are done
(`add-due-dates`), `verify.commands` in `openspec/sdlc.yaml`

**Goal.** Grace knows what the verify gate checks, where the evidence is, and why "the agent says the tests pass" is
never evidence.

### Steps

1. Grace looks at the checks the project runs:

   ```bash
   sdlc verify --list
   ```

   ```text
   test       npm test
   ```

   `sdlc init` detected `npm test` from `package.json` of the course copy. The `tasklet` of Module 1 also has
   `build` and `lint`. A person adds checks under `verify.commands`.

2. The agent runs the verify workflow (`/sdlc:verify`, or `/sdlc:next` after the last task). The verify gate
   needs no task in tasks.md. Its first step is the
   CLI:

   ```bash
   sdlc verify --change add-due-dates
   ```

   The first run in the `tasklet` copy failed, because the test script did not find the tests:

   ```text
   running test: npm test
   ✗ test (0.9s)
       ...
       Error: Cannot find module '.../tasklet/test'
       ...
   Verification failed - fix the code (not the tests) and run `sdlc verify` again.
   Next: agent — Implement the approved plan: 1 of 4 task(s) remain. (/sdlc:build)
   ```

   After the fix:

   ```text
   running test: npm test
   ✓ test (1.2s)
   Verification passed - evidence recorded in openspec\changes\add-due-dates\verification.md
   ```

3. Grace opens `openspec/changes/add-due-dates/verification.md`. The block between the `sdlc:evidence` markers is
   written by the CLI on every run. Nobody edits it by hand:

   ```markdown
   ## Automated evidence

   Recorded by `sdlc verify --change add-due-dates`. Regenerated on every run; do not edit by hand.

   - **Result**: PASSED (1/1 required checks)
   - **Run at**: 2026-10-09T20:29:00.389Z
   - **Commit**: 891963f701d6
   - **Harness**: sdlc 0.30.0, license: community (...)

   | Check | Command | Result | Duration |
   |---|---|---|---|
   | test | `npm test` | ✅ exit 0 | 1.2s |
   ```

   Below it, a collapsed block holds the last lines of each command's output.

4. Grace fills the section that says what was **not** exercised. This is the tester's honesty section:

   ```markdown
   ## Not run / limits

   Time zones: only UTC dates were tried.
   ```

5. Grace saves the output of a manual API call in the change's `verification/` folder,
   `openspec/changes/add-due-dates/verification/get-tasks.json`. The next `sdlc verify` lists it as a link:

   ```markdown
   **Attachments**:
   - `[verification/get-tasks.json](verification/get-tasks.json)`
   ```

### Check yourself

- `sdlc status --change add-due-dates` shows `verify ✓ passed`.
- `verification.md` has the evidence block, a filled "Not run / limits" section and the attachment link.
- Edit `src/tasks.js` and run `sdlc status` again: the verify gate shows `↻ stale`. Committing does not make it stale;
  changing the content does.

### Pitfalls

- "Fix the code, not the test." In a bug fix the tests are locked (Module 6, Lesson 6.7).
- `sdlc verify --only test` runs only the named checks. An `--only` run that leaves out a check never passes on its own.
  Its results join the passed results of earlier runs on the same code, and then the gate can pass.
  A changed file or command makes the older results stale.
- `sdlc verify --failed` reruns only the checks that did not pass. It is refused with `--only`, with no earlier run,
  after the code or a check changed, and when nothing failed.
- A test file that fails now and then can be listed in `verify.unstable`, the unstable group.
  Only a person changes the list, by a config proposal, and adding a file is a weakening warning.
  `sdlc verify` gives the list to every command in `SDLC_UNSTABLE_TESTS`, one file per line.
  The project's runner can run those files in one required check of their own, and `--failed` reruns that check alone.
  sdlc never skips, retries or loosens a check. `sdlc health` reports a file listed longer than `health.unstable_days`.
- With no checks configured, `sdlc verify` refuses. A person adds `verify.commands` to `openspec/sdlc.yaml`; the agent
  may only propose them (`[sdlc:guard-config]` denies its edit).
- If `plan.md` lists files under "Files that change" that nobody touched, `sdlc verify` warns
  (`planDrift.untouched`). It is a warning, not a failure.

### On screen (for the video)

- Run `sdlc verify` red, then green. Highlight "fix the code (not the tests)".
- Open `verification.md`: the markers, the result, the commit, the table.
- Edit one line of code and show the gate turn stale.

---

<a id="lesson-7-2"></a>
## Lesson 7.2 — CI results as evidence: `verify.mcp` and the inbox            (video: ~5 min)

**Role:** Grace (QA engineer), with the agent   **Project:** tasklet   **You need:** the `ci-green` check that Steven
added in Lesson 2.4, `${GITHUB_TOKEN}` in the environment

**Goal.** Grace reads the CI result as evidence: the verify gate passes only when the GitHub Actions run for this exact
commit is green. The CLI asks GitHub itself; the agent never reports the result.

### Steps

1. Grace looks at the check Steven configured in Lesson 2.4 (`verify.mcp` in `openspec/sdlc.yaml`):

   ```yaml
   verify:
     mcp:
       - name: ci-green
         server: github
         tool: list_workflow_runs     # the tool name your server exposes
         args: { owner: northwind-labs, repo: tasklet, workflow_id: ci.yml, head_sha: "${HEAD}", per_page: 1 }
         expect:
           workflow_runs:
             - { status: completed, conclusion: success }
   ```

   `${HEAD}` becomes the head commit. The answer must contain `expect` as a subset.

2. She confirms that the server answers:

   ```bash
   sdlc mcp check
   ```

   ```text
   ✓ github (stdio): available, 2 tool(s)
       list_workflow_runs, list_issues
   ```

   (The course copy used a small local stand-in for the GitHub server, with the same tool name.)

3. The agent runs `sdlc verify --change add-due-dates`. The CLI calls the tool and records the answer:

   ```text
   running test: npm test
   → ci-green: github/list_workflow_runs (MCP)
   ✓ test (1.0s)
   ✓ ci-green (github/list_workflow_runs, 0.5s)
   Verification passed - evidence recorded in openspec\changes\add-due-dates\verification.md
   ```

   The evidence table gets a row `| ci-green | mcp github/list_workflow_runs | ✅ ok | 0.5s |` and a collapsed block
   with the server's answer.

4. Grace runs the same command in her own terminal while the CI run is red:

   ```text
   ✓ test (1.0s)
   ✗ ci-green (github/list_workflow_runs, 0.5s)
       workflow_runs[0].conclusion: expected "success", got "failure"
   Verification failed - fix the code (not the tests) and run `sdlc verify` again.
   ```

   Because Grace ran it outside an agent session, the MCP result also goes to the inbox:

   ```bash
   sdlc inbox list
   ```

   ```text
   20261009T205005125Z-ci-green-cea962  add-due-dates  ci-green (github/list_workflow_runs)  failed
   ```

   At its next session start, the agent sees this line (Module 6, Lesson 6.1) and acts on it.

### Check yourself

- The evidence table in `verification.md` has a `ci-green` row.
- A red CI run fails the verify gate with the key, the expected and the actual value.
- `sdlc inbox list` shows the result of Grace's run.

### Pitfalls

- `sdlc verify --list` shows the `verify.mcp` checks next to `verify.commands`. For each check, it shows:
  - name;
  - server;
  - tool;
  - whether it is required.
- CI writes inbox files on its own machine. They reach the developer only when CI commits them.
- A server that cannot be reached fails a required check. That is on purpose: "could not ask" is not "green".
- The CLI's own `verify.mcp` call is not an agent call, so the stage rule (`[sdlc:mcp-stage]`) does not apply to it.

### On screen (for the video)

- The `verify.mcp` block next to the GitHub Actions page of the same commit.
- `sdlc verify` green, the CI run turned red, the same command red in Grace's terminal.
- `sdlc inbox list`, then the next agent session reading the line.

---

<a id="lesson-7-3"></a>
## Lesson 7.3 — Independent verification and the trace            (video: ~6 min)

**Role:** Grace (QA engineer), with the agent   **Project:** tasklet   **You need:** Lesson 7.1

**Goal.** Every spec scenario has a row of behavioural evidence from a context that did not write the code. Grace can
follow a change from intent to evidence in one command.

### Steps

1. In the verify workflow, after `sdlc verify`, the agent hands the change to the `sdlc-verifier` subagent. It is
   read-only. It reads the spec scenarios and the Proof section of `plan.md`, runs the app and the tests, exercises
   each scenario and the nearest neighbouring flows, and reports. It fixes nothing. (If the team accepted its own
   `tester` role with `sdlc team accept tester`, that role replaces `sdlc-verifier`.)

2. The agent records the report under `## Behavioral verification`, one row per scenario:

   ```markdown
   | Scenario / proof item | What was run | What was seen | Result |
   |---|---|---|---|
   | Task with a due date | addTask('b', '2026-10-20') | stored with due 2026-10-20 | pass |
   | Invalid date | addTask('c', 'tomorrow') | throws: invalid due date | pass |
   | Overdue task listed first | one overdue, one not; listTasks() | overdue first | pass |
   ```

3. Grace checks the coverage. Before the rows were written:

   ```bash
   sdlc verify --check --change add-due-dates
   ```

   ```text
   ! 3 of 3 scenario(s) have no behavioral verification row:
     - Task with a due date
     - Invalid date
     - Overdue task listed first
   ```

   After:

   ```text
   ✓ every spec scenario (3) has a row under "Behavioral verification".
   ```

   In CI, `--strict` makes the check exit non-zero when a scenario is uncovered.

4. Grace traces the change from intent to evidence:

   ```bash
   sdlc trace add-due-dates
   ```

   ```text
   Trace: add-due-dates
   Intent: Tasks have a due date
   Requirement: Due date (specs/tasks/spec.md)
     Scenario: Task with a due date — evidence: pass
     Scenario: Invalid date — evidence: pass
   Requirement: Overdue first (specs/tasks/spec.md)
     Scenario: Overdue task listed first — evidence: pass
   Tasks:
     1.1 [x] Tests for the due-date scenarios (fail first) — commits: 574c5ff
     1.2 [x] Accept and validate `due` in addTask — commits: 6c54191
     1.3 [x] Sort overdue tasks first in listTasks — commits: 891963f
   Review findings:
     F1 fixed — Impossible dates are accepted
     F2 accepted — package.json is not in the plan
     F3 accepted — Task titles have no length limit
   Gaps: none
   ```

   The task-to-commit links come from the `SDLC-Change` and `SDLC-Task` trailers (Module 6, Lesson 6.8).

5. Grace accepts the evidence. A team can record this decision with the optional `qa` gate between
   verify and review. Steven turns it on in `openspec/sdlc.yaml` and gives Grace the `qa` role in `roles.yaml`:

   ```yaml
   # openspec/sdlc.yaml
   gates:
     qa: { required: true, approvers: [qa] }
   # openspec/roles.yaml
   roles:
     qa: [grace]
   ```

   After verification passes, Grace reads `verification.md` and accepts it in her own terminal:

   ```bash
   sdlc approve qa --change add-due-dates
   ```

   The review gate waits for this approval. It covers `verification.md` and the recorded verify run, so a new
   `sdlc verify` makes it stale and `sdlc next` asks Grace again. If the evidence is not good enough, Grace runs
   `sdlc reject qa --change add-due-dates --note "…"`: the change goes back to the agent to fix and verify again. An
   agent can never approve the gate. When `gates.qa.required` is `false` (the default), the gate does not appear.

### Check yourself

- `sdlc verify --check --change add-due-dates` reports every scenario covered.
- `sdlc trace add-due-dates` lists each requirement with its scenarios and evidence, and a short list of gaps.

### Pitfalls

- The behavioural table is written by the agent from the verifier's report. Grace reads it against the attachments
  and her own spot checks; it is not machine evidence like the block above it.
- A legacy task with no code (like "run sdlc verify") may show as a gap "task without a commit". Read the gaps.
  Do not chase a zero.
- `sdlc trace` shows `Status: deferred (D1)` as `deferred (D1)` and keeps the D1 link.
- `verify.require_behaviour: true` makes the verify gate wait for the behavioural table: one row per
  spec scenario, as `sdlc verify --check --strict` checks it. Until then the gate's reason names the uncovered
  scenarios, and `sdlc next` asks the agent to fill the table. The default is `false`.

### On screen (for the video)

- Show the subagent being started in Claude Code and its report table.
- `sdlc verify --check` red, then green.
- `sdlc trace` with the commits column highlighted.

---

<a id="lesson-7-4"></a>
## Lesson 7.4 — The agent's review: context, passes and lenses, `review.md`            (video: ~7 min)

**Role:** Paul (code owner) watches; the agent reviews   **Project:** tasklet   **You need:** the verify gate passed

**Goal.** Paul knows what the agent's review covers before he reads the diff, and where each finding stands.

### Steps

1. Oliver (or Paul) starts the review in Claude Code:

   ```text
   > /sdlc:review add-due-dates
   ```

   The agent first collects the context:

   ```bash
   sdlc review context --change add-due-dates
   ```

   ```text
   Review context for add-due-dates (base main)
     changed files: 3
     plan drift: 1 unplanned, 0 planned but untouched
       + package.json (not listed under Files that change)
     policy: REVIEW.md
     diff: git diff 4f1c2a9e8b7d6c5a4f3e2d1c0b9a8f7e6d5c4b3a...HEAD && git diff HEAD
   ```

   **Plan drift** lists files changed but not listed under "Files that change". It also lists planned files nobody
   touched. Here the test script in `package.json` changed during the build.
   The base is `review.base`, else `origin/HEAD`; `--base <ref>`
   overrides it.

2. The policy is `REVIEW.md` (a person owns it; the agent may not edit it). It names the **passes** and **lenses**:

   | Kind | Name | Looks for |
   |---|---|---|
   | pass | bugs | logic errors, broken edge cases, error handling, regressions |
   | pass | security | injection, authentication and authorization gaps, secrets, PII in logs |
   | pass | compliance | the diff matches the spec, the plan and the design principles |
   | lens | adversarial | how an attacker or hostile input breaks it |
   | lens | edge-cases | boundaries, empty, huge, concurrent and Unicode inputs, failure paths |
   | lens | verification-gaps | behaviour that tests and evidence do not prove |

   The same lists are in `review.passes` and `review.lenses` of `openspec/sdlc.yaml`. Paul adds the team's design
   principles to `REVIEW.md` (for example "money is always a decimal type"). An accepted pack can add
   a lens of its own, named `<pack>-<id>` (lesson 3.7).

3. The agent runs each pass and lens in a fresh context (the `sdlc-reviewer` subagent) and writes `review.md`:

   ```markdown
   ### F1 [important][edge-cases] Impossible dates are accepted
   - **Where**: src/tasks.js:4
   - **Detail**: `2026-02-31` matches the pattern and is stored.
   - **Fix**: parse the date and compare it with the input.
   - **Status**: open

   ## Coverage

   - bugs: none found — checked: sorting and the default for today
   - security: none found — checked: error message echoes only the date
   - compliance: 1 finding
   - adversarial: 1 finding
   - edge-cases: 1 finding
   - verification-gaps: none found — checked: each scenario has a test
   ```

   Findings use these severities:

   - **important** — breaks behaviour, leaks data or breaches a policy;
   - **nit** — style or naming, at most five;
   - **pre-existing** — a problem the change did not introduce.

   Every pass and lens needs a line under `## Coverage`. Record a count or
   `none found — checked: <what was checked>`.

4. The agent checks the findings:

   ```bash
   sdlc review check --change add-due-dates
   ```

   ```text
   2 finding(s), 2 open; blocking open: 1
     ✗ F1 [important][edge-cases] Impossible dates are accepted (src/tasks.js:4)
   ```

   The command exits 1 while a blocking finding is open (`review.block_on: [important]`). The review gate waits.

### Check yourself

- `review.md` has a finding per problem and one Coverage line per pass and lens.
- `sdlc review check` names every open blocking finding, and exits 0 only when there is none.
- `sdlc status --change add-due-dates` shows `review 2 finding(s), important 1 open / 1`.

### Pitfalls

- An empty `checked:` after "none found" is reported by `sdlc review check`. "None found" needs evidence.
- A finding count under Coverage that does not match the findings is reported too.
- The agent that wrote the code never approves it. The review gate is Paul's.

### On screen (for the video)

- `sdlc review context`: highlight the plan drift line.
- Open `REVIEW.md` next to `review.md`; map each pass and lens to a Coverage line.
- `sdlc review check` red with F1.

---

<a id="lesson-7-5"></a>
## Lesson 7.5 — Findings: fix, accept or defer; the debate lens            (video: ~6 min)

**Role:** Oliver with the agent; Ethan (tech lead) for the debate lens   **Project:** tasklet   **You need:** Lesson 7.4

**Goal.** Every finding ends in one of four states with a reason. Ethan knows when to ask for a debate before the spec
gate instead of finding design problems in review.

### Steps

1. For each finding with a real choice, the agent asks Oliver to fix, defer or accept it. The agent gives a
   recommendation and the consequences. The decisions in `add-due-dates` are:

   | Finding | Decision | Status line in `review.md` |
   |---|---|---|
   | F1 important: impossible dates | fix, re-verify | `fixed (b1c2d3e)` |
   | F2 nit: `package.json` not in the plan | accept | `accepted (editing plan.md now would make the plan approval stale; noted in Plan drift)` |
   | F3 nit: no limit on title length | defer | `deferred (D1)` |

2. For F3 the agent records the deferred work:

   ```bash
   sdlc defer add "Limit the length of task titles" --why "Not part of due dates; needs a product decision" \
     --change add-due-dates --finding F3 --revisit "Before the public beta"
   ```

   ```text
   D1 Limit the length of task titles
   ```

   The entry lands in `openspec/deferred-work.md`:

   ```markdown
   ### D1 [open] Limit the length of task titles
   - **Change**: add-due-dates
   - **Finding**: F3
   - **Why**: Not part of due dates; needs a product decision
   - **Revisit when**: Before the public beta
   ```

   `sdlc review check` requires a `deferred (D<n>)` finding to link to an open item.

3. The agent fixes F1, commits, runs `sdlc verify` again (the fix made the evidence stale) and checks:

   ```text
   3 finding(s), 0 open; blocking open: 0
   ```

4. The debate lens. Ethan notices that design problems keep reaching review. For risky designs he asks Steven to turn
   on the debate lens in `openspec/sdlc.yaml`:

   ```yaml
   design:
     debate: true
     debate_sides: [simplicity and speed, robustness and safety]
   ```

   During `/sdlc:spec`, two read-only `sdlc-advocate` subagents argue the key decision, one per side. The agent writes
   `## Debate` into `design.md` with `### Position:` for each side and `### Decision`. Until that section exists, the
   spec approval is refused. Megan saw this on the `add-tags` change:

   ```text
   error: The debate lens is on: design.md needs a `## Debate` section with two `### Position:` subsections and a
   `### Decision`.
   fix: Run the spec workflow to hold the debate (simplicity and speed / robustness and safety) and record it in
   design.md, then approve again.
   ```

### Check yourself

- `sdlc review check --change add-due-dates` exits 0.
- `sdlc defer list --open` shows D1 linked to `add-due-dates` and F3.
- With the debate lens on, `design.md` of a new change has `## Debate` before Megan approves the spec.

### Pitfalls

- Editing `plan.md` after the plan approval makes the plan gate stale. Record plan drift in `review.md` instead, or
  ask Ethan to send the change back (`sdlc rework plan`).
- A fix after `sdlc verify` makes the evidence stale. Run `sdlc verify` again before Paul approves.
- `sdlc next` asks the agent to record the debate first;
  `sdlc next --me` lists the spec gate for Megan once `## Debate` is complete.
- The debate is recorded text. sdlc checks that both positions and the decision are there, not how good they are.

### On screen (for the video)

- The agent's question with three choices for F3, and Oliver choosing "defer".
- `openspec/deferred-work.md` with D1, and `review.md` with `deferred (D1)`.
- The refused spec approval with the debate lens on; then `design.md` with `## Debate`.

---

<a id="lesson-7-6"></a>
## Lesson 7.6 — The code owner approves the review            (video: ~5 min)

**Role:** Paul (code owner)   **Project:** tasklet   **You need:** `sdlc review check` green, verification fresh

**Goal.** Paul sees who should review, what he approves, and approves in his own terminal. He knows why the author
cannot approve.

### Steps

1. The agent proposes a reviewer (read-only):

   ```bash
   sdlc review suggest --change add-due-dates
   ```

   ```text
   Paul (paul) - suggested: owns 0 of 3 changed files, open reviews: 0
   ```

   Owners of the changed files by CODEOWNERS come first, then the person with fewer open reviews. An author of the
   code is never suggested. (`tasklet` has no CODEOWNERS file, so Paul owns 0 files.)

2. Anyone can see who may approve and why others may not:

   ```bash
   sdlc roles who review --change add-due-dates
   ```

   ```text
   review · add-due-dates — may approve: Paul (paul)
     Megan (megan): missing_role — Megan does not hold code-owner; ask Paul.
     Ethan (ethan): missing_role — ...; distinct_approvers — Ethan already approved the paired gate plan/review.
     ...
   ```

3. Paul previews what he would approve. The preview writes nothing:

   ```bash
   sdlc approve review --change add-due-dates --preview
   ```

   ```text
   Approval preview: gate review of change add-due-dates (pending)
   Digest: sha256:3fc4c928a38e249308a9748773ff27399eaa186f6b1fcbea6ccccd2a0eddee89
   Artifacts:
     review  review.md
   Changed since the last approval: nothing
   Approvals: 0 of 1
   Required roles: code-owner
   Still missing: code-owner
   Open blocking findings: 0
   Verification: passed 2026-10-09T20:31:52.306Z, matches the current code
   You may approve it:
   $ sdlc approve review --change add-due-dates --expect-digest sha256:3fc4c928a38e249308a9748773ff27399eaa186f6b1fcbea6ccccd2a0eddee89
   ```

4. Paul reads the diff (`git diff main...HEAD`) and `review.md`, then approves:

   ```bash
   sdlc approve review --change add-due-dates
   ```

   ```text
   ✓ review gate: Paul <paul@northwind.example> approved as code-owner (3fc4c928a38e)
   Suggested commit message (its trailer ties the commit to this approval):
     $ git commit -m "chore(add-due-dates): approve the review gate" -m "SDLC-Approval: add-due-dates:review:3fc4c928a38e"
   ```

   He commits the record with the suggested message. `sdlc approvals verify` finds the commit by its trailer.

5. Oliver tried to approve first. The CLI refused, because he does not hold `code-owner`:

   ```text
   error: Oliver does not hold code-owner; ask Paul.
   ```

   Even with the role, the author of the code may not approve its review (`author_cannot_approve: [review, release]`
   in `roles.yaml`).

### Check yourself

- `sdlc status --change add-due-dates` shows `review ✓ approved  Paul ... as code-owner`.
- `git log --grep "SDLC-Approval: add-due-dates:review"` finds the commit.

### Pitfalls

- The review approval is bound to the code and `review.md`. A change to either after the approval makes it stale.
- With `min_approvals: 2` on the review gate, two different code owners must approve.
- `review suggest` matches a CODEOWNERS entry to a person by email, or a `@handle` to a person id in `roles.yaml`
  (Module 8, Lesson 8.4). A team handle such as `@northwind/billing` matches nobody.

### On screen (for the video)

- `sdlc review suggest`, then `--preview` with "matches the current code" highlighted.
- Paul approves in his terminal and commits with the trailer.
- Oliver's refused attempt, side by side.

---

<a id="lesson-7-7"></a>
## Lesson 7.7 — Release: `release.md`, release checks and the production rule            (video: ~7 min)

**Role:** Emily (release manager), with the agent   **Project:** tasklet   **You need:** the review gate approved,
the release gate required

**Goal.** The agent prepares the release up to the production gate. Emily decides with `release.md` and the release
checks in front of her. Production commands stay closed until she approves.

### Steps

1. Oliver runs `/sdlc:release` (or `/sdlc:next`). The agent writes `release.md` from `sdlc instructions release`.
   It covers:

   - the version and changelog;
   - the rollout per environment;
   - monitoring signals and control bands;
   - the rollback.

   The changelog section comes from the specs:

   ```bash
   sdlc changelog --change add-due-dates
   ```

   ```markdown
   ### Added

   - Due date (tasks, add-due-dates)
   - Overdue first (tasks, add-due-dates)
   ```

   The rollout table names who may run each step:

   ```markdown
   | Environment | Steps | Who may run it | Result |
   |---|---|---|---|
   | development | npm run deploy -- --env dev | agent | ok |
   | staging | npm run deploy -- --env staging | agent / engineer | ok |
   | production | npm run deploy -- --env production | after `sdlc approve release` | |
   ```

2. The production release command rule. `release.commands` in `openspec/sdlc.yaml` holds regular expressions for
   production commands, for example `\bdeploy\b.*\bprod(uction)?\b`. Before the release approval, the agent's
   production command is denied in every mode:

   ```text
   [sdlc:release-gate] This looks like a production release (matched /\bdeploy\b.*\bprod(uction)?\b/). Production
   releases need a named release authorization: a release manager runs `sdlc approve release --change <id>` after
   reviewing release.md (or sets SDLC_RELEASE_APPROVAL for this session). The agent prepares the release; it does
   not authorize it. Why, and what to do: `sdlc guide denials#release-gate`.
   ```

3. Release checks over MCP. In Lesson 2.5 Steven added a `release.mcp` check: the `release.yml` workflow (deploy to
   staging and smoke tests) must be green for this commit.

   ```yaml
   release:
     mcp:
       - name: staging-deploy-green
         server: github
         tool: list_workflow_runs     # the tool name your server exposes
         args: { owner: northwind-labs, repo: tasklet, workflow_id: release.yml, head_sha: "${HEAD}", per_page: 1 }
         expect:
           workflow_runs:
             - { status: completed, conclusion: success }
   ```

   The agent (or Emily) runs the checks beforehand. The command writes nothing:

   ```bash
   sdlc release check --change add-due-dates
   ```

   ```text
   ✓ staging-deploy-green (github/list_workflow_runs, 0.5s)
   Every required release check passed.
   ```

   When the pipeline is red:

   ```text
   ✗ staging-deploy-green (github/list_workflow_runs, 0.5s)
       workflow_runs[0].conclusion: expected "success", got "failure"
   Required release checks failed: 1.
   ```

4. Emily reads `release.md` and approves in her own terminal. A failing release check refuses the approval:

   ```text
   error: The release cannot be approved: required release.mcp checks failed: staging-deploy-green
   (github/list_workflow_runs): workflow_runs[0].conclusion: expected "success", got "failure". Nothing was written.
   fix: Fix the cause and check again: `sdlc release check --change add-due-dates`.
   ```

   With the pipeline green:

   ```bash
   sdlc approve release --change add-due-dates
   ```

   ```text
   ✓ release gate: Emily <emily@northwind.example> approved as release-manager (edeacf91536e)
   ```

   The check results are kept with the approval. The same production command is now allowed.

5. After the release, the agent records the outcome in `release.md` and watches the signals. If a control band is
   breached, it runs the rollback (where the plan allows it) and opens a new change with `/sdlc:triage`.

### Check yourself

- `release.md` has a changelog from `sdlc changelog`, a rollout row per environment and an exact rollback command.
- `sdlc release check --change add-due-dates` passes.
- `sdlc status --change add-due-dates` shows `release ✓ approved` by Emily.

### Pitfalls

- The release gate is optional by default (`gates.release.required: false`). Turn it on, as in `tasklet`, when a
  named person must authorize every production release.
- `release.commands` are patterns on the command text. A production deploy with another spelling is not caught; keep
  the patterns close to your real scripts.
- `SDLC_RELEASE_APPROVAL` is read from the environment of the hook, that is the environment in which Claude Code was
  started. Setting it is a person's decision for that session.
- Waiting gates and approvals can go to the team's Telegram bot through `events`. The bot only informs;
  Emily still approves in her terminal.

### On screen (for the video)

- The agent's production command denied; highlight `[sdlc:release-gate]`.
- `sdlc release check` red, then green after the pipeline passes.
- Emily's refused approval, then her successful one; the same command allowed.

---

<a id="lesson-7-8"></a>
## Lesson 7.8 — Archive and the changelog            (video: ~5 min)

**Role:** the agent; Emily and Laura read the results   **Project:** tasklet   **You need:** every required gate
satisfied

**Goal.** The change closes, its delta specs become the living specs, and the release notes for a period come from
the specs.

### Steps

1. `sdlc next` says the change is ready:

   ```text
   add-due-dates: Done (ready to archive)
   agent: All gates are satisfied: archive the change to merge its delta specs into openspec/specs/.
   $ sdlc archive add-due-dates --yes
   ```

2. Oliver runs `/sdlc:archive`. The agent checks the gates again and archives:

   ```bash
   sdlc archive add-due-dates --yes
   ```

   ```text
   ✓ archived add-due-dates → openspec\changes\archive\2026-10-09-add-due-dates
     specs: +2 added, ~0 modified, -0 removed, 0 renamed
   ```

   The folder moves to `openspec/changes/archive/2026-10-09-add-due-dates/` with its full record: intent, specs,
   plan, evidence, review, release and approvals. `openspec/specs/tasks/spec.md` now holds the two requirements. A
   linked backlog item is marked `done`.

3. The agent closes the loop and proposes, without applying: a regression test for a bug fix, `CLAUDE.md` or
   `AGENTS.md` rules for mistakes seen twice, and follow-up intents for deferred scope (for example D1).

4. For the release notes of a period, Emily runs:

   ```bash
   sdlc changelog --since 2026-10-01
   ```

   ```text
   ### Added

   - Due date (tasks, add-due-dates)
   - Overdue first (tasks, add-due-dates)
   ```

   `--json` gives the same for tools. A change without delta specs adds nothing.

### Check yourself

- `sdlc status` no longer lists `add-due-dates`; `sdlc status --archived` does.
- `openspec/specs/tasks/spec.md` exists.
- `sdlc audit --change add-due-dates` shows the approvals, the verify runs and the hours each gate waited.

### Pitfalls

- `sdlc archive --force` past an unsatisfied gate is a person's command and needs `--note`. `sdlc health` reports
  forced archives.
- A change that alters no behaviour (tooling, docs) is archived with `--skip-specs`.
- For an auditor, Laura exports the evidence: `sdlc audit --export evidence-q4 --since 2026-10-01` (Module 9).

### On screen (for the video)

- `sdlc next` showing "Done (ready to archive)".
- The archive folder tree, then `openspec/specs/tasks/spec.md`.
- `sdlc changelog --since` pasted into a GitHub release draft.

## Terms

- [Evidence](../glossary.md) — recorded results tied to the working tree checked.
- [Gate](../glossary.md) — a decision point before a change advances.
- [Review](../glossary.md) — the gate where findings and their status are checked.

## See also

- [Handbook chapter 7](../handbook/07-qa-review-release.md) — read the same decisions at your own pace.
- [The developer's day](06-developer.md) — see how the build reaches verification.
- [Glossary](../glossary.md) — look up process terms as you read.
