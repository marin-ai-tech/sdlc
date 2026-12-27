import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B383 (epic E31), spec backlog-epic-status. A person records how an epic is going with
 * `sdlc backlog epic status E<n> --state on-track|at-risk|blocked [--note text]`; the agent named in a mandate that
 * allows the decision `epic-status` does the same with `sdlc mandate epic-status E<n>`. Oracle: the backlog item's
 * acceptance (owner, 2026-12-16 and 2026-12-19: the same split as backlog move and mandate move).
 */

const COORDINATOR = 'agent-space-coordinator';

type Cli = (args: string[]) => ReturnType<typeof runCli>;
type Status = {
  state: string; note?: string; by: string; mandate?: string; at: string;
  counts: { open: number; inProgress: number; done: number; dropped: number };
};
type Epic = { id: string; status?: Status; statusHistory?: Status[] };
type LogRecord = { event: string; detail?: string; agent?: string; mandate?: { id: string } };

function project() {
  const root = tempDir('sdlc-epic-status-');
  const home = tempDir('sdlc-home-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(home);
  const cli: Cli = (args) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const epic = (title: string) => cli(['backlog', 'epic', 'add', title, '--json']).json().epic.id as string;
  const item = (title: string, epicId: string, extra: string[] = []) =>
    cli(['backlog', 'add', title, '--epic', epicId, ...extra, '--json']).json().item.id as string;
  const agent = (token: string | undefined): Cli => (args) => runCli(args, root, {
    ...person, SDLC_AGENT: COORDINATOR, ...(token === undefined ? {} : { SDLC_MANDATE_TOKEN: token }),
  });
  return { root, cli, epic, item, agent };
}

function grant(cli: Cli, epic: string, decisions: string[]): { id: string; token: string } {
  const result = cli(['mandate', 'grant', '--agent', COORDINATOR, ...decisions.flatMap((d) => ['--decision', d]),
    '--epic', epic, '--count', '5', '--expires', '7d', '--json']);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return { id: result.json().mandate.id as string, token: result.json().token as string };
}

function epicOf(cli: Cli, id: string): Epic {
  const listed = cli(['backlog', 'list', '--json']);
  expect(listed.code, listed.stdout + listed.stderr).toBe(0);
  return (listed.json().epics as Epic[]).find((entry) => entry.id === id)!;
}

function records(root: string): LogRecord[] {
  const file = path.join(root, 'openspec', '.sdlc', 'log.jsonl');
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as LogRecord);
}

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

/** The backlog text without the epic status lines: what an assessment must leave as it was. */
function withoutStatus(root: string): string {
  return read(path.join(root, 'openspec', 'backlog.md')).split('\n').filter((l) => !/^Status/.test(l)).join('\n');
}

describe('B383: a person records how an epic is going', () => {
  it('the assessment shows in backlog list --json with its author, time and counts, and is logged', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const first = p.item('Card payments', e1, ['--outcome', 'Cards are accepted', '--accept', 'A test card pays']);
    p.item('Gift cards', e1);
    p.item('Refunds', e1);
    expect(p.cli(['backlog', 'start', first, '--json']).code).toBe(0);
    const set = p.cli(['backlog', 'epic', 'status', e1, '--state', 'at-risk', '--note', 'card provider slow',
      '--json']);
    expect(set.code, set.stdout + set.stderr).toBe(0);
    const status = epicOf(p.cli, e1).status!;
    expect(status).toMatchObject({ state: 'at-risk', note: 'card provider slow', by: 'Maria Ruiz <maria@nw.example>',
      counts: { open: 2, inProgress: 1, done: 0, dropped: 0 } });
    expect(status.mandate).toBeUndefined();
    expect(Number.isFinite(Date.parse(status.at))).toBe(true);
    const logged = records(p.root).filter((record) => record.event === 'backlog.epic.status');
    expect(logged).toHaveLength(1);
    expect(logged[0].detail).toContain(`${e1} at-risk`);
    expect(p.cli(['backlog', 'list']).stdout).toContain('at-risk');
  }, 120000);

  it('a second assessment replaces the shown one and both stay in the history, newest last', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    p.item('Card payments', e1);
    expect(p.cli(['backlog', 'epic', 'status', e1, '--state', 'at-risk', '--json']).code).toBe(0);
    expect(p.cli(['backlog', 'epic', 'status', e1, '--state', 'on-track', '--note', 'provider fixed', '--json']).code)
      .toBe(0);
    const epic = epicOf(p.cli, e1);
    expect(epic.status).toMatchObject({ state: 'on-track', note: 'provider fixed' });
    expect(epic.statusHistory!.map((entry) => entry.state)).toEqual(['at-risk', 'on-track']);
    // Review F3: the history survives the backlog writes that do not touch it.
    const history = JSON.stringify(epic.statusHistory);
    const added = p.item('Refunds', e1);
    expect(p.cli(['backlog', 'move', added, '--top', '--json']).code).toBe(0);
    expect(p.cli(['backlog', 'epic', 'edit', e1, '--goal', 'Customers pay', '--json']).code).toBe(0);
    expect(JSON.stringify(epicOf(p.cli, e1).statusHistory)).toBe(history);
  }, 120000);

  it('negative: with roles.yaml a person who is not a product-owner is refused with missing_role', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    write(path.join(p.root, 'openspec/roles.yaml'), ['version: 1', 'signing: off', 'people:',
      '  maria: { name: Maria Ruiz, emails: [maria@nw.example] }', '  bob: { name: Bob Stone, emails: [bob@nw.example] }',
      'roles:', '  product-owner: [bob]', ''].join('\n'));
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    const refused = p.cli(['backlog', 'epic', 'status', e1, '--state', 'blocked', '--json']);
    expect(refused.code).toBe(1);
    expect(code(refused)).toBe('missing_role');
    expect(read(file)).toBe(before);
  }, 120000);

  it('negative: an assessment changes no item status, order or epic membership', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const e2 = p.epic('Search');
    p.item('Card payments', e1);
    p.item('Filters', e2);
    p.item('Gift cards', e1);
    const before = withoutStatus(p.root);
    // Status, order and epic of every item; `line` is a file position and moves with the new Status line.
    const items = () => (p.cli(['backlog', 'list', '--json']).json().items as Array<Record<string, unknown>>)
      .map((entry) => `${entry.id} ${entry.status} ${entry.epic}`);
    const listed = items();
    expect(p.cli(['backlog', 'epic', 'status', e1, '--state', 'blocked', '--note', 'waiting on legal']).code).toBe(0);
    expect(withoutStatus(p.root)).toBe(before);
    expect(items()).toEqual(listed);
    expect(epicOf(p.cli, e2).status).toBeUndefined();
  }, 120000);

  it('negative: an unknown state, an unknown epic and a note that is not plain text are refused; nothing is written', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    const cases: Array<[string[], string]> = [
      [['backlog', 'epic', 'status', e1, '--state', 'late', '--json'], 'invalid_option'],
      [['backlog', 'epic', 'status', e1, '--json'], 'invalid_option'],
      [['backlog', 'epic', 'status', 'E99', '--state', 'blocked', '--json'], 'unknown_epic'],
      [['backlog', 'epic', 'status', e1, '--state', 'blocked', '--note', 'a\u001b[2Jb', '--json'], 'invalid_option'],
      [['backlog', 'epic', 'status', e1, '--state', 'blocked', '--note', 'two\nlines', '--json'], 'invalid_option'],
    ];
    for (const [args, expected] of cases) {
      const refused = p.cli(args);
      expect(refused.code, args.join(' ')).toBe(1);
      expect(code(refused), args.join(' ')).toBe(expected);
    }
    expect(read(file)).toBe(before);
  }, 120000);

  it('negative: an agent cannot use the person\'s command and is pointed to it, with or without a token', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const granted = grant(p.cli, e1, ['epic-status']);
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    for (const token of [undefined, granted.token]) {
      const refused = p.agent(token)(['backlog', 'epic', 'status', e1, '--state', 'blocked', '--json']);
      expect(refused.code).toBe(1);
      expect(code(refused)).toBe('agent_cannot_prioritize');
    }
    expect(read(file)).toBe(before);
  }, 120000);
});

