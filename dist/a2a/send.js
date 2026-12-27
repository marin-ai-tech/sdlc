import * as path from 'node:path';
import { resolveA2aCard } from './registry-card.js';
import { callA2a } from './client.js';
import { sendParams } from './brief.js';
import { parseA2aTask } from './task.js';
import { assertClean, prepareBranch, resolveWorkspace } from './workspace.js';
import { assertBaseWithoutSubmodules } from './workspace-git.js';
import { inProgress } from '../core/board-a2a.js';
import { claimBoard, releaseBoard } from '../core/board-service.js';
import { readBoard, updateBoard } from '../core/board-store.js';
import { resolveChange } from '../core/changes.js';
import { SdlcError } from '../core/errors.js';
import { readExecutors } from '../core/executors.js';
import { acquireWriterLock, inspectWriterLock } from '../core/writer-lock.js';
import { git, headCommit } from '../core/git.js';
import { appendLog } from '../core/log.js';
export function a2aExecutor(root, id) {
    const executor = readExecutors(root)?.get(id);
    if (executor === undefined || executor.type !== 'a2a') {
        throw new SdlcError('executor_not_a2a', { key: 'error.executor_not_a2a', params: { executor: id } });
    }
    return executor;
}
/** The card must be the accepted one and the token variable set before anything is claimed. */
async function assertReachable(root, executor) {
    const card = await resolveA2aCard(root, executor);
    if (!executor.cardSha256)
        throw new SdlcError('a2a_card_not_accepted', { key: 'error.a2a_card_not_accepted' });
    if (executor.cardSha256 !== card.digest)
        throw new SdlcError('a2a_card_changed', { key: 'error.a2a_card_changed' });
    if (!process.env[executor.tokenEnv ?? '']) {
        throw new SdlcError('a2a_token_missing', { key: 'error.a2a_token_missing', params: { variable: executor.tokenEnv ?? '' } });
    }
}
/**
 * One task at a time per workspace: another held claim with an A2A task in progress refuses when it is the same
 * executor or when its task was bound to the same workspace folder.
 */
function assertIdle(board, executor, workspace, except) {
    const busy = board.claims.find((claim) => claim.state === 'held' && claim.id !== except && inProgress(claim.a2a)
        && (claim.executor === executor || claim.a2a?.workspace === workspace));
    if (busy)
        throw new SdlcError('a2a_workspace_busy', { key: 'error.a2a_workspace_busy', params: { task: busy.item } });
}
/** The reasons of the last finished A2A attempt of this task, for the next brief. */
function previousReasons(board, item) {
    const earlier = board.claims.filter((claim) => claim.item === item && claim.a2a && claim.a2a.attempts.length > 0);
    return earlier.at(-1)?.a2a?.attempts.at(-1)?.reasons ?? [];
}
function bind(ctx, claimId, binding) {
    updateBoard(ctx.root, (board) => {
        const claim = board.claims.find((entry) => entry.id === claimId && entry.state === 'held');
        if (claim === undefined)
            throw new SdlcError('claim_unknown', { key: 'error.there_is_no_live_claim_x',
                params: { claim: claimId } });
        assertIdle(board, claim.executor, binding.workspace, claimId);
        claim.a2a = binding;
    });
}
async function dispatchClaimed(ctx, executor, workspace, claim, item, reasons) {
    const ref = resolveChange(ctx.paths, claim.change);
    const base = item.base.commit ?? headCommit(ctx.root) ?? '';
    const skill = executor.skill ?? 'agent';
    assertBaseWithoutSubmodules(workspace, base);
    prepareBranch(workspace, item.result.branch, base);
    item.result.trailers['SDLC-Agent'] = `a2a:${executor.id}/${skill}`;
    const params = sendParams({ ref, item, skill, dialect: executor.dialect ?? 'plain', workspace: workspace.dir,
        base, previousReasons: reasons });
    const task = parseA2aTask(await callA2a(ctx.root, executor.id, 'SendMessage', params));
    try {
        bind(ctx, claim.id, { task: task.id, context: task.context, skill, base, workspace: workspace.dir,
            branch: item.result.branch, attempts: [] });
    }
    catch (error) {
        await callA2a(ctx.root, executor.id, 'CancelTask', { id: task.id }).catch(() => undefined);
        throw error;
    }
    return task;
}
export async function sendTask(ctx, opts, actor) {
    const executor = a2aExecutor(ctx.root, opts.executor);
    await assertReachable(ctx.root, executor);
    const workspace = resolveWorkspace(ctx.root, executor);
    const change = resolveChange(ctx.paths, opts.change).id;
    const lock = takeSendLock(workspace);
    try {
        return await sendLocked(ctx, opts, actor, executor, workspace, change);
    }
    finally {
        lock.release();
    }
}
/**
 * The workspace's send lock in its admin dir, held without waiting; a send that cannot take it is refused with
 * `a2a_workspace_busy` before anything is claimed or switched.
 */
function takeSendLock(workspace) {
    const file = path.join(workspace.gitDir, 'sdlc-a2a-send.lock');
    try {
        return acquireWriterLock(file, 0);
    }
    catch (error) {
        if (!heldByAnother(error, file))
            throw error;
        throw new SdlcError('a2a_workspace_busy', { key: 'error.a2a_workspace_busy', params: { task: workspace.dir } });
    }
}
/**
 * Whether the send lock was refused because another process holds it: a `writer_locked` refusal whose lock owner is
 * live, unknown or still partial. Any other failure (a dead owner, a permission error) is not "busy" and is
 * reported as it is.
 */
function heldByAnother(error, file) {
    if (!(error instanceof SdlcError) || error.code !== 'writer_locked')
        return false;
    const state = inspectWriterLock(file).state;
    return state === 'live' || state === 'unknown' || state === 'partial';
}
/**
 * The base the claim will record (`headCommit` of the project, as `exportItems` computes it), refused before
 * anything is claimed when its tree holds a submodule. An unborn HEAD has no tree and is left to the claim.
 */
function assertSendBase(root, workspace) {
    const base = headCommit(root);
    if (base === undefined)
        return;
    const tree = git(root, ['rev-parse', '--verify', '--quiet', `${base}^{tree}`]);
    if (!tree.ok)
        return;
    assertBaseWithoutSubmodules(workspace, base);
}
async function sendLocked(ctx, opts, actor, executor, workspace, change) {
    const before = readBoard(ctx.root);
    assertIdle(before, executor.id, workspace.dir);
    assertClean(workspace, opts.continue ? { change, task: opts.task } : undefined);
    assertSendBase(ctx.root, workspace);
    const reasons = previousReasons(before, `${change}#${opts.task}`);
    const { claim, item } = await claimBoard(ctx, { change, task: opts.task, executor: executor.id, agent: 'a2a', lease: opts.lease }, actor);
    try {
        const task = await dispatchClaimed(ctx, executor, workspace, claim, item, reasons);
        appendLog(ctx.root, ctx.config, { event: 'a2a.task_sent', change, task: opts.task, executor: executor.id,
            a2aTask: task.id });
        return { claim, item, a2a: { task: task.id, context: task.context } };
    }
    catch (error) {
        const code = error instanceof SdlcError ? error.code : 'a2a_send_failed';
        await releaseBoard(ctx, { claim: claim.id, note: `a2a send failed: ${code}` }, actor);
        throw error;
    }
}
