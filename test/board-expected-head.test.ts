import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { callTool } from '../src/mcp/call-tool.js';
import type { CliRunner } from '../src/mcp/run-cli.js';
import { FILES, writeWork } from './farewell-fixture.js';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * A board result is bound to the commit its caller inspected, on every path: `board submit --expected-head`, the
 * MCP tool answered in process, and the MCP tool answered by running the CLI. A review approval records the clean
 * commit it was made on, and says so when the tree outside openspec/ has changes and nothing is recorded.
 */

const OPEN_TASKS = ['# Tasks', '', '## 1. Farewell', '', '- [ ] 1.1 Add test/greet.test.js and verify it fails first',
  '- [ ] 1.2 Implement farewell and verify npm test passes', ''].join('\n');
const AGENT = { CLAUDECODE: '1' };
const REGISTRY = { executors: { 'swarm-a': { type: 'board', max_risk: 'medium' } } };
const CHANGE = 'add-farewell';

interface Approval {
  role: string;
  reviewCommit?: string;
}

function headOf(root: string, ref = 'HEAD'): string {
  return execFileSync('git', ['rev-parse', ref], { cwd: root, encoding: 'utf8' }).trim();
}

function project() {
  const root = tempDir('sdlc-expected-head-');
  initGitRepo(root);
  git(root, ['checkout', '-q', '-b', 'main']);
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', type: 'module',
    scripts: { test: 'node --test' } }));
  write(path.join(root, 'src/greet.js'), 'export function greet(name) {\n  return `Hello, ${name}`;\n}\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  const env = humanEnv(tempDir('sdlc-home-'));
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) => runCli(args, root, { ...env, ...extra });
  const must = (args: string[]) => {
    const r = cli(args);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    return r;
  };
  must(['init', '--tools', 'claude', '--json']);
  const configFile = path.join(root, 'openspec/sdlc.yaml');
  const config = parse(read(configFile));
  config.verify.commands = [{ name: 'unit', run: 'npm test', required: true }];
  write(configFile, stringify(config));
  const change = (rel: string) => path.join(root, 'openspec/changes', CHANGE, rel);
  must(['new', CHANGE, '--risk', 'medium', '--json']);
  write(change('intent.md'), FILES['intent.md']);
  must(['approve', 'intent', '--change', CHANGE, '--json']);
  for (const rel of ['proposal.md', 'specs/greeting/spec.md', 'design.md']) write(change(rel), FILES[rel]);
  must(['approve', 'spec', '--change', CHANGE, '--json']);
  write(change('plan.md'), FILES['plan.md']);
  write(change('tasks.md'), OPEN_TASKS);
  write(path.join(root, 'openspec/executors.yaml'), stringify(REGISTRY));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'planning']);
  must(['approve', 'plan', '--change', CHANGE, '--json']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'plan approved']);
  const approvals = (gate: string): Approval[] => {
    const state = parse(read(change('.sdlc.yaml'))) as { gates: Record<string, { approvals?: Approval[] }> };
    return state.gates[gate]?.approvals ?? [];
  };
  return { root, cli, must, change, approvals };
}

type Project = ReturnType<typeof project>;

function board(p: Project, args: string[]) {
  return p.cli(['board', ...args, '--json'], AGENT);
}

function claimTask(p: Project): string {
  const r = board(p, ['claim', '--change', CHANGE, '--task', '1.2', '--executor', 'swarm-a', '--agent', 'coder-1']);
  expect(r.code, r.stdout + r.stderr).toBe(0);
  return r.json<{ claim: { id: string } }>().claim.id;
}

function resultBranch(p: Project, branch: string): string {
  git(p.root, ['checkout', '-q', '-b', branch]);
  write(path.join(p.root, 'src/greet.js'), `// ${branch}\n`);
  git(p.root, ['add', '--', 'src/greet.js']);
  const message = ['work', '', `SDLC-Change: ${CHANGE}`, 'SDLC-Task: 1.2', 'SDLC-Agent: swarm-a/coder-1'];
  git(p.root, ['commit', '-q', '-m', message.join('\n')]);
  const head = headOf(p.root);
  git(p.root, ['checkout', '-q', 'main']);
  return head;
}