describe('B383: the named agent records an epic status under its mandate', () => {
  it('an assessment by the coordinator shows its name, the mandate id and the counts, and spends one use', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    p.item('Card payments', e1);
    const granted = grant(p.cli, e1, ['epic-status']);
    const set = p.agent(granted.token)(['mandate', 'epic-status', e1, '--state', 'on-track', '--note', 'all green',
      '--json']);
    expect(set.code, set.stdout + set.stderr).toBe(0);
    expect(epicOf(p.cli, e1).status).toMatchObject({ state: 'on-track', note: 'all green', by: COORDINATOR,
      mandate: granted.id, counts: { open: 1, inProgress: 0, done: 0, dropped: 0 } });
    const list = p.cli(['mandate', 'list', '--json']).json().mandates as Array<{ id: string; left: number }>;
    expect(list.find((entry) => entry.id === granted.id)!.left).toBe(4);
    expect(set.json().mandate, 'review F6: the agent sees the uses left').toEqual({ id: granted.id, left: 4 });
    const logged = records(p.root).filter((record) => record.event === 'backlog.epic.status');
    expect(logged).toHaveLength(1);
    expect(logged[0].mandate?.id).toBe(granted.id);
    expect(logged[0].agent).toBe(COORDINATOR);
  }, 120000);

  it('negative: a mandate without epic-status, an epic outside it, a wrong token and a person are refused', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const e2 = p.epic('Search');
    const moveOnly = grant(p.cli, e1, ['move']);
    const statusOnly = grant(p.cli, e1, ['epic-status']);
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    const args = (epic: string) => ['mandate', 'epic-status', epic, '--state', 'blocked', '--json'];
    const cases: Array<[ReturnType<typeof runCli>, string]> = [
      [p.agent(moveOnly.token)(args(e1)), 'mandate_decision_not_allowed'],
      [p.agent(statusOnly.token)(args(e2)), 'mandate_out_of_scope'],
      [p.agent('not-a-token')(args(e1)), 'mandate_token_invalid'],
      [p.cli(args(e1)), 'mandate_not_agent'],
    ];
    for (const [refused, expected] of cases) {
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(code(refused)).toBe(expected);
    }
    expect(read(file)).toBe(before);
    const list = p.cli(['mandate', 'list', '--json']).json().mandates as Array<{ id: string; left: number }>;
    expect(list.map((entry) => entry.left)).toEqual([5, 5]);
    expect(records(p.root).filter((record) => record.event === 'backlog.epic.status')).toEqual([]);
  }, 120000);

  it('negative: a mandate with epic-status opens no move or drop', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const first = p.item('Card payments', e1);
    const second = p.item('Gift cards', e1);
    const granted = grant(p.cli, e1, ['epic-status']);
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    const moved = p.agent(granted.token)(['mandate', 'move', second, '--before', first, '--json']);
    expect(code(moved)).toBe('mandate_decision_not_allowed');
    const dropped = p.agent(granted.token)(['mandate', 'drop', first, '--note', 'x', '--json']);
    expect(code(dropped)).toBe('mandate_decision_not_allowed');
    expect(read(file)).toBe(before);
    const list = p.cli(['mandate', 'list', '--json']).json().mandates as Array<{ left: number }>;
    expect(list[0].left).toBe(5);
  }, 120000);
});
