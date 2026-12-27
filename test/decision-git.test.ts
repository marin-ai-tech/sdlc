import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { FILES, writeWork } from './farewell-fixture.js';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B395 (+D174): a person's decision runs git without settings an agent wrote. An agent can write `.git/config` and
 * `.git/info/attributes` (the hook does not guard them), so a file monitor, a clean or smudge filter or a hook set
 * there would run inside `sdlc verify` and `sdlc approve` (the verify fingerprint adds every file to a temporary
 * index, the gate checkpoint does the same, the review binding reads the status). Oracle: the backlog item's
 * acceptance; the planted settings are proven live by a plain git command run by the test itself.
 */

const ROLES = ['version: 1', 'signing: off', 'people:',
  '  alice: { name: Alice Ivanova, emails: [alice@nw.example] }',
  '  carol: { name: Carol Hughes, emails: [carol@nw.example] }',
  'roles:', '  product-owner: [alice]', '  engineer: [alice]', '  tech-lead: [alice]', '  code-owner: [carol]',
  '  maintainer: [alice]', 'separation:', '  author_cannot_approve: []', '  distinct_approvers: []', ''];

const CHANGE = 'add-farewell';

function slash(file: string): string {
  return file.split(path.sep).join('/');
}

/** A project whose change has passed verify and has its review written: the review approval is the next step. */
function project() {
  const root = tempDir('sdlc-decision-git-');
  initGitRepo(root);
  const pkg = { name: 'demo', type: 'module', scripts: { test: 'node --test' } };
  write(path.join(root, 'package.json'), JSON.stringify(pkg));
  write(path.join(root, 'src/greet.js'), 'export function greet(name) {\n  return `Hello, ${name}`;\n}\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  const env = humanEnv(tempDir('sdlc-home-'));
  const cli = (args: string[], person = 'alice') => {
    git(root, ['config', 'user.email', `${person}@nw.example`]);
    return runCli(args, root, env);
  };
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  write(path.join(root, 'openspec/roles.yaml'), ROLES.join('\n'));
  const change = (file: string) => path.join(root, 'openspec/changes', CHANGE, file);
  expect(cli(['new', CHANGE, '--json']).code).toBe(0);
  write(change('intent.md'), FILES['intent.md']);
  expect(cli(['approve', 'intent', '--change', CHANGE, '--json']).code).toBe(0);
  for (const file of ['proposal.md', 'specs/greeting/spec.md', 'design.md']) write(change(file), FILES[file]);
  expect(cli(['approve', 'spec', '--change', CHANGE, '--json']).code).toBe(0);
  for (const file of ['plan.md', 'tasks.md']) write(change(file), FILES[file]);
  expect(cli(['approve', 'plan', '--change', CHANGE, '--json']).code).toBe(0);
  writeWork(root, CHANGE);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'farewell']);
  return { root, cli, change };
}

/**
 * Plants what an agent could write: a file monitor, a clean and a smudge filter for every file, and the hooks git
 * runs on an index write or a ref update. Each appends its name to the returned marker file; the filters pass the
 * content through unchanged, so nothing else about the run differs.
 */
function plant(root: string, nested = true): string {
  const marker = path.join(tempDir('sdlc-decision-marker-'), 'ran.txt');
  const script = path.join(tempDir('sdlc-decision-script-'), 'planted.cjs');
  write(script, [
    "const fs = require('fs');",
    `fs.appendFileSync(${JSON.stringify(marker)}, process.argv[2] + '\\n');`,
    "if (process.argv[3] === 'pass') process.stdin.pipe(process.stdout);",
    '',
  ].join('\n'));
  const run = (name: string, pass = false) => `node "${slash(script)}" ${name}${pass ? ' pass' : ''}`;
  // First, while the test's own git still runs plain: a nested repository is a commit of its own, so the case that
  // keeps an earlier verification plants none.
  if (nested) plantNested(root, run('nested-clean', true));
  git(root, ['config', 'core.fsmonitor', run('fsmonitor')]);
  git(root, ['config', 'filter.planted.clean', run('clean', true)]);
  git(root, ['config', 'filter.planted.smudge', run('smudge', true)]);
  git(root, ['config', 'diff.planted.textconv', run('textconv', true)]);
  write(path.join(root, '.git/info/attributes'), '* filter=planted diff=planted\n');
  for (const hook of ['post-index-change', 'reference-transaction']) {
    const file = path.join(root, '.git/hooks', hook);
    write(file, `#!/bin/sh\n${run(`hook-${hook}`)}\n`);
    fs.chmodSync(file, 0o755);
  }
  // Review round 1 F1: a hook defined in config, which core.hooksPath does not reach.
  git(root, ['config', 'hook.planted.command', run('config-hook')]);
  git(root, ['config', '--add', 'hook.planted.event', 'post-index-change']);
  git(root, ['config', '--add', 'hook.planted.event', 'reference-transaction']);
  return marker;
}

/**
 * Review round 1 F2: a committed nested repository with its own clean filter for every file. git status in the
 * outer repository runs git inside it; a same-size edit with a new time makes that git hash the file.
 */
