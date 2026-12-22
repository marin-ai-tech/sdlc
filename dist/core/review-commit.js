import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { NO_STAT_TRUST } from './fingerprint-index.js';
import { git, headCommit, worktreeFingerprint } from './git.js';
/** A full commit id: 40 hex digits for SHA-1 repositories, 64 for SHA-256 ones. Lower case only, as git prints. */
export const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** What the review binding leaves out: the verify fingerprint's excludes (`FINGERPRINT_EXCLUDES` in lifecycle.ts). */
export const REVIEW_EXCLUDES = ['openspec/'];
function tempIndex() {
    const tag = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return path.join(os.tmpdir(), `sdlc-review-index-${tag}`);
}
/**
 * The fingerprint the working tree would have if it held exactly `head`: the commit's tree without the excluded
 * paths, in the form `worktreeFingerprint` returns. Read into a throwaway index, so the real one is never touched.
 */
function headFingerprint(root, head) {
    const top = git(root, ['rev-parse', '--show-toplevel']);
    const prefix = git(root, ['rev-parse', '--show-prefix']);
    if (!top.ok || !prefix.ok)
        return undefined;
    const index = tempIndex();
    const env = { ...process.env, GIT_INDEX_FILE: index };
    const run = (args) => spawnSync('git', [...NO_STAT_TRUST, ...args], { cwd: top.stdout, env, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
    try {
        if (run(['read-tree', head]).status !== 0)
            return undefined;
        for (const excluded of REVIEW_EXCLUDES) {
            const removed = run(['--literal-pathspecs', 'rm', '-r', '--cached', '-q', '--ignore-unmatch', '--',
                `${prefix.stdout}${excluded}`]);
            if (removed.status !== 0)
                return undefined;
        }
        const tree = run(['write-tree']);
        return tree.status === 0 ? `git-tree:${tree.stdout.trim()}` : undefined;
    }
    finally {
        fs.rmSync(index, { force: true });
    }
}
/**
 * The commit a review decision is bound to: HEAD, when the content of every file outside openspec/ is the content
 * of HEAD and HEAD did not move while both were read. The working tree is read the way the verify fingerprint reads
 * it, so index flags (skip-worktree, assume-unchanged), a file monitor or cached stat data cannot hide an edit.
 * Otherwise undefined, and nothing is bound.
 */
export function cleanReviewHead(root) {
    const before = headCommit(root);
    if (!before || !FULL_SHA.test(before))
        return undefined;
    const disk = worktreeFingerprint(root, REVIEW_EXCLUDES);
    if (!disk || disk !== headFingerprint(root, before))
        return undefined;
    return headCommit(root) === before ? before : undefined;
}
