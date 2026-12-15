import * as fs from 'node:fs';
import * as path from 'node:path';
import { SdlcError } from '../core/errors.js';
import type { Executor } from '../core/executors.js';
import { git } from '../core/git.js';

/**
 * E30 wave 2: the executor's workspace is a git worktree of the project's own repository, declared by a person in
 * executors.yaml. sdlc only reads its status and moves it to the task branch with `git switch -C`; it never runs
 * reset, clean or stash there, so files a person or an earlier attempt left are never overwritten.
 */

export interface Workspace {
  /** Absolute real path. */
  dir: string;
  scratch: string[];
}

function invalidWorkspace(dir: string, reason: string): never {
  throw new SdlcError('a2a_workspace_invalid', { key: 'error.a2a_workspace_invalid', params: { dir, reason } });
}

function commonDir(cwd: string): string | undefined {
  const result = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!result.ok || result.stdout === '') return undefined;
  try {
    return fs.realpathSync.native(result.stdout);
  } catch {
    return undefined;
  }
}

/** The workspace of an a2a executor, checked to be another worktree of the project's repository. */
export function resolveWorkspace(root: string, executor: Executor): Workspace {
  const declared = path.resolve(root, executor.workspace ?? '');
  let dir: string;
  try {
    dir = fs.realpathSync.native(declared);
  } catch {
    return invalidWorkspace(declared, 'missing');
  }
  if (dir === fs.realpathSync.native(root)) invalidWorkspace(dir, 'the project checkout itself');
  const own = commonDir(root);
  if (own === undefined || commonDir(dir) !== own) invalidWorkspace(dir, 'not a worktree of this repository');
  const top = git(dir, ['rev-parse', '--show-toplevel']);
  if (!top.ok || fs.realpathSync.native(top.stdout) !== dir) invalidWorkspace(dir, 'not the top of a worktree');
  return { dir, scratch: executor.scratch ?? [] };
}

/** Pathspecs that leave the executor's scratch folders out. */
export function scratchExcludes(workspace: Workspace): string[] {
  return workspace.scratch.map((entry) => `:(exclude,top)${entry}`);
}

/** Changed or untracked paths of the workspace outside its scratch folders. */
export function dirtyPaths(workspace: Workspace): string[] {
  const result = git(workspace.dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames',
    '--', '.', ...scratchExcludes(workspace)]);
  if (!result.ok) invalidWorkspace(workspace.dir, 'git status failed');
  return result.stdout.split('\0').filter((entry) => entry.length > 3).map((entry) => entry.slice(3));
}

export function currentBranch(workspace: Workspace): string | undefined {
  const result = git(workspace.dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return result.ok && result.stdout !== '' ? result.stdout : undefined;
}

/**
 * Refuse a workspace with changes outside scratch. `continueOn` (a resend with `--continue`) allows them only when
 * the workspace is still on a branch of the same task, i.e. the files are that task's failed attempt.
 */
export function assertClean(workspace: Workspace, continueOn?: { change: string; task: string }): void {
  const dirty = dirtyPaths(workspace);
  if (dirty.length === 0) return;
  if (continueOn !== undefined) {
    const prefix = `sdlc/${continueOn.change}/${continueOn.task}`;
    const branch = currentBranch(workspace) ?? '';
    const attempt = branch.startsWith(`${prefix}-`) && /^\d+$/.test(branch.slice(prefix.length + 1));
    if (branch === prefix || attempt) return;
  }
  throw new SdlcError('a2a_workspace_dirty', {
    key: 'error.a2a_workspace_dirty',
    params: { dir: workspace.dir, files: dirty.slice(0, 10).join(', ') + (dirty.length > 10 ? ', ...' : '') },
  });
}

/** Put the workspace on `branch` at `base`; refuse a branch that has commits the base does not. */
export function prepareBranch(workspace: Workspace, branch: string, base: string): void {
  const existing = git(workspace.dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  if (existing.ok && existing.stdout !== '') {
    const ahead = git(workspace.dir, ['rev-list', '--count', `${base}..${existing.stdout}`]);
    if (!ahead.ok || ahead.stdout !== '0') {
      throw new SdlcError('a2a_branch_exists', { key: 'error.a2a_branch_exists', params: { branch } });
    }
  }
  const switched = git(workspace.dir, ['switch', '--quiet', '--no-guess', '-C', branch, base]);
  if (!switched.ok) {
    throw new SdlcError('a2a_workspace_dirty', {
      key: 'error.a2a_workspace_dirty', params: { dir: workspace.dir, files: switched.stderr.slice(0, 300) },
    });
  }
}
