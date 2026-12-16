# 36. Example: an external agent takes a task over A2A

This example follows one task of the billing-api project from the plan to the review. An external agent that speaks
the A2A protocol does the work. sdlc sends the task, follows it and lands the result as one commit. Verification and
a person's review still decide the change, and the agent approves nothing.

## On this page

- [Who does what](#361-who-does-what)
- [Prepare the agent and its workspace](#362-prepare-the-agent-and-its-workspace)
- [Accept the card](#363-accept-the-card)
- [Send the task and follow it](#364-send-the-task-and-follow-it)
- [Answer the agent's question](#365-answer-the-agents-question)
- [The result lands](#366-the-result-lands)
- [Verify and review](#367-verify-and-review)
- [Refusals and what to do](#368-refusals-and-what-to-do)
- [What the agent can and cannot do](#369-what-the-agent-can-and-cannot-do)
- [Checklist](#3610-checklist)
- [See also](#-see-also)

## 36.1. Who does what

| Who | Role in this example |
|---|---|
| Steven | maintainer: registers the agent and its workspace |
| Ethan | tech lead: accepts the card, sends the task, merges the branch |
| Megan | product owner: answers the agent's question |
| Paul | code owner: reads the diff and approves the review |
| `reckon` | an A2A agent (Reckon serve) on Ethan's machine |

The change `refund-limits` has an approved plan. Its task 1.2 asks for a refund limit per account. Ethan wants the
agent to write it while the team works on other tasks.

## 36.2. Prepare the agent and its workspace

The agent runs on its own. Its owner starts it and issues its token. sdlc only calls it. Steven gives the agent a
workspace: another git worktree of the same repository, next to the project checkout.

```bash
git worktree add --detach ../billing-ws
```

The agent writes into this folder, and sdlc sends it the folder's path. So the agent runs on the machine that holds
the project checkout and the workspace, and it must be allowed to write there. Reckon serve listens only on the
local machine and is started with the workspace allowed (`--workspace` with the absolute path of `billing-ws`).

Then Steven registers the agent in `openspec/executors.yaml`. Agents cannot edit this file:

```yaml
executors:
  reckon:
    type: a2a
    card: http://localhost:7710/.well-known/agent-card.json
    token_env: RECKON_A2A_TOKEN    # the name of the variable, never the token
    workspace: ../billing-ws
    max_risk: medium
    skill: rescue
    review_skill: review
    dialect: reckon
    scratch: [.reckon]             # the agent's own folder, never committed
```

The workspace rules are strict on purpose:

- It must be a linked worktree of this repository, made with `git worktree add`.
- It may not be the project checkout, a folder inside it or a folder that holds it.
- Two executors may not share one workspace, and one workspace may not lie inside another. The file is then
  refused with `executors_invalid`.
- The project may not have submodules. A workspace with a submodule is refused with `a2a_workspace_invalid`,
  because git would read the submodule's settings from a folder the agent writes.

## 36.3. Accept the card

The agent card says what the agent is and which skills it has. Ethan opens the card's address to read it, then
checks it and accepts its exact bytes:

```bash
sdlc task executors check reckon --json
sdlc task executors accept reckon --expect-digest sha256:<the digest that check printed>
```

`check` prints the version, the digest and whether the card is accepted; `--json` adds the skills. `accept` writes
`card_sha256` into `executors.yaml` and logs who accepted it. An agent that runs `accept` gets
`agent_cannot_accept_card`. From now on every call fetches the card again and compares it with that digest.

## 36.4. Send the task and follow it

Ethan sets `RECKON_A2A_TOKEN` in the terminal that will run the commands and sends the task:

```bash
sdlc board send --change refund-limits --task 1.2 --executor reckon
```

sdlc checks the card and the workspace, claims the task under a lease and switches the workspace to the branch
`sdlc/refund-limits/1.2`. The agent gets a brief with these parts:

- the task text;
- every requirement and scenario of the change;
- the plan's files and proof;
- the paths it must not touch.

The command prints `Sent refund-limits#1.2 to reckon as A2A task <task id>.` Ethan follows the task:

```bash
sdlc board sync --wait 1800
```

`sync --wait` asks the agent for the state every 10 seconds and extends the lease while the agent works. It prints
nothing while it waits. It stops and prints the state of each task when the agent needs a person, finishes, or the
wait ends.

## 36.5. Answer the agent's question

The agent is not sure whether the limit counts refunds of the current day or of a calendar month. It asks, so the
sync stops and prints `refund-limits#1.2  <task id> INPUT_REQUIRED  waiting`. The question shows once in the inbox:

```bash
sdlc inbox list
```

The question is shown as one plain line, with the agent's options in brackets on the same line. Megan answers it in
her terminal:

```bash
sdlc task answer --change refund-limits --task 1.2 --text "A calendar month, in the account's time zone"
```

The answer goes to the agent as plain text. An agent that runs `task answer` gets `agent_cannot_answer`. The claim
and its lease stay while the agent waits. Ethan then follows the task again:

```bash
sdlc board sync --wait 1800
```

## 36.6. The result lands

When the agent reports the task done, the sync prints `COMPLETED  landed`. Here is what sdlc did:

1. It saved the agent's report and verdict under the change folder as data.
2. It checked the workspace again against `executors.yaml`.
3. It built one commit from the files that git sees as changed, with the `SDLC-Change`, `SDLC-Task` and
   `SDLC-Agent` trailers.
4. It submitted the claim, which ran `sdlc task check-result` on the commit.

The list of changed files comes from git, never from the agent's words. A result with a forbidden path, a symbolic
link or a submodule, or an empty one, is refused: the sync shows `COMPLETED  refused`, nothing is committed and the
claim is released. The reason is in the log record `a2a.result_refused` and in the note of the released claim. The
next brief does not repeat it: it carries only the reasons of the agent's own last verdict, so Ethan tells the agent
what to change when he sends the task again.

## 36.7. Verify and review

Ethan merges the branch `sdlc/refund-limits/1.2` and runs `sdlc verify`. Before Paul reviews, Ethan asks the agent
for one more pass. He commits the log and the verification evidence first, because the agent reviews the committed
tree:

```bash
sdlc review a2a --change refund-limits --executor reckon
```

With `dialect: reckon` the review pass runs the agent in the project checkout itself, at the base of the change, with
its review skill. So for a review the agent must also be allowed the project checkout, not only its workspace.

The agent's findings become their own pass section of `review.md`, each with `Status: open`. Text outside the
findings format is quoted under `Raw report (not parsed)`. Findings and the report keep the agent's own text: line
breaks are joined, but hidden characters are not removed. Paul reads `review.md` in a viewer that shows hidden
characters, reads the diff, settles the findings and approves the review in his own terminal.

## 36.8. Refusals and what to do

Refusals of the card, the token and the workspace come before the claim, so they claim nothing and send nothing. A
failure after the claim, such as an existing task branch or the agent refusing the message, releases the claim with
a note.

| Code | What happened | What to do |
|---|---|---|
| `a2a_card_not_accepted` | nobody accepted the card yet | run `check`, read it, `accept` the digest |
| `a2a_card_changed` | the agent serves another card | read the new card, accept it or stop using the agent |
| `a2a_card_invalid` | the card is malformed, or its version or skill ids hold control characters | ask the agent's owner to fix the card |
| `a2a_token_missing` | the token variable is not set in this terminal | set it, never in `executors.yaml` |
| `a2a_workspace_invalid` | the workspace is not a linked worktree of this repository, its `.git` changed, or it has a submodule | recreate it with `git worktree add` |
| `a2a_workspace_dirty` | the workspace has files outside `scratch` | move them away; sdlc never cleans the workspace |
| `a2a_workspace_busy` | a task already runs in this workspace | wait for it, or release its claim |
| `a2a_branch_exists` | the task branch already has commits, for example from a refused result | `board send --continue`, or remove the branch |

During `board sync` and `task answer`:

| What you see | What happened | What to do |
|---|---|---|
| `refused` in the sync, `a2a.result_refused` in the log | the result touched a forbidden path, a link or a submodule, or was empty | read the reason; `board send --continue` keeps the files |
| `agent_cannot_answer` | an agent ran `task answer` | a person answers |

## 36.9. What the agent can and cannot do

Use A2A executors only with agents you trust. The agent writes files on the machine of the person who sends the
task, and the limits below are not closed yet. This is the safety model:

- It cannot approve a gate, accept its own card or answer its own question.
- It cannot change what it promised: a changed card stops every call until a person accepts it.
- Its token stays in a variable of a person's terminal and goes only into the request header.
- Its claims never decide which files changed. sdlc lists them from the workspace, and the forbidden paths of the
  plan still hold.
- Its questions, options, verdict reasons and error messages reach people as one plain line. Control characters,
  direction marks and line breaks become spaces, so a question cannot hide or forge what Megan reads. Its review
  findings and report keep its own text (see 36.7).
- sdlc never reads the workspace's own `.git` file to find its repository: it finds the workspace from the project.
  Every git call is pinned to that repository, with `core.fsmonitor` off and no hooks. A workspace whose `.git`
  changed while the agent worked is refused before anything lands.

Known limits of this version:

- `git status` still follows a `.git` the agent plants in a folder that replaces a tracked file. On Windows that can
  open a network connection to a host the agent chose.
- When the agent runs as another user, a folder that it swaps for a junction or link while sdlc reads the result can
  bring a file from outside the workspace into the commit.
- On POSIX the result's file mode ignores `core.fileMode`, and a file name that is not valid UTF-8 is left out.
- Filters and line-ending settings from your own git config apply to the agent's files as its `.gitattributes`
  selects them.

Its lease ends like any claim when it stops answering, and sdlc cancels its task once.

## 36.10. Checklist

1. The agent is one the team trusts. It runs on the machine with the checkout, and its owner gave the team a token.
2. The workspace is a linked worktree made with `git worktree add`, outside the project checkout.
3. `executors.yaml` names the agent with `card:` or `registry:`, never both.
4. A person accepted the card with `--expect-digest`.
5. The token variable is set only where `board send` and `board sync` run.
6. Questions are answered by people, and Paul approves the review.

## 📚 See also

- [sdlc and SkillForge](35-sdlc-and-skillforge.md) — take the agent from the team registry instead of a card address.
- [Handbook section 10.8](handbook/10-multi-agent.md#s10-8) — the same procedure in the handbook's form.
- [Course lesson 10.8](course/10-multi-agent.md) — the same steps as a short lesson.
- [Executors and an auction](28-executor-swarm-example.md) — executors that take tasks from the board themselves.
