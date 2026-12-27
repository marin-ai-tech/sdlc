import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isPlainRef } from './base-ref.js';
import { addEveryFile, clearIndexFlags, NO_STAT_TRUST, seedFingerprintIndex } from './fingerprint-index.js';
import { SdlcError } from './errors.js';
import {
  GUARDED_KEYS, parseScoped, parseUnscoped, PINNED, placeGuard, readsSettingsOnly, repositoryGuard, SETTINGS_PINNED,
  withDiffFlags, type ScopedEntry,
} from './git-settings.js';

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export interface GitOptions {
  /** Environment of the git process; the current environment when omitted. */
  env?: NodeJS.ProcessEnv;
  /** Bytes or text written to git's standard input (e.g. `hash-object --stdin`). */
  input?: string | Buffer;
  /**
   * Runs git with the repository's own settings: hooks, filters and the file monitor as configured. Only for the
   * history a person writes with `sdlc init` and `sdlc layout` (`requireGit`, layout-convert.ts), never on a
   * decision path (B395).
   */
  repoSettings?: boolean;
}

const MAX_BUFFER = 64 * 1024 * 1024;
const guards = new Map<string, string[]>();
const listings = new Map<string, ScopedEntry[]>();
const nestedScans = new Map<string, string[]>();

/** Nested repositories (gitlinks) whose settings are read, at most, before the run is refused. */
const MAX_NESTED = 64;

function runQuiet(cwd: string, args: string[], env: NodeJS.ProcessEnv | undefined): SpawnSyncReturns<string> {
  return spawnSync('git', [...SETTINGS_PINNED, ...args], { cwd, env, encoding: 'utf-8', maxBuffer: MAX_BUFFER,
    timeout: 60_000 });
}

const answered = (run: SpawnSyncReturns<string>) => !run.error && run.signal === null
  && (run.status === 0 || run.status === 1);

/**
 * Variables that tie git to one repository. git drops them before it runs git inside a nested repository, and so
 * does the listing of a nested repository here.
 */
const REPOSITORY_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX', 'GIT_IMPLICIT_WORK_TREE', 'GIT_SHALLOW_FILE'];

function nestedEnv(env: NodeJS.ProcessEnv | undefined): NodeJS.ProcessEnv {
  const vars = { ...(env ?? process.env) };
  for (const name of REPOSITORY_VARS) delete vars[name];
  return vars;
}

/**
 * Filter drivers, signature programs and git-lfs settings of the folder's repository, listed once per folder and
 * git dir in a process: the index does not change them. A git that cannot show scopes (before 2.26) counts every
 * one as the repository's. A listing that fails refuses the run (review F4).
 */
function listedSettings(cwd: string, env: NodeJS.ProcessEnv | undefined): ScopedEntry[] {
  const key = [realDir(cwd), (env ?? process.env).GIT_DIR ?? ''].join('\0');
  const known = listings.get(key);
  if (known) return known;
  const scoped = runQuiet(cwd, ['config', '-z', '--show-scope', '--get-regexp', GUARDED_KEYS], env);
  const plain = answered(scoped) ? undefined : runQuiet(cwd, ['config', '-z', '--get-regexp', GUARDED_KEYS], env);
  if (plain && !answered(plain)) throw new SdlcError('unsafe_git_settings', { key: 'error.unsafe_git_settings',
    params: { detail: 'git could not list them' } });
  const entries = plain ? parseUnscoped(plain.stdout ?? '') : parseScoped(scoped.stdout ?? '');
  listings.set(key, entries);
  return entries;
}

/**
 * The folder as the disk names it, for the guard's keys only. The native form also expands a Windows 8.3 short name
 * (RUNNER~1), as git does when it prints a folder: otherwise one repository was two keys and listed twice. It also
 * resolves a subst or mapped drive to its target, so the drive as given stays in the key: a git that looks for the
 * repository from the drive as given may find another one, and is then listed on its own.
 */
function realDir(dir: string): string {
  const given = path.resolve(dir);
  const drive = path.parse(given).root.toLowerCase();
  try {
    return `${drive}\0${fs.realpathSync.native(dir)}`;
  } catch {
    return `${drive}\0${given}`;
  }
}

/**
 * The populated nested repositories of the repository's own index, nested ones included. git status runs git inside
 * each, and that git reads the nested repository's own config; the `-c` settings reach it (review F2). Paths come
 * relative to the folder listed, so no second git call names the top.
 *
 * A temporary index (GIT_INDEX_FILE) is not listed: every command sdlc runs on one (add, ls-files, rm --cached,
 * read-tree, update-index, write-tree, commit-tree, diff --cached, diff-tree) works on the index and trees and never
 * runs git inside a nested repository, and listing each new one cost a git process per fingerprint (Windows suite on
 * 1b18e894). A gitlink that only a temporary index holds therefore keeps its repository's drivers.
 */
