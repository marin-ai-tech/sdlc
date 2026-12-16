import * as fs from 'node:fs';
import * as path from 'node:path';
import { SdlcError } from '../core/errors.js';
import { agentLine, hasUnsafeText } from './agent-text.js';
import { invalidWorkspace, workspaceGit, type PinnedWorkspace } from './workspace-git.js';

/**
 * 0.39.1 review round 2: the changes of an A2A workspace, listed once for the send and for the landing. git only
 * lists them (pinned `status`); Node checks every listed path itself, so no git process walks into a folder the
 * agent wrote. A nested repository, an unprintable name, a symbolic link or a path that is not a regular file is
 * refused with the reason `a2a_result_refused` and the paths that broke the rule.
 */

export interface SnapshotWorkspace extends PinnedWorkspace {
  scratch: string[];
}

export interface SnapshotEntry {
  path: string;
  kind: 'deleted' | 'file';
}

/** A listed path that breaks the rule; `paths` names what broke it, already cleaned for display. */
export class SnapshotRefused extends SdlcError {
  constructor(readonly reason: string, readonly paths: string[]) {
    super('a2a_result_refused', { key: 'error.a2a_result_refused', params: { reason, paths: paths.join(', ') } });
  }
}

/** The longest path kept in a refusal. */
const PATH_LIMIT = 300;

/** A path as it may be shown or stored: cleaned of unsafe characters and bounded. */
export function shownPath(value: string): string {
  return agentLine(value, PATH_LIMIT);
}

/** Pathspecs that leave the executor's scratch folders out. */
export function scratchExcludes(workspace: SnapshotWorkspace): string[] {
  return workspace.scratch.map((entry) => `:(exclude,top)${entry}`);
}

interface Listed {
  path: string;
  untracked: boolean;
}

/** A part that is `.git`, or that Windows maps to `.git` (`GIT~1`, `.git` followed by dots or spaces). */
function isGitPart(part: string): boolean {
  const lower = part.toLowerCase();
  if (lower === '.git' || /^git~[0-9]+$/.test(lower)) return true;
  return /^\.git[. ]+$/.test(lower);
}

function isNested(entry: Listed): boolean {
  if (entry.untracked && entry.path.endsWith('/')) return true;
  return entry.path.split('/').some(isGitPart);
}

/**
 * One `--porcelain=v2 -z` entry. `1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>` (8 fields before the path),
 * `u ... <path>` (10 fields), `? <path>`. An entry of another kind is reported whole, as tracked (fail closed).
 */
function parseEntry(entry: string): Listed {
  if (entry.startsWith('? ')) return { path: entry.slice(2), untracked: true };
  if (entry.startsWith('! ')) return { path: entry.slice(2), untracked: false };
  const fields = entry.startsWith('1 ') ? 8 : entry.startsWith('u ') ? 10 : 0;
  if (fields === 0) return { path: entry, untracked: false };
  let at = 0;
  for (let i = 0; i < fields; i += 1) {
    at = entry.indexOf(' ', at) + 1;
    if (at === 0) return { path: entry, untracked: false };
  }
  return { path: entry.slice(at), untracked: false };
}

function listChanges(workspace: SnapshotWorkspace): Listed[] {
  const result = workspaceGit(workspace, ['status', '--porcelain=v2', '-z', '--untracked-files=all',
    '--ignore-submodules=all', '--no-show-stash', '--no-renames', '--', '.', ...scratchExcludes(workspace)]);
  if (!result.ok) invalidWorkspace(workspace.dir, 'git status failed');
  return result.stdout.split('\0')
    .filter((entry) => entry !== '' && !entry.startsWith('# '))
    .map(parseEntry);
}

function refuse(reason: string, paths: string[]): never {
  throw new SnapshotRefused(reason, paths.map(shownPath));
}

function lstatOrMissing(file: string, rel: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    return refuse('the file could not be read', [rel]);
  }
}

/** The kind of one listed path, checked with `lstat` and without following links. */
function kindOf(workspace: SnapshotWorkspace, entry: Listed): SnapshotEntry {
  const stat = lstatOrMissing(path.join(workspace.dir, entry.path), entry.path);
  if (stat === undefined) return { path: entry.path, kind: 'deleted' };
  if (stat.isSymbolicLink()) refuse('a symbolic link or submodule', [entry.path]);
  if (!stat.isFile()) refuse('not a regular file', [entry.path]);
  return { path: entry.path, kind: 'file' };
}

/**
 * The changed and untracked paths of the workspace outside its scratch folders, each checked in Node. Throws
 * `SnapshotRefused` for a nested repository, an unprintable name, a symbolic link or a non-regular file, and
 * `a2a_workspace_invalid` when git status fails.
 */
export function workspaceSnapshot(workspace: SnapshotWorkspace): SnapshotEntry[] {
  const listed = listChanges(workspace);
  const nested = listed.filter(isNested);
  if (nested.length > 0) refuse('nested repository', nested.map((entry) => entry.path));
  const unsafe = listed.filter((entry) => hasUnsafeText(entry.path));
  if (unsafe.length > 0) refuse('an unprintable file name', unsafe.map((entry) => entry.path));
  return listed.map((entry) => kindOf(workspace, entry));
}