function statusCode(r: { json: <T>() => T }): string {
  return r.json<{ status: { code: string }[] }>().status[0].code;
}

function taskStatus(p: Project): string | undefined {
  const tasks = board(p, ['list']).json<{ tasks: { id: string; status: string }[] }>().tasks;
  return tasks.find((task) => task.id === `${CHANGE}#1.2`)?.status;
}

/**
 * A project whose change has verified work and a review.md, ready for `approve review`. With `commit` false the
 * work stays uncommitted: verify passed on that tree, so the review gate is open while the tree is not clean.
 */
function reviewReady(commit: boolean, beforeVerify: (p: Project) => void = () => undefined): Project {
  const p = project();
  writeWork(p.root, CHANGE);
  if (commit) {
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'work']);
  }
  beforeVerify(p);
  p.must(['verify', '--change', CHANGE, '--json']);
  write(p.change('review.md'), FILES['review.md']);
  return p;
}

describe('board submit --expected-head binds the result to the inspected commit', () => {
  it('a different or malformed head is refused and the claim stays; the inspected head submits', () => {
    const p = project();
    const claim = claimTask(p);
    const head = resultBranch(p, 'candidate');
    const wrong = head === 'a'.repeat(40) ? 'b'.repeat(40) : 'a'.repeat(40);
    const submit = (expected: string) =>
      board(p, ['submit', '--claim', claim, '--branch', 'candidate', '--expected-head', expected]);
    const mismatch = submit(wrong);
    expect(mismatch.code).not.toBe(0);
    expect(statusCode(mismatch)).toBe('candidate_head_mismatch');
    for (const bad of [head.slice(0, 12), '']) {
      const malformed = submit(bad);
      expect(malformed.code, `"${bad}"`).not.toBe(0);
      expect(statusCode(malformed)).toBe('invalid_expected_head');
    }
    expect(taskStatus(p)).toBe('claimed');
    const accepted = submit(head);
    expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
    expect(accepted.json<{ result: { commits: { sha: string }[] } }>().result.commits.at(-1)?.sha).toBe(head);
    expect(taskStatus(p)).toBe('submitted');
  }, 360000);

  it('negative: a commit message that carries log separators and an old id cannot stand in for the tip', () => {
    const p = project();
    const claim = claimTask(p);
    const inspected = resultBranch(p, 'candidate');
    const trailers = `SDLC-Change: ${CHANGE}\nSDLC-Task: 1.2\nSDLC-Agent: swarm-a/coder-1\n`;
    const forged = `moved\n\n${trailers}\x1e${inspected}\x1fwork\x1f${trailers}`;
    const messageFile = path.join(tempDir('sdlc-forged-message-'), 'message.txt');
    write(messageFile, forged);
    const moved = execFileSync('git', ['commit-tree', `${inspected}^{tree}`, '-p', inspected, '-F', messageFile],
      { cwd: p.root, encoding: 'utf8' }).trim();
    git(p.root, ['update-ref', 'refs/heads/candidate', moved]);
    const submit = (expected: string) =>
      board(p, ['submit', '--claim', claim, '--branch', 'candidate', '--expected-head', expected]);
    const stale = submit(inspected);
    expect(stale.code).not.toBe(0);
    expect(statusCode(stale)).toBe('candidate_head_mismatch');
    expect(taskStatus(p)).toBe('claimed');
    const accepted = submit(moved);
    expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
    const answer = accepted.json<{ result: { commits: { sha: string }[] } }>();
    expect(answer.result.commits.map((commit) => commit.sha)).toEqual([inspected, moved]);
    const stored = JSON.parse(read(path.join(p.root, 'openspec/.sdlc/board.json'))) as
      { claims: { id: string; head?: string }[] };
    expect(stored.claims.find((entry) => entry.id === claim)?.head).toBe(moved);
  }, 360000);
});

