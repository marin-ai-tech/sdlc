import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, runCli, tempDir } from './helpers.js';

/**
 * B384: when Agent Space calls sdlc for a bureaucrat or for an agent working on its task, `SDLC_AGENT` carries that
 * agent's name. The log records of backlog add and backlog start show that name as their agent, also when the shell
 * carries another agent marker; a name outside the allowed characters is recorded as `agent`. (A mandate binding to
 * the name is proven with B382.)
 */

const RLO = String.fromCharCode(0x202e);

function project() {
  const root = tempDir('sdlc-bureaucrat-name-');
  const home = tempDir('sdlc-home-');
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(home);
  expect(runCli(['init', '--tools', 'none', '--json'], root, person).code).toBe(0);
  const as = (agent: string, extra: NodeJS.ProcessEnv = {}) =>
    (args: string[]) => runCli(args, root, { ...person, ...extra, SDLC_AGENT: agent });
  return { root, as };
}

type Record = { event: string; agent?: string; detail?: string; change?: string };

function records(root: string): Record[] {
  const file = path.join(root, 'openspec', '.sdlc', 'log.jsonl');
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Record);
}

function logText(root: string): string {
  return fs.readFileSync(path.join(root, 'openspec', '.sdlc', 'log.jsonl'), 'utf8');
}

describe('the agent name in the log is the bureaucrat own', () => {
  it('backlog add and backlog start under SDLC_AGENT=agent-space-coordinator record that name', () => {
    const { root, as } = project();
    const coordinator = as('agent-space-coordinator');
    const added = coordinator(['backlog', 'add', 'Show order status', '--outcome', 'A shopper sees the status',
      '--accept', 'the status page shows the state', '--json']);
    expect(added.code, added.stdout + added.stderr).toBe(0);
    const id = added.json().item.id as string;
    const started = coordinator(['backlog', 'start', id, '--change', 'show-order-status', '--json']);
    expect(started.code, started.stdout + started.stderr).toBe(0);
    const mine = records(root).filter((record) => ['backlog.added', 'backlog.started'].includes(record.event));
    expect(mine.map((record) => [record.event, record.agent])).toEqual([
      ['backlog.added', 'agent-space-coordinator'],
      ['backlog.started', 'agent-space-coordinator'],
    ]);
  }, 120000);

  it('an analyst working on the task is recorded under its own name, not the coordinator', () => {
    const { root, as } = project();
    expect(as('agent-space-coordinator')(['backlog', 'add', 'Search', '--json']).code).toBe(0);
    expect(as('agent-space-analyst')(['backlog', 'add', 'Filters', '--json']).code).toBe(0);
    const added = records(root).filter((record) => record.event === 'backlog.added');
    expect(added.map((record) => record.agent)).toEqual(['agent-space-coordinator', 'agent-space-analyst']);
  }, 120000);

  it('SDLC_AGENT wins over another agent marker in the same shell, and a 64-character name is kept', () => {
    const { root, as } = project();
    const both = as('agent-space-coordinator', { CLAUDECODE: '1', OPENCODE: '1' });
    expect(both(['backlog', 'add', 'Search', '--json']).code).toBe(0);
    const longest = 'a'.repeat(64);
    expect(as(longest)(['backlog', 'add', 'Filters', '--json']).code).toBe(0);
    const added = records(root).filter((record) => record.event === 'backlog.added');
    expect(added.map((record) => record.agent)).toEqual(['agent-space-coordinator', longest]);
  }, 120000);

  it('negative: a name outside the allowed characters is recorded as agent and never as the raw value', () => {
    const { root, as } = project();
    const hostile = ['agent space', 'coordinator;rm', 'b'.repeat(65), `agent${RLO}coordinator`];
    for (const name of hostile) {
      expect(as(name)(['backlog', 'add', `Item ${name.length}`, '--json']).code).toBe(0);
    }
    const added = records(root).filter((record) => record.event === 'backlog.added');
    expect(added).toHaveLength(4);
    expect(added.every((record) => record.agent === 'agent')).toBe(true);
    const log = logText(root);
    for (const name of hostile) expect(log).not.toContain(name);
    expect(log).not.toContain(RLO);
  }, 120000);
});
