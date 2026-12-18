import { SdlcError } from '../core/errors.js';
import { agentLine } from './agent-text.js';
import { assertNoSubmodules, pinWorkspace, workspaceGit, } from './workspace-git.js';
import { shownPath, SnapshotRefused, workspaceSnapshot } from './snapshot.js';
/**
 * The workspace of an a2a executor, checked from the project's repository to be one of its linked worktrees, and
 * refused when its index holds a submodule (0.39.1 review round 1).
 */
export function resolveWorkspace(root, executor) {
    const pinned = pinWorkspace(root, executor.workspace ?? '');
    assertNoSubmodules(pinned);
    return { ...pinned, scratch: executor.scratch ?? [] };
}
/** Pathspecs that leave the executor's scratch folders out. */
export { scratchExcludes } from './snapshot.js';
/** Changed or untracked paths of the workspace outside its scratch folders, checked as at landing. */
export function dirtyPaths(workspace) {
    return workspaceSnapshot(workspace).map((entry) => shownPath(entry.path));
}
export function currentBranch(workspace) {
    const result = workspaceGit(workspace, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    return result.ok && result.stdout !== '' ? result.stdout : undefined;
}
/**
 * Refuse a workspace with changes outside scratch. `continueOn` (a resend with `--continue`) allows them only when
 * the workspace is still on a branch of the same task, i.e. the files are that task's failed attempt. A snapshot
 * refusal (a nested repository, an unprintable name, a symbolic link, a path that is not a regular file) is refused
 * as dirty with its reason, also with `--continue`.
 */
export function assertClean(workspace, continueOn) {
    let dirty;
    try {
        dirty = dirtyPaths(workspace);
    }
    catch (error) {
        if (!(error instanceof SnapshotRefused))
            throw error;
        dirty = [`${error.reason}: ${error.paths.join(', ')}`];
        throw new SdlcError('a2a_workspace_dirty', {
            key: 'error.a2a_workspace_dirty', params: { dir: workspace.dir, files: dirty.join(', ') },
        });
    }
    if (dirty.length === 0)
        return;
    if (continueOn !== undefined) {
        const prefix = `sdlc/${continueOn.change}/${continueOn.task}`;
        const branch = currentBranch(workspace) ?? '';
        const attempt = branch.startsWith(`${prefix}-`) && /^\d+$/.test(branch.slice(prefix.length + 1));
        if (branch === prefix || attempt)
            return;
    }
    throw new SdlcError('a2a_workspace_dirty', {
        key: 'error.a2a_workspace_dirty',
        params: { dir: workspace.dir, files: dirty.slice(0, 10).join(', ') + (dirty.length > 10 ? ', ...' : '') },
    });
}
/** Put the workspace on `branch` at `base`; refuse a branch that has commits the base does not. */
export function prepareBranch(workspace, branch, base) {
    const existing = workspaceGit(workspace, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    if (existing.ok && existing.stdout !== '') {
        const ahead = workspaceGit(workspace, ['rev-list', '--count', `${base}..${existing.stdout}`]);
        if (!ahead.ok || ahead.stdout !== '0') {
            throw new SdlcError('a2a_branch_exists', { key: 'error.a2a_branch_exists', params: { branch } });
        }
    }
    const switched = workspaceGit(workspace, ['switch', '--quiet', '--no-guess', '-C', branch, base]);
    if (!switched.ok) {
        throw new SdlcError('a2a_workspace_dirty', {
            key: 'error.a2a_workspace_dirty', params: { dir: workspace.dir, files: agentLine(switched.stderr, 300) },
        });
    }
}
