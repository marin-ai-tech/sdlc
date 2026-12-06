import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B340 (OpenCode stand, d19, 2026-11-24): a config proposal that renamed a verify command and kept its run (`test` to
 * `unit`, both `node --test`) warned only "verify command removed: test". A rename is now shown as a rename: it still
 * weakens the process (results recorded under the old name no longer count), so `config apply` still needs `--yes`.
 * A removal and an old command left without a pair keep the removal warning; since B368 a kept name with a changed
 * run warns "verify command run changed".
 */

type Command = { name: string; run: string };

const AGENT = { QWEN_CODE: '1' };
const RENAME = /^verify command renamed: (\S+) to (\S+); results recorded under (\S+) no longer count$/;

function project(commands: Command[]) {
  const root = tempDir('sdlc-verify-rename-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) => runCli(args, root, { ...env, ...extra });
  const init = cli(['init', '--tools', 'qwen', '--mode', 'block', '--json']);
  expect(init.code, init.stdout + init.stderr).toBe(0);
  const file = path.join(root, 'openspec/sdlc.yaml');
  const config = parse(read(file));
  config.verify = { ...(config.verify ?? {}), commands };
  write(file, stringify(config));
  return { root, cli, file };
}

type P = ReturnType<typeof project>;

function propose(p: P, commands: Command[]): string {
  const args = ['config', 'propose', '--set', `verify.commands=${JSON.stringify(commands)}`, '--reason', 'Rename'];
  const r = p.cli([...args, '--json'], AGENT);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  return r.json<{ id: string }>().id;
}

function shown(p: P, id: string): { warnings: string[]; weakens: boolean } {
  const r = p.cli(['config', 'show', id, '--json']);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  return r.json<{ warnings: string[]; weakens: boolean }>();
}

const verifyWarnings = (warnings: string[]) => warnings.filter((w) => w.startsWith('verify command'));

describe('B340: a renamed verify check is shown as a rename', () => {
  it('B340.1 the same run under a new name is a rename that still weakens the process', () => {
    const p = project([{ name: 'test', run: 'node --test' }]);
    const id = propose(p, [{ name: 'unit', run: 'node --test' }]);
    const json = shown(p, id);
    const list = verifyWarnings(json.warnings);
    expect(list, JSON.stringify(json.warnings)).toHaveLength(1);
    expect(RENAME.exec(list[0])?.slice(1), list[0]).toEqual(['test', 'unit', 'test']);
    expect(json.warnings).not.toContain('verify command removed: test');
    expect(json.weakens).toBe(true);
    const text = p.cli(['config', 'show', id]).stdout;
    expect(text).toContain('verify command renamed: test to unit; results recorded under test no longer count');
    expect(text).not.toContain('verify command removed: test');
  }, 240000);

  it('B340.2 applying the rename without --yes is refused and the file stays as it was', () => {
    const p = project([{ name: 'test', run: 'node --test' }]);
    const id = propose(p, [{ name: 'unit', run: 'node --test' }]);
    expect(RENAME.test(verifyWarnings(shown(p, id).warnings)[0] ?? '')).toBe(true);
    const before = read(p.file);
    const r = p.cli(['config', 'apply', id, '--json']);
    expect(r.code).not.toBe(0);
    expect(r.json().status[0].code).toBe('weakening_requires_yes');
    expect(read(p.file)).toBe(before);
  }, 240000);

  it('B340.3 negative: removing the command warns a removal and no rename', () => {
    const p = project([{ name: 'test', run: 'node --test' }, { name: 'lint', run: 'node lint.js' }]);
    const json = shown(p, propose(p, [{ name: 'lint', run: 'node lint.js' }]));
    expect(verifyWarnings(json.warnings)).toEqual(['verify command removed: test']);
    expect(json.weakens).toBe(true);
  }, 240000);

  it('B340.4 negative: a new name with another run is a removal, not a rename', () => {
    const p = project([{ name: 'test', run: 'node --test' }]);
    const json = shown(p, propose(p, [{ name: 'unit', run: 'node --test --test-only' }]));
    expect(verifyWarnings(json.warnings)).toEqual(['verify command removed: test']);
  }, 240000);

  it('B340.5 negative: two old commands with one run, one renamed and one removed, give one of each', () => {
    const p = project([{ name: 'test', run: 'node --test' }, { name: 'spec', run: 'node --test' }]);
    const json = shown(p, propose(p, [{ name: 'unit', run: 'node --test' }]));
    const list = verifyWarnings(json.warnings);
    expect(list, JSON.stringify(json.warnings)).toHaveLength(2);
    expect(RENAME.exec(list.find((w) => RENAME.test(w)) ?? '')?.slice(1)).toEqual(['test', 'unit', 'test']);
    expect(list).toContain('verify command removed: spec');
    expect(list).not.toContain('verify command removed: test');
  }, 240000);
});
