import * as fs from 'node:fs';
import * as path from 'node:path';
import { agentEnvironment } from '../core/agent-env.js';
import { BACKLOG_PATH, itemOrThrow, readBacklog } from '../core/backlog.js';
import { withBacklogLock } from '../core/backlog-lock.js';
import { SdlcError } from '../core/errors.js';
import { ensureDir } from '../core/fs-utils.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { ensureLocalIgnore } from '../core/local-ignore.js';
import { appendLog } from '../core/log.js';
import { mandateToken } from '../core/mandate-token.js';
import { authorizeMandate, MANDATES_LOCK_PATH, readMandateStore, storeChanged, writeMandates, } from '../core/mandates.js';
import { acquireWriterLock } from '../core/writer-lock.js';
const LOCK_WAIT_MS = 10_000;
/**
 * Keeps the lock out of git status. The exclude is tidiness, the lock is the check: a project reached through a link
 * from another git tree cannot update it (`local_ignore`) and still takes the lock (D172).
 */
function excludeLock(root) {
    try {
        ensureLocalIgnore(root, ['mandates.lock', 'mandates.lock.writers/']);
    }
    catch (error) {
        if (!(error instanceof SdlcError) || error.code !== 'local_ignore')
            throw error;
    }
}
/** Runs `action` while holding the mandates writer lock, released whatever happens. */
export function withMandatesLock(root, action) {
    const lock = path.join(root, MANDATES_LOCK_PATH);
    ensureDir(path.dirname(lock));
    excludeLock(root);
    const lease = acquireWriterLock(lock, LOCK_WAIT_MS);
    try {
        return action();
    }
    finally {
        lease.release();
    }
}
function refusal(code, request, target) {
    const { id, decision } = request;
    if (target?.epic !== undefined) {
        return new SdlcError(code, { key: 'error.mandate_target_out_of_scope', params: { id, epic: target.epic } });
    }
    if (target)
        return new SdlcError(code, { key: 'error.mandate_target_no_epic', params: { id } });
    if (code === 'mandate_out_of_scope' && decision === 'epic-status') {
        return new SdlcError(code, { key: 'error.mandate_epic_out_of_scope', params: { id } });
    }
    return new SdlcError(code, { key: `error.${code}`, params: { id, decision } });
}
/**
 * The epic a move leaves the item in: its own for --top, the named one, or the epic of the item it is put beside.
 * An unknown item beside it gives no destination: the mandate is checked first, so a wrong token is reported as
 * such, and the move then fails on the unknown item with the use given back.
 */
function moveDestination(backlog, item, to) {
    if ('top' in to)
        return { epic: item.epic };
    if ('epic' in to)
        return { epic: to.epic };
    const besideId = 'before' in to ? to.before : to.after;
    const beside = backlog.items.find((entry) => entry.id === besideId);
    return beside ? { epic: beside.epic } : undefined;
}
function subjectOf(backlog, request) {
    if (request.decision === 'epic-status') {
        const epic = backlog.epics.find((entry) => entry.id === request.id);
        if (!epic)
            throw new SdlcError('unknown_epic', { key: 'error.unknown_epic_x', params: { id: request.id } });
        return { record: epic, use: { epic: epic.id } };
    }
    const item = itemOrThrow(backlog, request.id);
    const target = request.to ? moveDestination(backlog, item, request.to) : undefined;
    return { record: item, use: { item, ...(target ? { target } : {}) } };
}
/** backlog.md as bytes; a missing file is undefined, an unreadable one is null (never counted as unchanged). */
function backlogBytes(root) {
    try {
        return fs.readFileSync(path.join(root, BACKLOG_PATH));
    }
    catch (error) {
        return error.code === 'ENOENT' ? undefined : null;
    }
}
function sameBytes(before, after) {
    if (before === null || after === null)
        return false;
    if (before === undefined || after === undefined)
        return before === after;
    return before.equals(after);
}
/** Gives the spent use back; a failure here is swallowed so the change's own error is reported. */
function giveBack(root, mandates, mandate) {
    mandate.left += 1;
    try {
        writeMandates(root, mandates, [{ kind: 'refund', id: mandate.id }]);
    }
    catch {
        mandate.left -= 1;
    }
}
/** Logs one use with its mandate: `event`, the person's identity, `detail` and `{ id, grantedBy }`. */
export function logUse(ctx, event, detail, mandate) {
    appendLog(ctx.root, ctx.config, {
        event,
        by: formatIdentity(gitIdentity(ctx.root)),
        detail,
        mandate: { id: mandate.id, grantedBy: mandate.grantedBy },
    }, ctx.stamp);
}
/**
 * Checks the mandate and applies the backlog change under the mandates lock. One of the count is spent and written
 * before the change, so a crash between the two loses a use rather than granting a free one (fail closed); a change
 * that throws gives the use back only when backlog.md is byte-identical to its state before the change, and is logged
 * otherwise (D169); a refund that fails keeps the original error. A move (`to`) is checked at its destination epic.
 */
export function useMandate(ctx, request) {
    // The mandates lock first, then the backlog lock, always in this order: the backlog stays still between the check
    // of the item and its epics and the change (D175).
    return withMandatesLock(ctx.root, () => withBacklogLock(ctx.root, () => {
        const store = readMandateStore(ctx.root);
        // A store the CLI did not write may hold a raised count or an added epic: no use until a person writes it (B391).
        if (store.changed)
            throw storeChanged();
        const mandates = store.mandates;
        const subject = subjectOf(readBacklog(ctx.root), request);
        const outcome = authorizeMandate(mandates, {
            agent: agentEnvironment(), token: mandateToken(), decision: request.decision, ...subject.use,
        });
        if ('refusal' in outcome)
            throw refusal(outcome.refusal, request, outcome.target);
        const before = backlogBytes(ctx.root);
        outcome.mandate.left -= 1;
        writeMandates(ctx.root, mandates, [{ kind: 'use', id: outcome.mandate.id }]);
        try {
            return { value: request.change(outcome.mandate), mandate: outcome.mandate };
        }
        catch (error) {
            const after = backlogBytes(ctx.root);
            if (sameBytes(before, after))
                giveBack(ctx.root, mandates, outcome.mandate);
            else
                logStanding(ctx, request.event, subject.record, outcome.mandate, before !== null && after !== null);
            throw error;
        }
    }));
}
/**
 * A change that stands on disk although a later step failed: the use stays spent and is logged (D169). When
 * backlog.md cannot be read back, whether the change stands is unknown, and the record says so.
 */
function logStanding(ctx, event, record, mandate, known) {
    const why = known ? 'the change stands; a later step failed' : 'outcome unknown: backlog.md could not be read back';
    logUse(ctx, event, `${record.id} ${record.title} (${why})`, mandate);
}
