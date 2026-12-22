import type { SdlcConfig } from './config.js';
import type { ProjectPaths } from './project.js';
import { readBoard, type BoardClaim } from './board-store.js';
import { boardTaskListing, claimTask, heartbeatClaim, releaseClaim, submitClaim } from './board.js';
import { bidTask, type BidOptions } from './board-market.js';
import { git } from './git.js';
import { runPrepared } from '../plugins/evaluation.js';
import type { Actor } from '../plugins/api.js';
import { cancelBoundTask } from '../a2a/cancel.js';
import { closeTaskQuestions } from '../mcp/inbox.js';

export interface BoardContext { root: string; paths: ProjectPaths; config: SdlcConfig }
type ClaimInput = Parameters<typeof claimTask>[3];
type ClaimId = { claim: string; executor?: string; request?: string };

export function publicClaim(claim: BoardClaim): Record<string, unknown> {
  const { change: _change, task: _task, branch: _branch, head: _head, releasedAt: _releasedAt,
    expiredAt: _expiredAt, ...view } = claim;
  return view;
}

export async function listBoard(ctx: BoardContext, change: string | undefined, actor: Actor) {
  const { root, paths, config } = ctx;
  const listing = boardTaskListing(root, paths, config, change);
  const status = git(root, ['status', '--porcelain', '--', 'openspec/.sdlc/log.jsonl']);
  return { ...listing, uncommittedLog: status.ok && status.stdout.length > 0 };
}

export function claimBoard(ctx: BoardContext, input: ClaimInput, actor: Actor) {
  return runPrepared(ctx.root, ctx.config, { operation: 'claim', args: input, actor, board: true },
    () => claimTask(ctx.root, ctx.paths, ctx.config, input));
}

export function heartbeatBoard(ctx: BoardContext, input: ClaimId, actor: Actor) {
  return runPrepared(ctx.root, ctx.config, { operation: 'heartbeat', args: input, actor, board: true },
    () => heartbeatClaim(ctx.root, ctx.config, input.claim, input.executor, input.request));
}

export async function releaseBoard(ctx: BoardContext, input: ClaimId & { note?: string }, actor: Actor) {
  // A claim bound to an A2A task in progress cancels that task first (E30 wave 2); CLI and MCP both come here.
  await cancelBoundTask(ctx.root, ctx.config, input.claim, input.executor);
  const a2aTask = readBoard(ctx.root).claims.find((claim) => claim.id === input.claim)?.a2a?.task;
  const released = await runPrepared(ctx.root, ctx.config, { operation: 'release', args: input, actor, board: true },
    () => releaseClaim(ctx.root, ctx.config, input.claim, input.note, input.executor, input.request));
  // A released task waits for nobody: its open questions leave the inbox (E2E run 2, B362).
  if (a2aTask !== undefined) closeTaskQuestions(ctx.root, a2aTask);
  return released;
}

type SubmitInput = ClaimId & { branch: string; base?: string; expectedHead?: string };

export function submitBoard(ctx: BoardContext, input: SubmitInput, actor: Actor) {
  return runPrepared(ctx.root, ctx.config, { operation: 'submit', args: input, actor, board: true },
    () => submitClaim(ctx.root, ctx.paths, ctx.config, input.claim, input.branch,
      input.base, input.executor, input.request, input.expectedHead));
}

export function bidBoard(ctx: BoardContext, input: BidOptions, actor: Actor) {
  return runPrepared(ctx.root, ctx.config, { operation: 'bid', args: input, actor, board: true },
    () => bidTask(ctx.root, ctx.paths, ctx.config, input));
}
