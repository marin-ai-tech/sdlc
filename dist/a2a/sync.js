import { callA2a } from './client.js';
import { landResult } from './land.js';
import { putQuestion, waitForAnswer } from './question.js';
import { parseA2aTask } from './task.js';
import { inProgress } from '../core/board-a2a.js';
import { expireHeldClaims, waitsForPerson } from '../core/board-dispatch.js';
import { releaseBoard } from '../core/board-service.js';
import { readBoard, updateBoard } from '../core/board-store.js';
import { SdlcError } from '../core/errors.js';
import { appendLog } from '../core/log.js';
import { closeTaskQuestions } from '../mcp/inbox.js';
/**
 * `sdlc board sync` (E30 wave 2): one GetTask per claim bound to an A2A task in progress. The network call holds no
 * board lock; the state is applied under the lock on the claim read again, so a release that came in between wins
 * and a result lands once. An agent that does not answer changes nothing: its lease ends as for any claim.
 * B359: a question keeps the claim and its lease while it waits for a person, and reaches the inbox once.
 */
export const WAIT_STEP_MS = 10_000;
export const MAX_WAIT_SECONDS = 3600;
function iso(ms) {
    return new Date(ms).toISOString();
}
function logState(ctx, claim, binding, task) {
    const reasons = task.verdict?.reasons ?? [];
    appendLog(ctx.root, ctx.config, { event: 'a2a.task_state', change: claim.change, task: claim.task,
        executor: claim.executor, a2aTask: binding.task, state: task.state,
        ...(reasons.length > 0 ? { detail: reasons.join('; ') } : {}) });
}
/** Apply one observed state under the board lock; returns what to do after the lock is released. */
function applyState(ctx, claimId, task) {
    return updateBoard(ctx.root, (board) => {
        const now = Date.now();
        expireHeldClaims(ctx.root, ctx.config, board, now);
        const claim = board.claims.find((entry) => entry.id === claimId);
        const binding = claim?.a2a;
        if (!claim || !binding || claim.state !== 'held' || binding.task !== task.id || !inProgress(binding)
            || binding.landing)
            return { action: 'stale' };
        if (binding.state !== task.state)
            logState(ctx, claim, binding, task);
        binding.state = task.state;
        if (task.state === 'SUBMITTED' || task.state === 'WORKING') {
            binding.waiting = false;
            delete binding.question;
            claim.expiresAt = iso(now + claim.leaseSeconds * 1000);
            return { action: 'none', claim: structuredClone(claim) };
        }
        if (task.state === 'INPUT_REQUIRED') {
            claim.expiresAt = iso(now + claim.leaseSeconds * 1000);
            const asked = waitForAnswer(binding, task.question);
            return { action: (asked ? 'ask' : 'none'), claim: structuredClone(claim) };
        }
        delete binding.question;
        binding.attempts.push({ task: task.id, state: task.state, reasons: task.verdict?.reasons ?? [] });
        if (task.state === 'COMPLETED')
            binding.landing = true;
        return { action: (task.state === 'COMPLETED' ? 'land' : 'release'), claim: structuredClone(claim) };
    });
}
async function syncClaim(ctx, claim, actor) {
    const binding = claim.a2a;
    const base = { item: claim.item, a2aTask: binding.task };
    let task;
    try {
        task = parseA2aTask(await callA2a(ctx.root, claim.executor, 'GetTask', { id: binding.task }));
    }
    catch (error) {
        return { ...base, outcome: 'unreachable', code: error instanceof SdlcError ? error.code : 'a2a_unreachable' };
    }
    if (task.id !== binding.task)
        return { ...base, outcome: 'unreachable', code: 'a2a_rpc_error' };
    const { action, claim: current } = applyState(ctx, claim.id, task);
    const seen = { ...base, state: task.state };
    if (action === 'stale' || !current)
        return { ...seen, outcome: 'stale' };
    // The agent moved past its question (working again, done or failed): nobody can answer it any more (B362).
    if (task.state !== 'INPUT_REQUIRED')
        closeTaskQuestions(ctx.root, binding.task);
    if (action === 'ask')
        putQuestion(ctx, current);
    if (action === 'land')
        return { ...seen, outcome: await landResult(ctx, current, current.a2a, task, actor) };
    if (action === 'release') {
        const reasons = task.verdict?.reasons ?? [];
        const note = reasons.length > 0 ? `a2a ${task.state}: ${reasons.join('; ')}` : `a2a ${task.state}`;
        await releaseBoard(ctx, { claim: claim.id, note }, actor);
        return { ...seen, outcome: 'released' };
    }
    return { ...seen, outcome: task.state === 'INPUT_REQUIRED' ? 'waiting' : 'working' };
}
/** An expired claim's A2A task is cancelled once, so the agent does not work on for nobody. */
async function cancelExpired(ctx, claim) {
    const binding = claim.a2a;
    await callA2a(ctx.root, claim.executor, 'CancelTask', { id: binding.task }).catch(() => undefined);
    updateBoard(ctx.root, (board) => {
        const stored = board.claims.find((entry) => entry.id === claim.id);
        if (stored?.a2a)
            stored.a2a.canceled = true;
    });
    appendLog(ctx.root, ctx.config, { event: 'a2a.task_canceled', change: claim.change, task: claim.task,
        executor: claim.executor, a2aTask: binding.task, detail: 'lease expired' });
    closeTaskQuestions(ctx.root, binding.task);
    return { item: claim.item, a2aTask: binding.task, outcome: 'canceled' };
}
export async function syncOnce(ctx, change, actor) {
    const now = Date.now();
    const claims = readBoard(ctx.root).claims.filter((claim) => (change === undefined || claim.change === change)
        && inProgress(claim.a2a) && !claim.a2a.landing);
    const out = [];
    for (const claim of claims) {
        const expired = claim.state === 'expired'
            || (claim.state === 'held' && Date.parse(claim.expiresAt) <= now && !waitsForPerson(claim));
        if (expired && !claim.a2a.canceled)
            out.push(await cancelExpired(ctx, claim));
        else if (claim.state === 'held' && !expired)
            out.push(await syncClaim(ctx, claim, actor));
    }
    return out;
}
export function waitSeconds(value) {
    if (value === undefined)
        return 0;
    const seconds = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_WAIT_SECONDS) {
        throw new SdlcError('invalid_wait', { key: 'error.a2a_invalid_wait', params: { wait: value } });
    }
    return seconds;
}
/** One round, or rounds every 10 s until no bound claim is in progress or `--wait` seconds have passed. */
export async function syncTasks(ctx, opts, actor) {
    const deadline = Date.now() + waitSeconds(opts.wait) * 1000;
    let entries = await syncOnce(ctx, opts.change, actor);
    const pending = () => entries.some((e) => e.outcome === 'working' || e.outcome === 'unreachable');
    while (Date.now() + WAIT_STEP_MS <= deadline && pending()) {
        await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
        entries = await syncOnce(ctx, opts.change, actor);
    }
    return entries;
}