function plantNested(root: string, command: string): void {
  const nested = path.join(root, 'vendor/nested');
  fs.mkdirSync(nested, { recursive: true });
  initGitRepo(nested);
  write(path.join(nested, 'n.txt'), 'aa');
  git(nested, ['add', '-A']);
  git(nested, ['commit', '-q', '-m', 'nested']);
  git(nested, ['config', 'filter.inner.clean', command]);
  write(path.join(nested, '.git/info/attributes'), '* filter=inner\n');
  git(root, ['add', 'vendor/nested']);
  git(root, ['commit', '-q', '-m', 'nested repository']);
  const file = path.join(nested, 'n.txt');
  const later = new Date(Date.now() + 5000);
  write(file, 'bb');
  fs.utimesSync(file, later, later);
}

function ran(marker: string): string[] {
  return fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').split('\n').filter(Boolean) : [];
}

/**
 * Whether this git runs hooks defined in config at all: an older git (the server's container) ignores
 * hook.<name>.command, so there the fixture's config hook cannot be live and its guard has nothing to stop.
 */
function gitRunsConfigHooks(): boolean {
  const repo = tempDir('sdlc-decision-probe-');
  initGitRepo(repo);
  const marker = path.join(tempDir('sdlc-decision-probe-marker-'), 'ran.txt');
  git(repo, ['config', 'hook.probe.command', `echo ran > "${slash(marker)}"`]);
  git(repo, ['config', 'hook.probe.event', 'post-index-change']);
  write(path.join(repo, 'a.txt'), 'a');
  spawnSync('git', ['add', 'a.txt'], { cwd: repo, encoding: 'utf8' });
  return fs.existsSync(marker);
}

describe('B395: a decision runs git without settings an agent wrote', () => {
  it('a planted file monitor, filters and hooks run during neither sdlc verify nor sdlc approve review', () => {
    const p = project();
    const marker = plant(p.root);
    const verified = p.cli(['verify', '--change', CHANGE, '--json']);
    expect(verified.code, verified.stdout + verified.stderr).toBe(0);
    expect(ran(marker), 'during sdlc verify').toEqual([]);
    write(p.change('review.md'), FILES['review.md']);
    const approved = p.cli(['approve', 'review', '--change', CHANGE, '--json'], 'carol');
    expect(approved.code, approved.stdout + approved.stderr).toBe(0);
    expect(ran(marker), 'during sdlc approve review').toEqual([]);
    // The planted settings are live: the person's own git runs them.
    spawnSync('git', ['status', '--porcelain'], { cwd: p.root, encoding: 'utf8' });
    spawnSync('git', ['add', '-A'], { cwd: p.root, encoding: 'utf8' });
    const live = ['clean', 'nested-clean', ...(gitRunsConfigHooks() ? ['config-hook'] : [])];
    expect(ran(marker), 'the fixture plants settings git does run').toEqual(expect.arrayContaining(live));
  }, 300000);

  it('negative: the verification a decision recorded stays fresh for the next decision with the settings planted', () => {
    const p = project();
    const verified = p.cli(['verify', '--change', CHANGE, '--json']);
    expect(verified.code, verified.stdout + verified.stderr).toBe(0);
    const marker = plant(p.root, false);
    write(p.change('review.md'), FILES['review.md']);
    const approved = p.cli(['approve', 'review', '--change', CHANGE, '--json'], 'carol');
    expect(approved.code, approved.stdout + approved.stderr).toBe(0);
    expect(ran(marker)).toEqual([]);
  }, 300000);
});

describe('B395: one runner for git', () => {
  it('no module but src/core/git.ts starts git itself', () => {
    const src = path.join(__dirname, '..', 'src');
    // Review F8: any process start whose command or shell line begins with git, not only a literal first argument.
    const starts = /\b(?:spawnSync|spawn|execFileSync|execFile|execSync|exec|execa|fork)\(\s*(?:['"`]git\b|\[\s*['"`]git\b)/;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') && starts.test(fs.readFileSync(full, 'utf8'))) {
          files.push(slash(path.relative(path.join(src, '..'), full)));
        }
      }
    };
    walk(src);
    expect(files.sort()).toEqual(['src/core/git.ts']);
  });

  it('the guard lists a repository once per command, and finds nested repositories without naming the top', () => {
    // The Windows suite on 1b18e894: the guard ran six more git processes per sdlc status (its settings listing
    // again for the fingerprint's temporary index, and a rev-parse before every nested scan), about 0.9 s per
    // command there, and a preparation hook ran out of time. Each git process writes a start event to the trace.
    const p = project();
    plantNested(p.root, 'true');
    const trace = path.join(tempDir('sdlc-decision-trace-'), 'trace.jsonl');
    const env = { ...humanEnv(tempDir('sdlc-home-')), GIT_TRACE2_EVENT: trace };
    const status = runCli(['status', '--change', CHANGE, '--json'], p.root, env);
    expect(status.code, status.stdout + status.stderr).toBe(0);
    const started = fs.readFileSync(trace, 'utf8').split('\n').filter((line) => line.includes('"event":"start"'))
      .map((line) => (JSON.parse(line) as { argv: string[] }).argv.join(' '));
    const listings = started.filter((argv) => argv.includes('--show-scope'));
    // One listing and one scan for the project and for its nested repository, whatever index the command uses:
    // the fingerprint's temporary index adds none.
    expect(listings, started.join('\n')).toHaveLength(2);
    expect(started.filter((argv) => argv.includes('ls-files --stage')), started.join('\n')).toHaveLength(2);
    expect(started.filter((argv) => / rev-parse --show-toplevel$/.test(argv)), started.join('\n')).toHaveLength(1);
  }, 300000);
});