describe('the MCP tool board_submit passes expected_head when it runs the CLI', () => {
  const capture = async (args: Record<string, string>) => {
    let seen: string[] = [];
    const run: CliRunner = async (argv) => {
      seen = argv;
      return { code: 0, stdout: '{}', stderr: '' };
    };
    const result = await callTool('board_submit', args, tempDir('sdlc-mcp-argv-'), run, 'swarm-a');
    return { argv: seen, result };
  };

  it('the expected head reaches the command line', async () => {
    const full = 'f'.repeat(40);
    const { argv } = await capture({ claim: 'c', branch: 'b', expected_head: full });
    expect(argv[argv.indexOf('--expected-head') + 1]).toBe(full);
  });

  it('negative: an empty expected_head is refused before any command runs, never dropped', async () => {
    const { argv, result } = await capture({ claim: 'c', branch: 'b', expected_head: '' });
    expect(result.isError).toBe(true);
    expect(argv).toEqual([]);
  });

  it('negative: without expected_head the command line has no such option', async () => {
    expect((await capture({ claim: 'c', branch: 'b' })).argv).not.toContain('--expected-head');
  });
});

describe('a review approval records the clean commit it was made on', () => {
  it('on a clean tree the record and the answer carry HEAD; the plan approval carries none', () => {
    const p = reviewReady(true);
    const head = headOf(p.root);
    const r = p.must(['approve', 'review', '--change', CHANGE, '--json']);
    expect(r.json<{ reviewCommit: string | null }>().reviewCommit).toBe(head);
    expect(p.approvals('review').map((approval) => approval.reviewCommit)).toEqual([head]);
    expect(p.approvals('plan').some((approval) => 'reviewCommit' in approval)).toBe(false);
  }, 360000);

  it('with uncommitted work outside openspec/ nothing is recorded and the person is told', () => {
    const p = reviewReady(false);
    const r = p.must(['approve', 'review', '--change', CHANGE]);
    expect(r.stdout + r.stderr).toMatch(/not bound to a commit/);
    expect(p.approvals('review')).toHaveLength(1);
    expect(p.approvals('review')[0].reviewCommit).toBeUndefined();
  }, 360000);

  it('the JSON answer names the missing binding as null', () => {
    const p = reviewReady(false);
    const r = p.must(['approve', 'review', '--change', CHANGE, '--json']);
    expect(r.json<{ reviewCommit: string | null }>().reviewCommit).toBeNull();
  }, 360000);

  it('negative: an edit hidden from git status by skip-worktree is not bound to HEAD', () => {
    const p = reviewReady(true, (ready) => {
      fs.appendFileSync(path.join(ready.root, 'src/greet.js'), '// not in any commit\n');
      git(ready.root, ['update-index', '--skip-worktree', '--', 'src/greet.js']);
    });
    const status = execFileSync('git', ['status', '--porcelain', '--', 'src'], { cwd: p.root, encoding: 'utf8' });
    expect(status).toBe('');
    const r = p.must(['approve', 'review', '--change', CHANGE, '--json']);
    expect(r.json<{ reviewCommit: string | null }>().reviewCommit).toBeNull();
    expect(p.approvals('review')[0].reviewCommit).toBeUndefined();
  }, 360000);

  it('after the warning, committing the work and approving again binds the commit', () => {
    const p = reviewReady(false);
    p.must(['approve', 'review', '--change', CHANGE, '--json']);
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'work']);
    const head = headOf(p.root);
    const again = p.must(['approve', 'review', '--change', CHANGE, '--json']);
    expect(again.json<{ reviewCommit: string | null }>().reviewCommit).toBe(head);
    expect(p.approvals('review').map((approval) => approval.reviewCommit)).toEqual([head]);
    const third = p.must(['approve', 'review', '--change', CHANGE, '--json']);
    expect(third.json<{ alreadyApproved?: boolean; reviewCommit: string | null }>())
      .toMatchObject({ alreadyApproved: true, reviewCommit: head });
  }, 360000);
});
