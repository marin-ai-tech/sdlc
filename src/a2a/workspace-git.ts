import * as fs from 'node:fs';
import * as path from 'node:path';
import { SdlcError } from '../core/errors.js';
import { isWithin } from '../core/fs-utils.js';
import { git, type GitResult } from '../core/git.js';

/**
 * 0.39.1: the git that sdlc runs for an A2A workspace is the project's own, found from the project's repository
 * without running git in the workspace, and every call is pinned to it. `<workspace>/.git` is a file the agent can
 * write, so git never discovers its repository or config from it.
 */

/** A workspace folder with the admin dir of its linked worktree, both found from the project's repository. */
export interface PinnedWorkspace {
  /** Absolute real path of the workspace folder. */
  dir: string;
  /** Absolute real path of the linked worktree's admin dir (`<common>/worktrees/<name>`). */
  gitDir: string;
}

export function invalidWorkspace(dir: string, reason: string): never {
  throw new SdlcError('a2a_workspace_invalid', { key: 'error.a2a_workspace_invalid', params: { dir, reason } });
}

function realOrUndefined(target: string): string | undefined {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return undefined;
  }
}

function commonDir(root: string): string | undefined {
  const result = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!result.ok || result.stdout === '') return undefined;
  return realOrUndefined(result.stdout);
}

/** Whether a `gitdir` file's content, absolute or relative to `base`, names `target` by real path. */
function namesPath(content: string, base: string, target: string): boolean {
  const named = content.trim();
  if (named === '') return false;
  return realOrUndefined(path.resolve(base, named)) === target;
}

/** The admin dirs under `<common>/worktrees` whose `gitdir` file names `<dir>/.git`. */
function adminDirsFor(common: string, dir: string): string[] {
  const worktrees = path.join(common, 'worktrees');
  const target = path.join(dir, '.git');
  let names: string[];
  try {
    names = fs.readdirSync(worktrees);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const admin = path.join(worktrees, name);
    let content: string;
    try {
      content = fs.readFileSync(path.join(admin, 'gitdir'), 'utf8');
    } catch {
      return [];
    }
    const real = realOrUndefined(admin);
    return real !== undefined && namesPath(content, admin, target) ? [real] : [];
  });
}

/** The workspace's own `.git` must be a regular file whose `gitdir:` line names the admin dir. */
function assertGitFile(dir: string, admin: string): void {
  const file = path.join(dir, '.git');
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return invalidWorkspace(dir, 'its .git is missing');
  }
  if (!stat.isFile()) invalidWorkspace(dir, 'its .git is not a regular file');
  const match = /^gitdir:[ \t]*(.+)$/m.exec(fs.readFileSync(file, 'utf8'));
  if (match === null || realOrUndefined(path.resolve(dir, match[1].trim())) !== admin) {
    invalidWorkspace(dir, 'its .git does not name its worktree in this repository');
  }
}

function assertNotCheckout(root: string, dir: string): void {
  const rootReal = realOrUndefined(root) ?? path.resolve(root);
  const top = git(root, ['rev-parse', '--path-format=absolute', '--show-toplevel']);
  const topReal = top.ok ? realOrUndefined(top.stdout) : undefined;
  if (dir === rootReal || dir === topReal) invalidWorkspace(dir, 'the project checkout itself');
  if (isWithin(rootReal, dir) || isWithin(dir, rootReal)) {
    invalidWorkspace(dir, 'it is inside the project or contains it');
  }
}

/**
 * The workspace folder and its admin dir, found from the project's common dir. Refuses with
 * `a2a_workspace_invalid` when the folder is missing, is or overlaps the project checkout, is not a linked
 * worktree registered in this repository, or its `.git` is not a regular file naming that worktree.
 */
