import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, runCli, tempDir } from './helpers.js';

/**
 * B381: `sdlc backlog epic add` takes `--source-type` and `--source-ref` like `backlog add`. An open epic with the
 * same source refuses a second one with `duplicate_epic` and names it, so a caller that lost the answer can repeat
 * the call or find the epic by its source. `backlog list --json` shows the source of each epic.
 */

function project() {
  const root = tempDir('sdlc-epic-source-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const cli = (args: string[]) => runCli(args, root, env);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  return { root, cli };
}

const SOURCE = ['--source-type', 'ticket', '--source-ref', 'AS-7'];

type ListedEpic = { id: string; title: string; source?: string };

function epics(cli: ReturnType<typeof project>['cli']): ListedEpic[] {
  const list = cli(['backlog', 'list', '--json']);
  expect(list.code, list.stdout + list.stderr).toBe(0);
  return list.json().epics as ListedEpic[];
}

describe('backlog epic add with a source', () => {
  it('a second epic with the same source is refused with duplicate_epic naming the first; one epic exists', () => {
    const { cli } = project();
    const first = cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']);
    expect(first.code, first.stdout + first.stderr).toBe(0);
    const id = first.json().epic.id as string;
    expect(id).toMatch(/^E\d+$/);
    const second = cli(['backlog', 'epic', 'add', 'Checkout again', ...SOURCE, '--json']);
    expect(second.code, second.stdout + second.stderr).toBe(1);
    expect(second.json().status[0].code).toBe('duplicate_epic');
    expect(JSON.stringify(second.json().status[0])).toContain(id);
    expect(epics(cli).map((epic) => epic.id)).toEqual([id]);
  }, 120000);

  it('backlog list --json shows the source of each epic', () => {
    const { root, cli } = project();
    expect(cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).code).toBe(0);
    expect(cli(['backlog', 'epic', 'add', 'Search', '--json']).code).toBe(0);
    const listed = epics(cli);
    expect(listed.map((epic) => [epic.title, epic.source])).toEqual([
      ['Checkout', 'ticket AS-7'],
      ['Search', undefined],
    ]);
    expect(fs.readFileSync(path.join(root, 'openspec', 'backlog.md'), 'utf8')).toContain('Source: ticket AS-7');
  }, 120000);

  it('an epic written with a Source line, as the BMAD import writes it, keeps its source in the list', () => {
    const { root, cli } = project();
    expect(cli(['backlog', 'epic', 'add', 'Pricing rules', '--json']).code).toBe(0);
    const file = path.join(root, 'openspec', 'backlog.md');
    const text = fs.readFileSync(file, 'utf8');
    const source = 'bmad _bmad-output/initiative-checkout/epic-pricing-rules';
    fs.writeFileSync(file, text.replace(/(## E\d+ Pricing rules\r?\n)/, `$1Source: ${source}\n`));
    expect(epics(cli).find((epic) => epic.title === 'Pricing rules')?.source).toBe(source);
  }, 120000);

  it('negative: epics without a source are never duplicates, and two different sources make two epics', () => {
    const { cli } = project();
    expect(cli(['backlog', 'epic', 'add', 'Checkout', '--json']).code).toBe(0);
    expect(cli(['backlog', 'epic', 'add', 'Checkout', '--json']).code).toBe(0);
    expect(cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).code).toBe(0);
    const other = cli(['backlog', 'epic', 'add', 'Checkout', '--source-type', 'ticket', '--source-ref', 'AS-8',
      '--json']);
    expect(other.code, other.stdout + other.stderr).toBe(0);
    expect(epics(cli)).toHaveLength(4);
  }, 120000);

  it('negative: a closed epic (every item done or dropped) with the same source is not a duplicate', () => {
    const { cli } = project();
    const first = cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']);
    expect(first.code).toBe(0);
    const epic = first.json().epic.id as string;
    const item = cli(['backlog', 'add', 'Pay by card', '--epic', epic, '--json']);
    expect(item.code, item.stdout + item.stderr).toBe(0);
    const dropped = cli(['backlog', 'drop', item.json().item.id, '--note', 'moot', '--json']);
    expect(dropped.code, dropped.stdout + dropped.stderr).toBe(0);
    const again = cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']);
    expect(again.code, again.stdout + again.stderr).toBe(0);
    expect(epics(cli)).toHaveLength(2);
  }, 120000);

  it('a retry that differs only in surrounding spaces or Unicode form is the same source', () => {
    const { cli } = project();
    const first = cli(['backlog', 'epic', 'add', 'Checkout', '--source-type', 'ticket', '--source-ref', 'AS-7',
      '--json']);
    expect(first.code).toBe(0);
    const spaced = cli(['backlog', 'epic', 'add', 'Checkout', '--source-type', 'ticket', '--source-ref', ' AS-7 ',
      '--json']);
    expect(spaced.code, spaced.stdout + spaced.stderr).toBe(1);
    expect(spaced.json().status[0].code).toBe('duplicate_epic');
    const composed = `Caf${String.fromCharCode(0xe9)}`;
    const decomposed = `Cafe${String.fromCharCode(0x301)}`;
    expect(cli(['backlog', 'epic', 'add', 'Menu', '--source-type', 'ticket', '--source-ref', composed, '--json'])
      .code).toBe(0);
    const again = cli(['backlog', 'epic', 'add', 'Menu', '--source-type', 'ticket', '--source-ref', decomposed,
      '--json']);
    expect(again.code, again.stdout + again.stderr).toBe(1);
    expect(again.json().status[0].code).toBe('duplicate_epic');
    expect(epics(cli).map((epic) => epic.source)).toEqual(['ticket AS-7', `ticket ${composed}`]);
  }, 120000);

  it('backlog add keeps the same trimmed source, and a blank reference is refused for items and epics', () => {
    const { cli } = project();
    const item = cli(['backlog', 'add', 'Order status', '--source-type', 'ticket', '--source-ref', ' GH-42 ',
      '--json']);
    expect(item.code, item.stdout + item.stderr).toBe(0);
    expect(item.json().item.source).toBe('ticket GH-42');
    for (const command of [['backlog', 'add', 'Blank'], ['backlog', 'epic', 'add', 'Blank']]) {
      const blank = cli([...command, '--source-type', 'ticket', '--source-ref', '   ', '--json']);
      expect(blank.code, blank.stdout + blank.stderr).toBe(1);
      expect(blank.json().status[0].code).toBe('invalid_option');
    }
    expect(epics(cli)).toHaveLength(0);
  }, 120000);

  it('an epic closed by done is not a duplicate; an epic with one done and one open item still is', () => {
    const { cli } = project();
    const closed = cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).json().epic.id as string;
    const finished = cli(['backlog', 'add', 'Pay by card', '--epic', closed, '--json']).json().item.id as string;
    const done = cli(['backlog', 'done', finished, '--note', 'shipped', '--json']);
    expect(done.code, done.stdout + done.stderr).toBe(0);
    expect(cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).code).toBe(0);
    const other = ['--source-type', 'ticket', '--source-ref', 'AS-9'];
    const mixed = cli(['backlog', 'epic', 'add', 'Search', ...other, '--json']).json().epic.id as string;
    const one = cli(['backlog', 'add', 'Find by name', '--epic', mixed, '--json']).json().item.id as string;
    expect(cli(['backlog', 'add', 'Find by tag', '--epic', mixed, '--json']).code).toBe(0);
    expect(cli(['backlog', 'done', one, '--note', 'shipped', '--json']).code).toBe(0);
    const repeat = cli(['backlog', 'epic', 'add', 'Search', ...other, '--json']);
    expect(repeat.code, repeat.stdout + repeat.stderr).toBe(1);
    expect(repeat.json().status[0].code).toBe('duplicate_epic');
    expect(JSON.stringify(repeat.json().status[0])).toContain(mixed);
  }, 120000);

  it('negative: a refused epic add writes no backlog.epic.added record', () => {
    const { root, cli } = project();
    expect(cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).code).toBe(0);
    expect(cli(['backlog', 'epic', 'add', 'Checkout', ...SOURCE, '--json']).code).toBe(1);
    const log = fs.readFileSync(path.join(root, 'openspec', '.sdlc', 'log.jsonl'), 'utf8');
    const added = log.split(/\r?\n/).filter((line) => line.includes('"backlog.epic.added"'));
    expect(added).toHaveLength(1);
  }, 120000);

  it('negative: a source type without a reference, or an unknown type, is refused and adds no epic', () => {
    const { cli } = project();
    const half = cli(['backlog', 'epic', 'add', 'Checkout', '--source-type', 'ticket', '--json']);
    expect(half.code).toBe(1);
    expect(half.json().status[0].code).toBe('invalid_option');
    const unknown = cli(['backlog', 'epic', 'add', 'Checkout', '--source-type', 'rumour', '--source-ref', 'x',
      '--json']);
    expect(unknown.code).toBe(1);
    expect(unknown.json().status[0].code).toBe('invalid_option');
    expect(epics(cli)).toHaveLength(0);
  }, 120000);
});
