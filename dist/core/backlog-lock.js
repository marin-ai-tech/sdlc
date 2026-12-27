import { SdlcError } from './errors.js';
import { ensureLocalIgnore } from './local-ignore.js';
import { logFile } from './log-write.js';
import { acquireWriterLock } from './writer-lock.js';
/**
 * One writer lock over `openspec/backlog.md` (B385, D175): every command that changes the backlog reads, checks and
 * saves it while holding `openspec/.sdlc/backlog.lock`, so two additions with one source make one epic or item, no
 * id is given twice or lost, and a mandated use keeps the backlog still between its check and its change. The lock
 * is re-entrant within one process: a mandated use holds it and the backlog function it calls takes it again.
 */
const LOCK_WAIT_MS = 10_000;
const held = new Set();
const excluded = new Set();
/**
 * Keeps the lock out of git status, once per process and project. The exclude is tidiness, the lock is the check: a
 * project reached through a link from another git tree cannot update it (`local_ignore`) and still takes the lock,
 * as the mandates lock does.
 */
function excludeLock(root) {
    if (excluded.has(root))
        return;
    try {
        ensureLocalIgnore(root, ['backlog.lock', 'backlog.lock.writers/']);
    }
    catch (error) {
        if (!(error instanceof SdlcError) || error.code !== 'local_ignore')
            throw error;
    }
    excluded.add(root);
}
/** The backlog's save calls this: a write outside `withBacklogLock` is a defect, so it fails at once (review F5). */
export function assertBacklogLockHeld(root) {
    if (!held.has(logFile(root, 'backlog.lock')))
        throw new Error('backlog.md is written without the backlog lock');
}
/** Runs `action` while holding the backlog writer lock (`writer_locked` after 10 s), released whatever happens. */
export function withBacklogLock(root, action) {
    const lock = logFile(root, 'backlog.lock');
    if (held.has(lock))
        return action();
    excludeLock(root);
    const lease = acquireWriterLock(lock, LOCK_WAIT_MS);
    held.add(lock);
    try {
        return action();
    }
    finally {
        held.delete(lock);
        lease.release();
    }
}
