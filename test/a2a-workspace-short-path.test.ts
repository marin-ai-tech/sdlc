import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { resolveWorkspace } from '../src/a2a/workspace.js';
import type { Executor } from '../src/core/executors.js';
import { git, initGitRepo, tempDir, write } from './helpers.js';

// 0.39.0 GitHub CI: the Windows runner's temporary folder is C:\Users\RUNNER~1\..., a short 8.3 alias. The A2A
// workspace check compared that spelling with the long path Git prints, so every A2A send was refused there, and a
// short project root let the long spelling of the project checkout pass as its own workspace.

function windowsShortPath(dir: string): string {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0',
    'powershell.exe');
  const command = "$ErrorActionPreference='Stop'; (New-Object -ComObject Scripting.FileSystemObject)"
    + '.GetFolder($env:SDLC_SHORT_PATH).ShortPath';
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, SDLC_SHORT_PATH: dir }, encoding: 'utf8', timeout: 10000,
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function project() {
  const root = tempDir('sdlc-a2a-short-project-');
  initGitRepo(root);
  write(path.join(root, 'README.md'), 'project\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'baseline']);
  const ws = `${root}-workspace`;
  git(root, ['worktree', 'add', '-q', '--detach', ws, 'HEAD']);
  return { root, ws, shortRoot: windowsShortPath(root), shortWs: windowsShortPath(ws) };
}

const executor = (workspace: string) => ({ workspace }) as Executor;
const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

describe.runIf(process.platform === 'win32')('A2A workspace through a Windows short path', () => {
  it('S1 a worktree named by its short path is accepted as its long real path', ({ skip }) => {
    const p = project();
    if (same(p.shortWs, p.ws)) skip('No real Windows 8.3 alias on this volume');
    const workspace = resolveWorkspace(p.root, executor(p.shortWs));
    expect(workspace.dir.toLowerCase()).toBe(fs.realpathSync.native(p.ws).toLowerCase());
  });

  it('S2 a short project root and a short worktree path are accepted, as on the CI runner', ({ skip }) => {
    const p = project();
    if (same(p.shortRoot, p.root)) skip('No real Windows 8.3 alias on this volume');
    const workspace = resolveWorkspace(p.shortRoot, executor(p.shortWs));
    expect(workspace.dir.toLowerCase()).toBe(fs.realpathSync.native(p.ws).toLowerCase());
  });

  it('S3 negative: the long path of the project checkout is refused when the root is short', ({ skip }) => {
    const p = project();
    if (same(p.shortRoot, p.root)) skip('No real Windows 8.3 alias on this volume');
    expect(() => resolveWorkspace(p.shortRoot, executor(p.root))).toThrow(/project checkout itself/);
    expect(() => resolveWorkspace(p.root, executor(p.shortRoot))).toThrow(/project checkout itself/);
  });
});
