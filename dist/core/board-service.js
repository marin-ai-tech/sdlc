import { readBoard } from './board-store.js';
import { boardTaskListing, claimTask, heartbeatClaim, releaseClaim, submitClaim } from './board.js';
import { bidTask } from './board-market.js';
import { git } from './git.js';
import { runPrepared } from '../plugins/evaluation.js';
import { cancelBoundTask } from '../a2a/cancel.js';
import { closeTaskQuestions } from '../mcp/inbox.js';
export function publicClaim(claim) {
    const { change: _change, task: _task, branch: _branch, head: _head, releasedAt: _releasedAt, expiredAt: _expiredAt, ...view } = claim;
    return view;
}
export async function listBoard(ctx, change, actor) {
    const { root, paths, config } = ctx;
    const listing = boardTaskListing(root, paths, config, change);
    const status = git(root, ['status', '--porcelain', '--', 'openspec/.sdlc/log.jsonl']);
    return { ...listing, uncommittedLog: status.ok && status.stdout.length > 0 };
}
export function claimBoard(ctx, input, actor) {
    return runPrepared(ctx.root, ctx.config, { operation: 'claim', args: input, actor, board: true }, () => claimTask(ctx.root, ctx.paths, ctx.config, input));
}
export function heartbeatBoard(ctx, input, actor) {
    return runPrepared(ctx.root, ctx.config, { operation: 'heartbeat', args: input, actor, board: true }, () => heartbeatClaim(ctx.root, ctx.config, input.claim, input.executor, input.request));
}
export async function releaseBoard(ctx, input, actor) {
    // A claim bound to an A2A task in progress cancels that task first (E30 wave 2); CLI and MCP both come here.
    await cancelBoundTask(ctx.root, ctx.config, input.claim, input.executor);
    const a2aTask = readBoard(ctx.root).claims.find((claim) => claim.id === input.claim)?.a2a?.task;
    const released = await runPrepared(ctx.root, ctx.config, { operation: 'release', args: input, actor, board: true }, () => releaseClaim(ctx.root, ctx.config, input.claim, input.note, input.executor, input.request));
    // A released task waits for nobody: its open questions leave the inbox (E2E run 2, B362).
    if (a2aTask !== undefined)
        closeTaskQuestions(ctx.root, a2aTask);
    return released;
}
export function submitBoard(ctx, input, actor) {
    return runPrepared(ctx.root, ctx.config, { operation: 'submit', args: input, actor, board: true }, () => submitClaim(ctx.root, ctx.paths, ctx.config, input.claim, input.branch, input.base, input.executor, input.request, input.expectedHead));
}
export function bidBoard(ctx, input, actor) {
    return runPrepared(ctx.root, ctx.config, { operation: 'bid', args: input, actor, board: true }, () => bidTask(ctx.root, ctx.paths, ctx.config, input));
}