function nestedRepositories(cwd: string, env: NodeJS.ProcessEnv | undefined): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const visit = (dir: string, links: string[]) => {
    seen.add(realDir(dir));
    for (const nested of links) {
      // A folder git does not take as a repository of its own lists the outer one again: seen, so no loop.
      if (seen.has(realDir(nested))) continue;
      if (found.length >= MAX_NESTED) unsafeNested();
      found.push(nested);
      visit(nested, nestedLinks(nested, env));
    }
  };
  const own = { ...(env ?? process.env) };
  delete own.GIT_INDEX_FILE;
  visit(cwd, gitlinks(cwd, own));
  return found;
}

/** The gitlinks of a nested repository, read once per process: the outer index does not change them. */
function nestedLinks(dir: string, env: NodeJS.ProcessEnv | undefined): string[] {
  const key = realDir(dir);
  const known = nestedScans.get(key);
  if (known) return known;
  const links = gitlinks(dir, nestedEnv(env));
  nestedScans.set(key, links);
  return links;
}

/** Populated gitlinks of the folder's index, as absolute paths. */
function gitlinks(dir: string, env: NodeJS.ProcessEnv | undefined): string[] {
  const staged = runQuiet(dir, ['ls-files', '--stage', '-z', ':/'], env);
  if (staged.status !== 0) return [];
  return (staged.stdout ?? '').split('\0').filter((record) => record.startsWith('160000 '))
    .map((record) => path.resolve(dir, record.slice(record.indexOf('\t') + 1)))
    .filter((nested) => fs.existsSync(path.join(nested, '.git')));
}

function unsafeNested(): never {
  throw new SdlcError('unsafe_git_settings', { key: 'error.unsafe_git_settings',
    params: { detail: `more than ${MAX_NESTED} nested repositories` } });
}

/**
 * The guard settings (src/core/git-settings.ts) of the folder's repository and its nested repositories, listed once
 * per folder and git dir in a process. A folder that does not exist gets the pinned settings only.
 */
function guardFor(cwd: string, env: NodeJS.ProcessEnv | undefined): string[] {
  const vars = env ?? process.env;
  const key = [realDir(cwd), vars.GIT_DIR ?? ''].join('\0');
  const known = guards.get(key);
  if (known) return known;
  if (!fs.existsSync(cwd)) return PINNED;
  const nested = nestedRepositories(cwd, env).map((dir) => listedSettings(dir, nestedEnv(env)));
  const guard = [...PINNED, ...repositoryGuard([listedSettings(cwd, env), ...nested].flat())];
  guards.set(key, guard);
  return guard;
}

/** The arguments git runs with: the guard right before the subcommand, the diff flags after it (B395). */
function guardedArgs(cwd: string, args: string[], options: GitOptions): string[] {
  if (options.repoSettings) return args;
  if (readsSettingsOnly(args)) return placeGuard(args, SETTINGS_PINNED);
  return placeGuard(withDiffFlags(args), guardFor(cwd, options.env));
}

export interface SpawnGitOptions extends GitOptions {
  maxBuffer?: number;
  /** Milliseconds before the process is killed. */
  timeout?: number;
  /**
   * Hides the console window on Windows. Off by default: it costs about 20 ms per git process there, and a CLI
   * command starts dozens (Windows suite on 1b18e894).
   */
  windowsHide?: boolean;
}

function processOptions(cwd: string, options: SpawnGitOptions) {
  return { cwd, env: options.env, input: options.input, maxBuffer: options.maxBuffer ?? MAX_BUFFER,
    timeout: options.timeout, windowsHide: options.windowsHide === true };
}

/** Runs git through the guard and returns the raw process result as text; the one place sdlc starts git. */
export function spawnGit(cwd: string, args: string[], options: SpawnGitOptions = {}): SpawnSyncReturns<string> {
  return spawnSync('git', guardedArgs(cwd, args, options), { ...processOptions(cwd, options), encoding: 'utf-8' });
}

/** As `spawnGit`, with the output as bytes. */
export function spawnGitBytes(cwd: string, args: string[], options: SpawnGitOptions = {}): SpawnSyncReturns<Buffer> {
  return spawnSync('git', guardedArgs(cwd, args, options), processOptions(cwd, options));
}

export function git(cwd: string, args: string[], options: GitOptions = {}): GitResult {
  const result = spawnGit(cwd, args, options);
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  };
}

export function isGitRepo(cwd: string): boolean {
  return git(cwd, ['rev-parse', '--is-inside-work-tree']).stdout === 'true';
}

export function headCommit(cwd: string): string | undefined {
  const r = git(cwd, ['rev-parse', 'HEAD']);
  return r.ok ? r.stdout : undefined;
}

/**
 * Whether tracked or untracked files outside the given paths are modified.
 * `excludePaths` are pathspecs (e.g. `openspec/`) whose edits do not make
 * verification evidence stale - writing verification.md must not invalidate
 * the verification it records.
 */
