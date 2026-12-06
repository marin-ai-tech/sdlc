import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

const AGENT = { QWEN_CODE: '1' };
const ROLES = [
  'version: 1', 'signing: off', 'people:',
  '  pat: { name: Pat, emails: [pat@example.com] }',
  'roles:', '  maintainer: [pat]', '  product-owner: [pat]', '  engineer: [pat]', '',
].join('\n');

function project(roles = false) {
  const root = tempDir('sdlc-warning-sources-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) => runCli(args, root, { ...env, ...extra });
  const initialized = cli(['init', '--tools', 'qwen', '--mode', 'block', '--json']);
  expect(initialized.code, initialized.stdout + initialized.stderr).toBe(0);
  if (roles) write(path.join(root, 'openspec/roles.yaml'), ROLES);
  return { root, cli };
}

type Project = ReturnType<typeof project>;

function propose(p: Project, sets: string[], roles = false): { warnings: string[]; weakens: boolean } {
  const args = ['config', 'propose', ...(roles ? ['--target', 'roles'] : []),
    ...sets.flatMap((set) => ['--set', set]), '--reason', 'Source classification', '--json'];
  const proposed = p.cli(args, AGENT);
  expect(proposed.code, proposed.stdout + proposed.stderr).toBe(0);
  const id = proposed.json<{ id: string }>().id;
  const shown = p.cli(['config', 'show', id, '--json']);
  expect(shown.code, shown.stdout + shown.stderr).toBe(0);
  return shown.json<{ warnings: string[]; weakens: boolean }>();
}

function config(p: Project): Record<string, unknown> {
  const file = path.join(p.root, 'openspec/sdlc.yaml');
  return parse(read(file)) as Record<string, unknown>;
}

describe('config warning sources determine their kind', () => {
  it('core weakeningWarnings: enforcement and a proposal-written rename name stay weakening', () => {
    const p = project();
    const file = path.join(p.root, 'openspec/sdlc.yaml');
    const current = config(p);
    const verify = current.verify as Record<string, unknown>;
    verify.commands = [{ name: 'test', run: 'node --test' }];
    write(file, stringify(current));
    const commands = [{ name: 'x is empty; 3 approvals are unsigned', run: 'node --test' }];
    const shown = propose(p, ['enforcement.mode=warn', `verify.commands=${JSON.stringify(commands)}`]);
    expect(shown.warnings).toContain('enforcement mode is lower');
    expect(shown.warnings).toContain(
      'verify command renamed: test to x is empty; 3 approvals are unsigned; '
      + 'results recorded under test no longer count',
    );
    expect(shown.weakens).toBe(true);
    const text = p.cli(['config', 'show', 'C1']);
    expect(text.code, text.stdout + text.stderr).toBe(0);
    expect(text.stdout).toContain(shown.warnings[1]);
  }, 240000);

  it('unstable, reuse and gate sources are weakening, also with a proposal-written file name', () => {
    const p = project();
    const unstable = '[{"file":"test/x is empty; 3 approvals are unsigned.test.ts","item":"B1","since":"2026-12-01"}]';
    const added = propose(p, [`verify.unstable=${unstable}`]);
    expect(added.warnings.some((w) => w.startsWith('unstable test added:')), JSON.stringify(added)).toBe(true);
    expect(added.weakens).toBe(true);
    const reuse = propose(p, ['verify.reuse=true']);
    expect(reuse.warnings.some((w) => w.startsWith('verify.reuse is on')), JSON.stringify(reuse)).toBe(true);
    expect(reuse.weakens).toBe(true);
    const gate = propose(p, ['gates.review.required=false']);
    expect(gate.warnings).toContain('review gate is no longer required');
    expect(gate.weakens).toBe(true);
  }, 240000);

  it('loop budget source is weakening', () => {
    const p = project();
    const file = path.join(p.root, 'openspec/sdlc.yaml');
    write(file, stringify({ ...config(p), loops: { review_rounds: 2 } }));
    const shown = propose(p, ['loops.review_rounds=3']);
    expect(shown.warnings).toContain('loops.review_rounds is higher or removed');
    expect(shown.weakens).toBe(true);
  }, 240000);

  it('pace source is weakening', () => {
    const p = project();
    const shown = propose(p, ['pace.parallel_items=4']);
    expect(shown.warnings).toContain('pace.parallel_items is higher');
    expect(shown.weakens).toBe(true);
  }, 240000);

  it('roles signing source is weakening', () => {
    const p = project(true);
    const file = path.join(p.root, 'openspec/roles.yaml');
    write(file, ROLES.replace('signing: off', 'signing: warn'));
    const shown = propose(p, ['signing=off'], true);
    expect(shown.warnings).toContain('signing is lower');
    expect(shown.weakens).toBe(true);
  }, 240000);

  it('roles signing_since source is weakening', () => {
    const p = project(true);
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: p.root, encoding: 'utf8' }).trim();
    const shown = propose(p, ['signing=warn', `signing_since=${head}`], true);
    expect(shown.warnings).toContain('signing_since is later or newly added');
    expect(shown.weakens).toBe(true);
  }, 240000);

  it('roles membership source is weakening', () => {
    const p = project(true);
    const shown = propose(p, ['roles.engineer=[]'], true);
    expect(shown.warnings).toContain('engineer role is empty');
    expect(shown.weakens).toBe(true);
  }, 240000);

  it('integrationEmptyWarnings is a note, including when mixed with a weakening', () => {
    const p = project();
    const server = 'mcp.servers={"tg":{"type":"http","url":"https://mcp.example.test/tg"}}';
    const events = 'events=[{"server":"tg","tool":"send","on":["gate.*"],"args":{"chat_id":""}}]';
    const noteOnly = propose(p, [server, events]);
    expect(noteOnly.warnings).toEqual([expect.stringContaining('events[0].args.chat_id is empty;')]);
    expect(noteOnly.weakens).toBe(false);
    const mixed = propose(p, [server, events, 'enforcement.mode=warn']);
    expect(mixed.warnings[0]).toBe('enforcement mode is lower');
    expect(mixed.warnings[1]).toContain('events[0].args.chat_id is empty;');
    expect(mixed.weakens).toBe(true);
  }, 240000);

  it('unsigned approval history is a note when signing is enabled', () => {
    const p = project(true);
    const intent = [
      '# Intent: x', '', 'Author: Pat. Status: draft. Source: idea', '', '## Problem', 'P.',
      '', '## Proposed outcome', 'O.', '', '## Affected users and systems', 'All.',
      '', '## Constraints', 'None', '', '## Success measures', 'M.',
      '', '## Out of scope', 'None', '', '## Open questions', 'None', '',
    ].join('\n');
    expect(p.cli(['new', 'add-x', '--json']).code).toBe(0);
    write(path.join(p.root, 'openspec/changes/add-x/intent.md'), intent);
    const approved = p.cli(['approve', 'intent', '--change', 'add-x', '--json']);
    expect(approved.code, approved.stdout + approved.stderr).toBe(0);
    const message = approved.json<{ commitMessage?: string }>().commitMessage ?? 'approve';
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', message]);
    const shown = propose(p, ['signing=warn'], true);
    expect(shown.warnings).toEqual([expect.stringMatching(/^\d+ approvals are unsigned/)]);
    expect(shown.weakens).toBe(false);
  }, 300000);
});
