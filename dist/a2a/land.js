import * as path from 'node:path';
import { commitResult, ResultRefused } from './commit.js';
import { SdlcError } from '../core/errors.js';
import { resolveWorkspace } from './workspace.js';
import { boundedEvidence } from './task.js';
import { releaseBoard, submitBoard } from '../core/board-service.js';
import { readChangeState } from '../core/change-state.js';
import { resolveChange } from '../core/changes.js';
import { readExecutors } from '../core/executors.js';
import { ensureDir, writeTextAtomic } from '../core/fs-utils.js';
import { git } from '../core/git.js';
import { appendLog } from '../core/log.js';
import { changeTasks, forbiddenPaths } from '../core/task-contract.js';
/**
 * E30 wave 2: what happens when an A2A task reports COMPLETED. The report and verdict are saved as data under the
 * change folder (no sdlc parser reads them), the workspace becomes one commit on the task branch, and the claim is
 * submitted with that branch, which runs check-result. The verdict decides nothing; verify and a person do.
 */
export function saveEvidence(ref, task) {
    const dir = path.join(ref.dir, 'a2a', task.id);
    ensureDir(dir);
    writeTextAtomic(path.join(dir, 'report.md'), boundedEvidence(task.report ?? ''));
    if (task.verdict !== undefined) {
        writeTextAtomic(path.join(dir, 'verdict.json'), boundedEvidence(`${JSON.stringify(task.verdict.raw, null, 2)}\n`));
    }
}
function entry(claim, binding) {
    return { change: claim.change, task: claim.task, executor: claim.executor, a2aTask: binding.task };
}
async function refuse(ctx, claim, binding, detail, actor) {
    appendLog(ctx.root, ctx.config, { event: 'a2a.result_refused', ...entry(claim, binding), detail });
    await releaseBoard(ctx, { claim: claim.id, note: `a2a result refused: ${detail}` }, actor);
    return 'refused';
}
/**
 * The workspace resolved again from executors.yaml, or undefined when it fails the checks or is not the folder the
 * task was bound to at send, so a result never lands from a workspace the agent or a later edit changed.
 */
function boundWorkspace(ctx, claim, binding) {
    try {
        const executor = readExecutors(ctx.root)?.get(claim.executor);
        if (executor === undefined)
            return 'the workspace changed';
        const workspace = resolveWorkspace(ctx.root, executor);
        if (workspace.dir === binding.workspace)
            return workspace;
        return 'the workspace changed';
    }
    catch (error) {
        if (error instanceof SdlcError)
            return `the workspace changed: ${error.code}: ${error.message}`;
        return 'the workspace changed';
    }
}
function commitInput(ctx, ref, claim, binding, workspace) {
    const prefix = git(ctx.root, ['rev-parse', '--show-prefix']).stdout;
    const state = readChangeState(ref.dir);
    const text = changeTasks(ref).find((task) => task.id === claim.task)?.text ?? `Task ${claim.task}`;
    return {
        workspace,
        prefix, base: binding.base, branch: binding.branch,
        forbidden: forbiddenPaths(ctx.root, ctx.config, state.tests_locked === true),
        subject: text,
        trailers: { 'SDLC-Change': claim.change, 'SDLC-Task': claim.task,
            'SDLC-Agent': `a2a:${claim.executor}/${binding.skill}`, 'SDLC-A2A-Task': binding.task },
        author: { name: claim.executor, email: `${claim.executor}@a2a.invalid` },
    };
}
export async function landResult(ctx, claim, binding, task, actor) {
    const ref = resolveChange(ctx.paths, claim.change);
    saveEvidence(ref, task);
    const bound = boundWorkspace(ctx, claim, binding);
    if (typeof bound === 'string')
        return refuse(ctx, claim, binding, bound, actor);
    const workspace = bound;
    let sha;
    try {
        sha = commitResult(commitInput(ctx, ref, claim, binding, workspace)).sha;
    }
    catch (error) {
        if (error instanceof SdlcError && error.code === 'a2a_workspace_invalid') {
            return refuse(ctx, claim, binding, `${error.code}: ${error.message}`, actor);
        }
        if (!(error instanceof ResultRefused))
            throw error;
        return refuse(ctx, claim, binding, `${error.reason}${error.paths.length ? `: ${error.paths.join(', ')}` : ''}`, actor);
    }
    const { result } = await submitBoard(ctx, { claim: claim.id, branch: binding.branch, base: binding.base }, actor);
    if (!result.ok) {
        return refuse(ctx, claim, binding, `check-result: ${result.problems.map((p) => p.code).join(', ')}`, actor);
    }
    appendLog(ctx.root, ctx.config, { event: 'a2a.result_landed', ...entry(claim, binding),
        detail: `${binding.branch} ${sha}`, cost: task.verdict?.cost ?? null });
    return 'landed';
}