export function isDirty(cwd: string, excludePaths: string[] = []): boolean {
  const args = ['status', '--porcelain', '--', '.', ...excludePaths.map((p) => `:(exclude)${p}`)];
  const r = git(cwd, args);
  return r.ok ? r.stdout.length > 0 : false;
}

/**
 * Whether the working tree has changes that are not committed: modified, staged or untracked (not ignored) files
 * outside `excludePaths`, in one `git status` call. Untracked files count whatever `status.showUntrackedFiles` says.
 * Not a repository (or git failing) = `false`, as for `isDirty`.
 */
export function hasUncommittedChanges(cwd: string, excludePaths: string[] = []): boolean {
  const pathspec = ['.', ...excludePaths.map((p) => `:(exclude)${p}`)];
  const r = git(cwd, ['status', '--porcelain', '--untracked-files=normal', '--', ...pathspec]);
  return r.ok && r.stdout.length > 0;
}

/**
 * Content fingerprint of the working tree: the git tree id of every tracked
 * and untracked (non-ignored) file as it is on disk, excluding `excludePaths`.
 *
 * It depends only on file contents, never on commit state, so committing
 * verified code does not make the verification stale, while any content
 * change does. Computed in a throwaway index seeded from the real one, which
 * keeps tracked ignored files and file modes; git reads the content of every
 * file and trusts no stat cache or index flag (B326, fingerprint-index.ts).
 */
export function worktreeFingerprint(cwd: string, excludePaths: string[] = []): string | undefined {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return undefined;
  const prefix = git(cwd, ['rev-parse', '--show-prefix']);
  if (!prefix.ok) return undefined;
  let indexPath = git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  if (!indexPath.ok) {
    // git < 2.31 has no --path-format; --git-path is then relative to cwd.
    const rel = git(cwd, ['rev-parse', '--git-path', 'index']);
    if (!rel.ok || !rel.stdout) return undefined;
    indexPath = { ...rel, stdout: path.resolve(cwd, rel.stdout) };
  }
  if (!indexPath.stdout) return undefined;
  const tmpIndex = path.join(os.tmpdir(), `sdlc-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    if (!seedFingerprintIndex(indexPath.stdout, tmpIndex)) return undefined;
    const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    const run = (args: string[], input?: string) => spawnGit(top.stdout, [...NO_STAT_TRUST, ...args], { env, input });
    if (!clearIndexFlags(run, top.stdout, tmpIndex)) return undefined;
    if (!addEveryFile(run, top.stdout)) return undefined;
    for (const p of excludePaths) {
      const excluded = `${prefix.stdout}${p}`;
      if (run(['--literal-pathspecs', 'rm', '-r', '--cached', '-q', '--ignore-unmatch', '--', excluded])
        .status !== 0) return undefined;
    }
    const tree = run(['write-tree']);
    if (tree.status !== 0) return undefined;
    return `git-tree:${(tree.stdout ?? '').trim()}`;
  } catch {
    return undefined;
  } finally {
    try {
      fs.rmSync(tmpIndex, { force: true });
    } catch {
      // best effort
    }
  }
}

export interface GitIdentity {
  name?: string;
  email?: string;
}

export function gitIdentity(cwd: string): GitIdentity {
  const name = git(cwd, ['config', 'user.name']);
  const email = git(cwd, ['config', 'user.email']);
  return {
    ...(name.ok && name.stdout ? { name: name.stdout } : {}),
    ...(email.ok && email.stdout ? { email: email.stdout } : {}),
  };
}

export function formatIdentity(id: GitIdentity): string | undefined {
  if (id.name && id.email) return `${id.name} <${id.email}>`;
  return id.name ?? id.email;
}

export interface CommitInfo {
  sha: string;
  author: string;
  email: string;
  date: string;
  subject: string;
}

/** Commits that touched any of the given paths, oldest first. */
export function commitsTouching(cwd: string, paths: string[]): CommitInfo[] {
  const r = git(cwd, ['log', '--reverse', '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s', '--', ...paths]);
  if (!r.ok || !r.stdout) return [];
  return r.stdout.split('\n').map((line) => {
    const [sha, author, email, date, subject] = line.split('\x1f');
    return { sha, author, email, date, subject };
  });
}

/**
 * Default branch guess for review diffs: origin/HEAD -> main -> master. An origin/HEAD that is not a plain ref
 * (it would read as an option, or carries text a plain ref may not) is not a guess (B249, review round 2 F1).
 */
export function defaultBaseRef(cwd: string): string | undefined {
  const originHead = git(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead.ok && originHead.stdout && isPlainRef(originHead.stdout)) return originHead.stdout;
  for (const candidate of ['main', 'master', 'origin/main', 'origin/master']) {
    if (git(cwd, ['rev-parse', '--verify', '--quiet', candidate]).ok) return candidate;
  }
  return undefined;
}
