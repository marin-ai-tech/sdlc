---
title: Executors and A2A agents
summary: Register an A2A agent as an executor, send it a task, answer its questions, and land its result under the gates.
---
# Executors and A2A agents

An A2A agent is an executor that sdlc reaches itself: it sends the task, follows it, and lands the result as a commit
that verification and a person's review still decide.

## Registering

A person adds it to `openspec/executors.yaml` (agents cannot edit the file):

```yaml
executors:
  reckon:
    type: a2a
    card: https://agent.example.com/.well-known/agent-card.json  # or registry: <id>, never both
    token_env: RECKON_A2A_TOKEN   # the variable that holds the token
    workspace: ../billing-ws      # another git worktree of this repository
    max_risk: medium
    skill: rescue                 # optional
    review_skill: review          # optional
    dialect: reckon               # plain (default) | reckon: Reckon serve's metadata
    scratch: [.reckon]            # folders never committed
```

An agent that refuses a request shows its error code and wording, with the token cut out.

Plain `http:` is allowed only to private addresses. Redirects are refused.

## Accepting the card

`sdlc task executors check reckon` fetches the card and shows its digest. A person accepts that digest with
`sdlc task executors accept reckon --expect-digest <digest>`, which writes `card_sha256`. Every call fetches the card
again: before acceptance it fails with `a2a_card_not_accepted`, after any change with `a2a_card_changed`.

## Sending and following

- `sdlc board send --change <id> --task 1.2 --executor reckon` claims the task and puts the workspace on the task
  branch. A workspace with changes outside `scratch` is refused (`a2a_workspace_dirty`); `--continue` keeps the files
  of this task's failed attempt.
- `sdlc board sync` applies the agent's state. With `--wait` it stops when the agent needs a person or finishes; run
  it again after an answer. When the agent finishes, its report is saved under the change folder and the workspace
  becomes one commit with the task trailers. Then the result check runs.
- A forbidden path, a link or an empty result is refused (`a2a_result_refused`): the sync shows `refused`, and the
  log record `a2a.result_refused` holds the reason. A failed task releases the claim. The next brief carries only the agent's
  own last reasons, so tell it what to change.
- Use A2A executors only with agents you trust: a planted `.git` and a junction swapped during landing are known
  limits of this version. A review pass keeps the agent's text, hidden characters included.

## Questions

A question from the agent keeps the claim and shows in `sdlc inbox list`. A person answers it with
`sdlc task answer --change <id> --task 1.2 --text "Use cents"`. An agent gets `agent_cannot_answer`.

## A review pass

`sdlc review a2a --change <id> --executor reckon` sends the diff, spec, plan and design. Findings come back as their
own pass section of `review.md`, always open. Text outside the format is quoted under a raw report.

The agent reviews the committed tree. Commit the log and the verification evidence before `sdlc review a2a`;
otherwise the agent reports the question, the answer or the verify run as missing.

## Agents from the team registry

With `registry: <id>`, sdlc first asks the team registry. A policy that does not allow the agent refuses it
(`a2a_registry_refused`). An agent that serves another card than the registry reviewed is refused as well
(`a2a_registry_mismatch`). The person's accepted digest is still checked last.

An agent must be active in the registry to be served. A candidate agent is not listed, and every call ends with
`a2a_registry_unavailable` and the registry's reason. The registry's admin makes the agent active.

Handbook section 10.8 walks through a real run with Reckon serve as the agent and SkillForge as the registry.
