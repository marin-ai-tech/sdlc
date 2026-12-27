import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B386: an import that repeats an epic id, or an entry id within one epic, is refused naming the id before any epic
 * or item is added. Oracle: the backlog item's acceptance (refused naming id 1, the backlog unchanged; distinct ids
 * import as today) and the existing import contract (`invalid_tickets` for a tickets.toml sdlc cannot use).
 */

function project(files: Record<string, string>) {
  const root = tempDir('sdlc-bmad-repeat-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  for (const [name, text] of Object.entries(files)) write(path.join(root, '_bmad-output/init', name), text);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'init']);
  const cli = (args: string[]) => runCli(args, root, env);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  expect(cli(['backlog', 'add', 'Existing item', '--outcome', 'o', '--accept', 'a', '--json']).code).toBe(0);
  return { root, cli };
}

const epic = (id: number, slug: string, title: string) => ['[[epic]]', `id = ${id}`, `slug = "${slug}"`,
  `title = "${title}"`, ''];
const entry = (id: number, title: string) => ['[[entry]]', `id = ${id}`, 'type = "story"', `title = "${title}"`,
  'description = "d"', 'verify = "v"', ''];
const lines = (...parts: string[][]) => parts.flat().join('\n');

function refusedWithoutWrites(files: Record<string, string>, pattern: RegExp): void {
  const { root, cli } = project(files);
  const file = path.join(root, 'openspec', 'backlog.md');
  const before = fs.readFileSync(file);
  for (const extra of [['--dry-run'], []]) {
    const r = cli(['import', 'bmad', '_bmad-output/init', '--to-backlog', ...extra, '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(1);
    expect(r.json().status[0].code).toBe('invalid_tickets');
    expect(r.json().status[0].message).toMatch(pattern);
  }
  expect(fs.readFileSync(file).equals(before)).toBe(true);
}

describe('B386: repeated ids in tickets.toml are refused before anything is written', () => {
  it('two epics with id 1 are refused naming id 1; the backlog is unchanged', () => {
    refusedWithoutWrites({
      'tickets.toml': lines(epic(1, 'epic-a', 'Alpha'), epic(1, 'epic-b', 'Beta')),
      'epic-a/tickets.toml': lines(entry(1, 'A one')),
      'epic-b/tickets.toml': lines(entry(1, 'B one')),
    }, /_bmad-output\/init\/tickets\.toml: epic id 1 /);
  }, 120000);

  it('two entries with id 2 in one epic are refused naming the epic and id 2; the backlog is unchanged', () => {
    refusedWithoutWrites({
      'tickets.toml': lines(epic(1, 'epic-a', 'Alpha'), epic(2, 'epic-b', 'Beta')),
      'epic-a/tickets.toml': lines(entry(1, 'A one')),
      'epic-b/tickets.toml': lines(entry(2, 'B two'), entry(2, 'B two again')),
    }, /_bmad-output\/init\/epic-b\/tickets\.toml: entry id 2\.2 /);
  }, 120000);

  it('repeated entry ids in a single-epic tickets.toml are refused too', () => {
    refusedWithoutWrites({ 'tickets.toml': lines(entry(3, 'One'), entry(3, 'Same id')) },
      /_bmad-output\/init\/tickets\.toml: entry id 1\.3 /);
  }, 120000);

  it('negative: an entry without an id is not a repeat of one with an id', () => {
    const { cli } = project({
      'tickets.toml': lines(entry(1, 'One'), ['[[entry]]', 'type = "story"', 'title = "No id"', '']),
    });
    const r = cli(['import', 'bmad', '_bmad-output/init', '--to-backlog', '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const titles = (cli(['backlog', 'list', '--json']).json().items as Array<{ title: string }>).map((i) => i.title);
    expect(titles).toContain('One');
  }, 120000);

  it('negative: the same entry id in two different epics and distinct epic ids import as today', () => {
    const { cli } = project({
      'tickets.toml': lines(epic(1, 'epic-a', 'Alpha'), epic(2, 'epic-b', 'Beta')),
      'epic-a/tickets.toml': lines(entry(1, 'A one'), entry(2, 'A two')),
      'epic-b/tickets.toml': lines(entry(1, 'B one')),
    });
    const r = cli(['import', 'bmad', '_bmad-output/init', '--to-backlog', '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const list = cli(['backlog', 'list', '--json']).json();
    expect(list.epics.map((e: { title: string }) => e.title)).toEqual(['Alpha', 'Beta']);
    expect((list.items as Array<{ title: string }>).map((i) => i.title).sort())
      .toEqual(['A one', 'A two', 'B one', 'Existing item']);
  }, 120000);
});
