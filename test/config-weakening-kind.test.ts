import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B368 (review of B340, F1, 2026-12-05): `isWeakening` judged a warning by its words, and the verify rename warning
 * carries the new command name that the proposal writes. A rename to `x is empty; y` reported `weakens: false` and
 * `config apply` took it without `--yes`. A weakening is now judged by the check that reported it, never by its text.
 */

type Command = { name: string; run: string };

const AGENT = { QWEN_CODE: '1' };

function project(commands: Command[]) {
  const root = tempDir('sdlc-weakening-kind-');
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

function propose(p: P, sets: string[]): string {
  const args = ['config', 'propose', ...sets.flatMap((set) => ['--set', set]), '--reason', 'B368'];
  const r = p.cli([...args, '--json'], AGENT);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  return r.json<{ id: string }>().id;
}

function shown(p: P, id: string): { warnings: string[]; weakens: boolean } {
  const r = p.cli(['config', 'show', id, '--json']);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  return r.json<{ warnings: string[]; weakens: boolean }>();
}

function applyWithoutYes(p: P, id: string): void {
  const before = read(p.file);
  const r = p.cli(['config', 'apply', id, '--json']);
  expect(r.code, r.stdout + r.stderr).not.toBe(0);
  expect(r.json().status[0].code).toBe('weakening_requires_yes');
  expect(read(p.file)).toBe(before);
}

const commands = (list: Command[]) => `verify.commands=${JSON.stringify(list)}`;

describe('B368: a weakening is judged by its source, not by its words', () => {
  for (const name of ['x is empty; y', '3 approvals are unsigned']) {
    it(`B368.1 a rename to "${name}" weakens and apply needs --yes`, () => {
      const p = project([{ name: 'test', run: 'node --test' }]);
      const id = propose(p, [commands([{ name, run: 'node --test' }])]);
      const json = shown(p, id);
      expect(json.warnings.some((w) => w.startsWith('verify command')), JSON.stringify(json.warnings)).toBe(true);
      expect(json.weakens, JSON.stringify(json.warnings)).toBe(true);
      applyWithoutYes(p, id);
    }, 240000);
  }

  it('B368.2 negative: an empty integration value alone is a note, not a weakening', () => {
    const p = project([{ name: 'test', run: 'node --test' }]);
    const server = 'mcp.servers={"tg":{"type":"http","url":"https://mcp.example.test/tg"}}';
    const events = 'events=[{"server":"tg","tool":"send","on":["gate.*"],"args":{"chat_id":""}}]';
    const id = propose(p, [server, events]);
    const json = shown(p, id);
    expect(json.warnings.some((w) => w.includes('events[0].args.chat_id')), JSON.stringify(json.warnings)).toBe(true);
    expect(json.weakens, JSON.stringify(json.warnings)).toBe(false);
  }, 240000);

  it('B368.3 negative: existing weakenings keep needing --yes', () => {
    const p = project([{ name: 'test', run: 'node --test' }, { name: 'lint', run: 'node lint.js' }]);
    const removal = propose(p, [commands([{ name: 'lint', run: 'node lint.js' }])]);
    expect(shown(p, removal).weakens).toBe(true);
    applyWithoutYes(p, removal);
    const lower = propose(p, ['enforcement.mode=warn']);
    expect(shown(p, lower).weakens).toBe(true);
    applyWithoutYes(p, lower);
  }, 240000);

  it('B368.4 a kept name with a changed run is reported, even when a new name takes the old run', () => {
    const p = project([{ name: 'test', run: 'node --test' }]);
    const id = propose(p, [commands([{ name: 'test', run: 'exit 0' }, { name: 'unit', run: 'node --test' }])]);
    const json = shown(p, id);
    const test = json.warnings.filter((w) => w.startsWith('verify command') && /\btest\b/.test(w));
    expect(test.some((w) => !w.startsWith('verify command renamed:')), JSON.stringify(json.warnings)).toBe(true);
    expect(json.weakens).toBe(true);
  }, 240000);
});
