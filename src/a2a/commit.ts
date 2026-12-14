import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import picomatch from 'picomatch';
import { SdlcError } from '../core/errors.js';
import { git } from '../core/git.js';
import { scratchExcludes, type Workspace } from './workspace.js';

/**
 * E30 wave 2: an A2A result becomes one commit that sdlc builds with git plumbing, so no hook runs and the commit
 * carries exactly the trailers written here. The changed paths come from git in the workspace, never from the
 * agent's verdict, and leave the executor's scratch folders out. A forbidden path, a symbolic link, a submodule,
 * a path under `.git` or outside the project, or an empty result is refused before anything is written.
 */

export interface ResultCommit {
  sha: string;
  files: string[];
}

export interface CommitInput {
  workspace: Workspace;
  /** The project's path inside the repository (`git rev-parse --show-prefix`), '' at the top. */
  prefix: string;
  base: string;
  branch: string;
  forbidden: string[];
  subject: string;
  trailers: Record<string, string>;
  author: { name: string; email: string };
}

/** A result refused at landing; `paths` names what broke the rule. */
export class ResultRefused extends SdlcError {
  constructor(readonly reason: string, readonly paths: string[]) {
    super('a2a_result_refused', { key: 'error.a2a_result_refused', params: { reason, paths: paths.join(', ') } });
  }
}

function run(dir: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const result = git(dir, args, env ? { env } : {});
  if (!result.ok) throw new ResultRefused(`git ${args[0]} failed`, []);
  return result.stdout;
}

interface Staged {
  path: string;
  mode: string;
}

/** `git diff --cached --raw -z`: `:<old> <new> <sha> <sha> <status>\0<path>\0` per entry. */
function stagedEntries(raw: string): Staged[] {
  const parts = raw.split('\0');
  const out: Staged[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i].replace(/^\s*:/, '').split(' ');
    if (meta.length < 5) continue;
    out.push({ path: parts[i + 1], mode: meta[1] });
  }
  return out;
}

function refusals(input: CommitInput, staged: Staged[]): ResultRefused | undefined {
  const isForbidden = picomatch(input.forbidden, { dot: true, nocase: true });
  const outside = staged.filter((entry) => !entry.path.startsWith(input.prefix)).map((entry) => entry.path);
  if (outside.length > 0) return new ResultRefused('outside the project', outside);
  const relative = (entry: Staged) => entry.path.slice(input.prefix.length);
  const gitPaths = staged.filter((entry) => entry.path.split('/').some((part) => part.toLowerCase() === '.git'));
  if (gitPaths.length > 0) return new ResultRefused('a path under .git', gitPaths.map((entry) => entry.path));
  const links = staged.filter((entry) => entry.mode === '120000' || entry.mode === '160000');
  if (links.length > 0) return new ResultRefused('a symbolic link or submodule', links.map((entry) => entry.path));
  const forbidden = staged.filter((entry) => isForbidden(relative(entry)));
  if (forbidden.length > 0) return new ResultRefused('a forbidden path', forbidden.map((entry) => entry.path));
  if (staged.length === 0) return new ResultRefused('nothing changed', []);
  return undefined;
}

function message(input: CommitInput): string[] {
  const trailers = Object.entries(input.trailers).map(([name, value]) => `${name}: ${value}`).join('\n');
  return ['-m', input.subject.replace(/\s+/g, ' ').slice(0, 200), '-m', trailers];
}

/** Build the result commit on `branch` with a compare-and-swap from `base`; the workspace index follows it. */
export function commitResult(input: CommitInput): ResultCommit {
  const dir = input.workspace.dir;
  const index = path.join(os.tmpdir(), `sdlc-a2a-${crypto.randomBytes(8).toString('hex')}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    run(dir, ['read-tree', input.base], env);
    run(dir, ['add', '-A', '--', '.', ...scratchExcludes(input.workspace)], env);
    const staged = stagedEntries(run(dir, ['diff', '--cached', '--raw', '-z', '--no-renames', input.base], env));
    const refused = refusals(input, staged);
    if (refused) throw refused;
    const tree = run(dir, ['write-tree'], env);
    const sha = run(dir, ['commit-tree', tree, '-p', input.base, ...message(input)], {
      ...env, GIT_AUTHOR_NAME: input.author.name, GIT_AUTHOR_EMAIL: input.author.email,
    });
    const moved = !git(dir, ['update-ref', `refs/heads/${input.branch}`, sha, input.base]).ok;
    if (moved) throw new ResultRefused('the task branch moved', [input.branch]);
    if (git(dir, ['symbolic-ref', '--quiet', 'HEAD']).stdout === `refs/heads/${input.branch}`) {
      run(dir, ['read-tree', 'HEAD']);
    }
    return { sha, files: staged.map((entry) => entry.path) };
  } finally {
    fs.rmSync(index, { force: true });
    fs.rmSync(`${index}.lock`, { force: true });
  }
}
