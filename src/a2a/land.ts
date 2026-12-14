import * as path from 'node:path';
import { commitResult, ResultRefused } from './commit.js';
import { boundedEvidence, type A2aTask } from './task.js';
import type { A2aBinding } from '../core/board-a2a.js';
import { releaseBoard, submitBoard, type BoardContext } from '../core/board-service.js';
import type { BoardClaim } from '../core/board-store.js';
import { readChangeState } from '../core/change-state.js';
import { resolveChange, type ChangeRef } from '../core/changes.js';
import { readExecutors } from '../core/executors.js';
import { ensureDir, writeTextAtomic } from '../core/fs-utils.js';
import { git } from '../core/git.js';
import { appendLog } from '../core/log.js';
import { changeTasks, forbiddenPaths } from '../core/task-contract.js';
import type { Actor } from '../plugins/api.js';

/**
 * E30 wave 2: what happens when an A2A task reports COMPLETED. The report and verdict are saved as data under the
 * change folder (no sdlc parser reads them), the workspace becomes one commit on the task branch, and the claim is
 * submitted with that branch, which runs check-result. The verdict decides nothing; verify and a person do.
 */

export function saveEvidence(ref: ChangeRef, task: A2aTask): void {
  const dir = path.join(ref.dir, 'a2a', task.id);
  ensureDir(dir);
  writeTextAtomic(path.join(dir, 'report.md'), boundedEvidence(task.report ?? ''));
  if (task.verdict !== undefined) {
    writeTextAtomic(path.join(dir, 'verdict.json'), boundedEvidence(`${JSON.stringify(task.verdict.raw, null, 2)}\n`));
  }
}

function entry(claim: BoardClaim, binding: A2aBinding) {
  return { change: claim.change, task: claim.task, executor: claim.executor, a2aTask: binding.task };
}

async function refuse(ctx: BoardContext, claim: BoardClaim, binding: A2aBinding, detail: string,
  actor: Actor): Promise<'refused'> {
  appendLog(ctx.root, ctx.config, { event: 'a2a.result_refused', ...entry(claim, binding), detail });
  await releaseBoard(ctx, { claim: claim.id, note: `a2a result refused: ${detail}` }, actor);
  return 'refused';
}

function commitInput(ctx: BoardContext, ref: ChangeRef, claim: BoardClaim, binding: A2aBinding) {
  const executor = readExecutors(ctx.root)?.get(claim.executor);
  const prefix = git(ctx.root, ['rev-parse', '--show-prefix']).stdout;
  const state = readChangeState(ref.dir);
  const text = changeTasks(ref).find((task) => task.id === claim.task)?.text ?? `Task ${claim.task}`;
  return {
    workspace: { dir: binding.workspace, scratch: executor?.scratch ?? [] },
    prefix, base: binding.base, branch: binding.branch,
    forbidden: forbiddenPaths(ctx.root, ctx.config, state.tests_locked === true),
    subject: text,
    trailers: { 'SDLC-Change': claim.change, 'SDLC-Task': claim.task,
      'SDLC-Agent': `a2a:${claim.executor}/${binding.skill}`, 'SDLC-A2A-Task': binding.task },
    author: { name: claim.executor, email: `${claim.executor}@a2a.invalid` },
  };
}

export async function landResult(ctx: BoardContext, claim: BoardClaim, binding: A2aBinding, task: A2aTask,
  actor: Actor): Promise<'landed' | 'refused'> {
  const ref = resolveChange(ctx.paths, claim.change);
  saveEvidence(ref, task);
  let sha: string;
  try {
    sha = commitResult(commitInput(ctx, ref, claim, binding)).sha;
  } catch (error) {
    if (!(error instanceof ResultRefused)) throw error;
    return refuse(ctx, claim, binding, `${error.reason}${error.paths.length ? `: ${error.paths.join(', ')}` : ''}`,
      actor);
  }
  const { result } = await submitBoard(ctx, { claim: claim.id, branch: binding.branch, base: binding.base }, actor);
  if (!result.ok) {
    return refuse(ctx, claim, binding, `check-result: ${result.problems.map((p) => p.code).join(', ')}`, actor);
  }
  appendLog(ctx.root, ctx.config, { event: 'a2a.result_landed', ...entry(claim, binding),
    detail: `${binding.branch} ${sha}`, cost: task.verdict?.cost ?? null });
  return 'landed';
}
