import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { spawnGit } from '../src/core/git.js';
import { git, initGitRepo, tempDir, write } from './helpers.js';

/**
 * B395 defect (full Windows run on 43f1641d, TEMP as the GitHub runner's short RUNNER~1): the git guard keyed a
 * repository by a real path that kept a Windows 8.3 short name, while git names the same folder by its long name,
 * so one repository and its nested one were listed twice per command. Oracle: the guard's contract in
 * src/core/git.ts (one listing per real folder and GIT_DIR in a process), counted from git's own trace.
 */

function windowsShortPath(dir: string): string {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0',
    'powershell.exe');
  const command = "$ErrorActionPreference='Stop'; (New-Object -ComObject Scripting.FileSystemObject)"
    + '.GetFolder($env:SDLC_B395_PATH).ShortPath';
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, SDLC_B395_PATH: dir }, encoding: 'utf8', timeout: 10000,
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

/** A repository with a committed nested repository, in a folder whose name has an 8.3 alias. */
function repositoryWithNested(prefix: string): string {
  const root = fs.realpathSync.native(tempDir(prefix));
  initGitRepo(root);
  const nested = path.join(root, 'vendor/nested-repository');
  fs.mkdirSync(nested, { recursive: true });
  initGitRepo(nested);
  write(path.join(nested, 'n.txt'), 'nested\n');
  git(nested, ['add', '-A']);
  git(nested, ['commit', '-q', '-m', 'nested']);
  write(path.join(root, 'a.txt'), 'top\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'top']);
  return root;
}

/** git status through the guard, killed after a minute: a git that hangs fails the case instead of the run. */
function status(cwd: string, env: NodeJS.ProcessEnv): void {
  const run = spawnGit(cwd, ['status', '--porcelain'], { env, timeout: 60000 });
  expect(run.status, `${run.stderr ?? ''}${run.error?.message ?? ''}`).toBe(0);
}

function traced(trace: string): string[] {
  if (!fs.existsSync(trace)) return [];
  return fs.readFileSync(trace, 'utf8').split('\n').filter((line) => line.includes('"event":"start"'))
    .map((line) => (JSON.parse(line) as { argv: string[] }).argv.join(' '));
}

describe.runIf(process.platform === 'win32')('B395: the git guard through a Windows short path', () => {
  it('lists a repository and its nested one once, whether the folder is named by its short or long name', ({ skip }) => {
    const long = repositoryWithNested('sdlc-decision-short-path-');
    const short = windowsShortPath(long);
    if (path.resolve(short).toLowerCase() === path.resolve(long).toLowerCase()) {
      skip('No real Windows 8.3 alias on this volume; a separate short-name run is required');
    }
    const trace = path.join(tempDir('sdlc-decision-short-trace-'), 'trace.jsonl');
    const env = { ...process.env, GIT_TRACE2_EVENT: trace };
    for (const cwd of [short, long, short]) status(cwd, env);
    const started = traced(trace);
    expect(started.filter((argv) => argv.includes('--show-scope')), started.join('\n')).toHaveLength(2);
    expect(started.filter((argv) => argv.includes('ls-files --stage')), started.join('\n')).toHaveLength(2);

    // Negative: another repository is not taken for the first one; it is listed with its nested one.
    const other = repositoryWithNested('sdlc-decision-short-other-');
    status(windowsShortPath(other), env);
    const after = traced(trace);
    expect(after.filter((argv) => argv.includes('--show-scope')), after.join('\n')).toHaveLength(4);
  }, 120000);
});
