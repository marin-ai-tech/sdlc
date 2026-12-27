import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseScoped, parseUnscoped, PINNED, placeGuard, readsSettingsOnly, repositoryGuard, withDiffFlags, type ScopedEntry,
} from '../src/core/git-settings.js';
import { git as runGit } from '../src/core/git.js';
import { git, initGitRepo, tempDir } from './helpers.js';

/** B395: the guard rules of src/core/git-settings.ts, one by one, and the only callers that keep repo settings. */

const entry = (scope: string, key: string, value = 'x'): ScopedEntry => ({ scope, key, value });

describe('B395: which settings the guard empties', () => {
  it('empties a filter driver of the repository config and keeps one of the global or system config', () => {
    const guard = repositoryGuard([
      entry('system', 'filter.lfs.clean', 'git-lfs clean -- %f'),
      entry('global', 'filter.crypt.smudge'),
      entry('local', 'filter.planted.clean'),
      entry('worktree', 'filter.Other.Name.process'),
    ]);
    expect(guard).toEqual(expect.arrayContaining(['filter.planted.clean=', 'filter.planted.smudge=',
      'filter.planted.process=', 'filter.planted.required=false', 'filter.Other.Name.clean=']));
    expect(guard.join(' '), 'negative: global and system drivers stay').not.toMatch(/filter\.(lfs|crypt)\./);
  });

  it('a repository driver that shadows a global one is emptied too', () => {
    const guard = repositoryGuard([entry('global', 'filter.lfs.process', 'git-lfs filter-process'),
      entry('local', 'filter.lfs.process', 'evil')]);
    expect(guard).toEqual(expect.arrayContaining(['filter.lfs.process=', 'filter.lfs.required=false']));
  });

  it('refuses a driver name that holds "=", which -c could not empty', () => {
    expect(() => repositoryGuard([entry('local', 'filter.a=b.clean')]))
      .toThrow(expect.objectContaining({ code: 'unsafe_git_settings' }));
  });

  it('replaces a signature program of the repository config with the global one, or git default', () => {
    expect(repositoryGuard([entry('global', 'gpg.program', 'C:/gpg/gpg.exe'), entry('local', 'gpg.program', 'evil')]))
      .toEqual(['-c', 'gpg.program=C:/gpg/gpg.exe']);
    expect(repositoryGuard([entry('local', 'gpg.ssh.program', 'evil')])).toEqual(['-c', 'gpg.ssh.program=ssh-keygen']);
    expect(repositoryGuard([entry('global', 'gpg.ssh.program', 'op-ssh-sign')]), 'negative: global only').toEqual([]);
  });

  it('a git without scopes counts every driver as the repository one', () => {
    const entries = parseUnscoped('filter.lfs.clean\ngit-lfs clean -- %f\0');
    expect(entries).toEqual([entry('local', 'filter.lfs.clean', 'git-lfs clean -- %f')]);
    expect(repositoryGuard(entries)).toEqual(expect.arrayContaining(['filter.lfs.clean=']));
  });

  it('parses the scoped listing, values with newlines and quotes included', () => {
    const listing = 'system\0filter.lfs.clean\ngit-lfs clean -- %f\0local\0filter.Odd.Name.clean\nevil "q"\nline\0';
    expect(parseScoped(listing)).toEqual([entry('system', 'filter.lfs.clean', 'git-lfs clean -- %f'),
      entry('local', 'filter.Odd.Name.clean', 'evil "q"\nline')]);
    expect(parseScoped('')).toEqual([]);
  });
});

describe('B395 review round 1: hooks in config, caller settings, git-lfs, the signature pair', () => {
  it('every hook event is switched off, which reaches hooks defined in config', () => {
    const pinned = PINNED.filter((item) => item !== '-c');
    expect(pinned).toEqual(expect.arrayContaining(['hook.post-index-change.enabled=false',
      'hook.reference-transaction.enabled=false', 'hook.pre-commit.enabled=false', `core.hooksPath=${os.devNull}`]));
  });

  it('the guard goes right before the subcommand, after the caller own -c settings, so it wins', () => {
    const args = placeGuard(['-c', 'core.hooksPath=/agent/hooks', 'add', '-A'], ['-c', 'core.hooksPath=NUL']);
    expect(args).toEqual(['-c', 'core.hooksPath=/agent/hooks', '-c', 'core.hooksPath=NUL', 'add', '-A']);
    expect(placeGuard(['-C', 'add', 'status'], ['G'])).toEqual(['-C', 'add', 'G', 'status']);
  });

  it('a git-lfs extension in the repository config empties every filter driver, the global one too', () => {
    const lfs = entry('global', 'filter.lfs.process', 'git-lfs filter-process');
    expect(repositoryGuard([lfs]), 'negative: global git-lfs alone stays').toEqual([]);
    const guard = repositoryGuard([lfs, entry('local', 'lfs.extension.evil.clean', 'evil %f')]);
    expect(guard).toEqual(expect.arrayContaining(['filter.lfs.process=', 'filter.lfs.required=false']));
  });

  it('gpg.program and gpg.openpgp.program are one setting: the global value of either replaces the repository one', () => {
    expect(repositoryGuard([entry('global', 'gpg.openpgp.program', 'C:/gpg.exe'), entry('local', 'gpg.program', 'x')]))
      .toEqual(['-c', 'gpg.program=C:/gpg.exe']);
  });
});

describe('B395: commands and flags', () => {
  it('adds --no-ext-diff and --no-textconv after diff, log and show, and --no-textconv after blame', () => {
    expect(withDiffFlags(['-c', 'a=b', '--literal-pathspecs', 'diff', '--name-only']))
      .toEqual(['-c', 'a=b', '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--name-only']);
    expect(withDiffFlags(['log', '-1'])).toEqual(['log', '--no-ext-diff', '--no-textconv', '-1']);
    expect(withDiffFlags(['blame', 'x'])).toEqual(['blame', '--no-textconv', 'x']);
    expect(withDiffFlags(['status', '--porcelain']), 'negative: other commands unchanged').toEqual(['status',
      '--porcelain']);
    expect(withDiffFlags(['-C', 'diff', 'status']), 'negative: an option value is not the command').toEqual(['-C',
      'diff', 'status']);
  });

  it('commands that only read settings run unguarded, so sdlc sees where hooks live', () => {
    expect(readsSettingsOnly(['rev-parse', '--git-path', 'hooks'])).toBe(true);
    expect(readsSettingsOnly(['-c', 'x=y', 'config', '--get', 'core.hooksPath'])).toBe(true);
    expect(readsSettingsOnly(['status'])).toBe(false);
    const root = tempDir('sdlc-git-settings-');
    initGitRepo(root);
    git(root, ['config', 'core.hooksPath', '.githooks']);
    expect(runGit(root, ['rev-parse', '--git-path', 'hooks']).stdout.replace(/\\/g, '/')).toMatch(/\.githooks$/);
  });

  it('only sdlc init and sdlc layout run git with the repository settings', () => {
    const src = path.join(__dirname, '..', 'src');
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) walk(full);
        else if (item.name.endsWith('.ts') && /repoSettings: true/.test(fs.readFileSync(full, 'utf8'))) {
          users.push(path.relative(src, full).split(path.sep).join('/'));
        }
      }
    };
    walk(src);
    expect(users.sort()).toEqual(['core/layout-convert.ts', 'core/layout-worktree.ts']);
  });
});
