import { resolveA2aCard } from './registry-card.js';
import { callA2a } from './client.js';
import { sendParams } from './brief.js';
import { parseA2aTask, type A2aTask } from './task.js';
import { assertClean, prepareBranch, resolveWorkspace, type Workspace } from './workspace.js';
import { inProgress, type A2aBinding } from '../core/board-a2a.js';
import { claimBoard, releaseBoard, type BoardContext } from '../core/board-service.js';
import { readBoard, updateBoard, type Board, type BoardClaim } from '../core/board-store.js';
import { resolveChange } from '../core/changes.js';
import { SdlcError } from '../core/errors.js';
import { readExecutors, type Executor } from '../core/executors.js';
import { headCommit } from '../core/git.js';
import { appendLog } from '../core/log.js';
import type { TaskItem } from '../core/task-contract.js';
import type { Actor } from '../plugins/api.js';

/**
 * `sdlc board send` (E30 wave 2): sdlc claims the task for the executor (agent `a2a`), puts the executor's workspace
 * on the task branch and sends the A2A task. Every refusal that can come before the claim comes before it, so a
 * refused send writes no claim and sends nothing; a failure after the claim releases it.
 */

export interface SendOptions {
  change: string;
  task: string;
  executor: string;
  lease?: string;
  continue?: boolean;
}

export interface SendResult {
  claim: BoardClaim;
  item: TaskItem;
  a2a: { task: string; context: string };
}

export function a2aExecutor(root: string, id: string): Executor {
  const executor = readExecutors(root)?.get(id);
  if (executor === undefined || executor.type !== 'a2a') {
    throw new SdlcError('executor_not_a2a', { key: 'error.executor_not_a2a', params: { executor: id } });
  }
  return executor;
}

/** The card must be the accepted one and the token variable set before anything is claimed. */
async function assertReachable(root: string, executor: Executor): Promise<void> {
  const card = await resolveA2aCard(root, executor);
  if (!executor.cardSha256) throw new SdlcError('a2a_card_not_accepted', { key: 'error.a2a_card_not_accepted' });
  if (executor.cardSha256 !== card.digest) throw new SdlcError('a2a_card_changed', { key: 'error.a2a_card_changed' });
  if (!process.env[executor.tokenEnv ?? '']) {
    throw new SdlcError('a2a_token_missing',
      { key: 'error.a2a_token_missing', params: { variable: executor.tokenEnv ?? '' } });
  }
}

/** One task at a time per workspace: another held claim of the executor with an A2A task in progress refuses. */
function assertIdle(board: Board, executor: string, except?: string): void {
  const busy = board.claims.find((claim) => claim.executor === executor && claim.state === 'held'
    && claim.id !== except && inProgress(claim.a2a));
  if (busy) throw new SdlcError('a2a_workspace_busy', { key: 'error.a2a_workspace_busy', params: { task: busy.item } });
}

/** The reasons of the last finished A2A attempt of this task, for the next brief. */
function previousReasons(board: Board, item: string): string[] {
  const earlier = board.claims.filter((claim) => claim.item === item && claim.a2a && claim.a2a.attempts.length > 0);
  return earlier.at(-1)?.a2a?.attempts.at(-1)?.reasons ?? [];
}

function bind(ctx: BoardContext, claimId: string, binding: A2aBinding): void {
  updateBoard(ctx.root, (board) => {
    const claim = board.claims.find((entry) => entry.id === claimId && entry.state === 'held');
    if (claim === undefined) throw new SdlcError('claim_unknown', { key: 'error.there_is_no_live_claim_x',
      params: { claim: claimId } });
    assertIdle(board, claim.executor, claimId);
    claim.a2a = binding;
  });
}

async function dispatchClaimed(ctx: BoardContext, executor: Executor, workspace: Workspace, claim: BoardClaim,
  item: TaskItem, reasons: string[]): Promise<A2aTask> {
  const ref = resolveChange(ctx.paths, claim.change);
  const base = item.base.commit ?? headCommit(ctx.root) ?? '';
  const skill = executor.skill ?? 'agent';
  prepareBranch(workspace, item.result.branch, base);
  item.result.trailers['SDLC-Agent'] = `a2a:${executor.id}/${skill}`;
  const params = sendParams({ ref, item, skill, dialect: executor.dialect ?? 'plain', workspace: workspace.dir,
    base, previousReasons: reasons });
  const task = parseA2aTask(await callA2a(ctx.root, executor.id, 'SendMessage', params));
  try {
    bind(ctx, claim.id, { task: task.id, context: task.context, skill, base, workspace: workspace.dir,
      branch: item.result.branch, attempts: [] });
  } catch (error) {
    await callA2a(ctx.root, executor.id, 'CancelTask', { id: task.id }).catch(() => undefined);
    throw error;
  }
  return task;
}

export async function sendTask(ctx: BoardContext, opts: SendOptions, actor: Actor): Promise<SendResult> {
  const executor = a2aExecutor(ctx.root, opts.executor);
  await assertReachable(ctx.root, executor);
  const workspace = resolveWorkspace(ctx.root, executor);
  const change = resolveChange(ctx.paths, opts.change).id;
  const before = readBoard(ctx.root);
  assertIdle(before, executor.id);
  assertClean(workspace, opts.continue ? { change, task: opts.task } : undefined);
  const reasons = previousReasons(before, `${change}#${opts.task}`);
  const { claim, item } = await claimBoard(ctx,
    { change, task: opts.task, executor: executor.id, agent: 'a2a', lease: opts.lease }, actor);
  try {
    const task = await dispatchClaimed(ctx, executor, workspace, claim, item, reasons);
    appendLog(ctx.root, ctx.config, { event: 'a2a.task_sent', change, task: opts.task, executor: executor.id,
      a2aTask: task.id });
    return { claim, item, a2a: { task: task.id, context: task.context } };
  } catch (error) {
    const code = error instanceof SdlcError ? error.code : 'a2a_send_failed';
    await releaseBoard(ctx, { claim: claim.id, note: `a2a send failed: ${code}` }, actor);
    throw error;
  }
}