export function pinWorkspace(root: string, declared: string): PinnedWorkspace {
  const resolved = path.resolve(root, declared);
  const dir = realOrUndefined(resolved);
  if (dir === undefined) return invalidWorkspace(resolved, 'missing');
  if (!fs.statSync(dir).isDirectory()) invalidWorkspace(dir, 'not a folder');
  assertNotCheckout(root, dir);
  const common = commonDir(root);
  if (common === undefined) invalidWorkspace(dir, 'the project is not a git repository');
  const admins = adminDirsFor(common, dir);
  if (admins.length !== 1) invalidWorkspace(dir, 'not a linked worktree of this repository');
  assertGitFile(dir, admins[0]);
  return { dir, gitDir: admins[0] };
}

/** Variables that name a commit author or committer; they do not redirect git to another repository. */
const IDENTITY = new Set(['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE']);

/**
 * The environment of a pinned call: `process.env` and the caller's `env` without any inherited `GIT_*` variable
 * (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_CONFIG_*`, ...), then `GIT_INDEX_FILE` only when the caller's
 * `env` sets it, the caller's identity variables, and `GIT_DIR` and `GIT_WORK_TREE` of the pinned workspace.
 */
function pinnedEnv(workspace: PinnedWorkspace, env: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries({ ...process.env, ...env })) {
    if (!name.toUpperCase().startsWith('GIT_')) merged[name] = value;
  }
  for (const [name, value] of Object.entries(env ?? {})) {
    if (IDENTITY.has(name.toUpperCase())) merged[name] = value;
  }
  if (env?.GIT_INDEX_FILE !== undefined) merged.GIT_INDEX_FILE = env.GIT_INDEX_FILE;
  merged.GIT_DIR = workspace.gitDir;
  merged.GIT_WORK_TREE = workspace.dir;
  return merged;
}

/** Whether a `ls-files --stage -z` or `ls-tree -r -z` listing holds a gitlink (mode 160000). */
function hasGitlink(listing: string): boolean {
  return listing.split('\0').some((entry) => entry.startsWith('160000 '));
}

const SUBMODULE = 'it has a submodule, which A2A workspaces do not support';

/**
 * 0.39.1 review round 1: `git status` and `git add` start a child git inside each populated submodule, and that git
 * reads its repository and config from `<workspace>/<sub>/.git`, which the agent writes. A workspace whose index
 * holds a submodule is refused. `ls-files` starts no child git.
 */
export function assertNoSubmodules(workspace: PinnedWorkspace): void {
  const listed = workspaceGit(workspace, ['ls-files', '--stage', '-z']);
  if (!listed.ok) invalidWorkspace(workspace.dir, 'git ls-files failed');
  if (hasGitlink(listed.stdout)) invalidWorkspace(workspace.dir, SUBMODULE);
}

/**
 * Refuse with `a2a_workspace_invalid`, naming submodules, when the tree of `base` holds a submodule, before the
 * workspace is switched to it or read into a temporary index. `ls-tree` reads only objects and starts no child git.
 */
export function assertBaseWithoutSubmodules(workspace: PinnedWorkspace, base: string): void {
  const listed = workspaceGit(workspace, ['ls-tree', '-r', '-z', base]);
  if (!listed.ok) invalidWorkspace(workspace.dir, 'git ls-tree failed for the base');
  if (hasGitlink(listed.stdout)) {
    invalidWorkspace(workspace.dir, 'its base has a submodule, which A2A workspaces do not support');
  }
}

/**
 * Run git for a workspace pinned to its admin dir: git reads the repository from `GIT_DIR`, the files from
 * `GIT_WORK_TREE`, runs no fsmonitor, no hooks and recurses into no submodule. Inherited `GIT_*` variables are
 * dropped; a caller's `GIT_INDEX_FILE` is kept.
 */
export function workspaceGit(workspace: PinnedWorkspace, args: string[], env?: NodeJS.ProcessEnv,
  input?: Buffer): GitResult {
  const noHooks = path.join(workspace.gitDir, 'sdlc-no-hooks');
  const pinned = ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${noHooks}`, '-c', 'submodule.recurse=false',
    ...args];
  return git(workspace.dir, pinned, { env: pinnedEnv(workspace, env), input });
}
