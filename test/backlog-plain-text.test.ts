import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIssueList } from '../src/core/backlog-issues.js';
import { isPlainText, plainText } from '../src/core/plain-text.js';
import { git, humanEnv, initGitRepo, REPO_ROOT, runCli, tempDir } from './helpers.js';

/**
 * B387: backlog titles, goals and source references are plain text. Oracle: the backlog item's acceptance (an ESC
 * sequence or U+202E in a source or title is refused with invalid_option; letters of any script and inner spaces
 * are kept) and review round 2 of mandates-round-two F3 (invisible format characters are refused, the joiners that
 * scripts need are kept) and F8 (a mandated drop note is plain text, like a revoke note).
 */

const ESC = '\u001b[31m';
const RLO = '\u202e';
const LETTERS = '\u0437\u0430\u043a\u0430\u0437 \u6ce8\u6587 \u0637\u0644\u0628';

function project() {
  const root = tempDir('sdlc-plain-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  git(root, ['commit', '--allow-empty', '-qm', 'init']);
  const cli = (args: string[]) => runCli(args, root, env);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  return { root, cli, env };
}

const codeOf = (r: ReturnType<typeof runCli>) => r.json().status[0].code;
const source = (ref: string) => ['--source-type', 'other', '--source-ref', ref];

describe('B387: backlog text is plain', () => {
  it('an ESC sequence or U+202E in a title, goal or source is refused with invalid_option; nothing is written', () => {
    const { root, cli } = project();
    const epic = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
    const item = cli(['backlog', 'add', 'Card payments', '--outcome', 'o', '--accept', 'a', '--json']).json().item.id;
    const file = path.join(root, 'openspec', 'backlog.md');
    const before = fs.readFileSync(file);
    const attempts: string[][] = [];
    for (const bad of [`x${ESC}y`, `x${RLO}y`]) {
      attempts.push(
        ['backlog', 'add', bad, '--outcome', 'o', '--accept', 'a', '--json'],
        ['backlog', 'add', 'Fine', '--outcome', 'o', '--accept', 'a', ...source(bad), '--json'],
        ['backlog', 'epic', 'add', bad, '--json'],
        ['backlog', 'epic', 'add', 'Fine', '--goal', bad, '--json'],
        ['backlog', 'epic', 'add', 'Fine', ...source(bad), '--json'],
        ['backlog', 'edit', item, '--title', bad, '--json'],
        ['backlog', 'epic', 'edit', epic, '--title', bad, '--json'],
        ['backlog', 'epic', 'edit', epic, '--goal', bad, '--json'],
        // Review F8: a drop note, the person's and the mandated one, goes through the same check.
        ['backlog', 'drop', item, '--note', bad, '--json'],
      );
    }
    for (const args of attempts) {
      const r = cli(args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(codeOf(r), args.join(' ')).toBe('invalid_option');
      expect(r.stdout + r.stderr, 'the message does not echo the control').not.toMatch(/[\u001b\u202e]/);
    }
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  }, 240000);

  it('negative: letters of any script, inner spaces and a tab are kept', () => {
    const { cli } = project();
    const title = `${LETTERS}  with  spaces`;
    const added = cli(['backlog', 'add', title, '--outcome', 'o\tp', '--accept', 'a', ...source(`doc ${LETTERS}`),
      '--json']);
    expect(added.code, added.stdout + added.stderr).toBe(0);
    expect(added.json().item.title).toBe(title);
    const epic = cli(['backlog', 'epic', 'add', LETTERS, '--goal', `goal ${LETTERS}`, '--json']);
    expect(epic.code, epic.stdout + epic.stderr).toBe(0);
    expect(epic.json().epic.title).toBe(LETTERS);
  }, 120000);
});

describe('B387 review round 1: imports and the mandated drop', () => {
  it('a mandated drop note that is not plain text is refused, the use is given back, the backlog is unchanged', () => {
    const { root, cli, env } = project();
    const epic = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
    const item = cli(['backlog', 'add', 'Card payments', '--epic', epic, '--json']).json().item.id as string;
    const granted = cli(['mandate', 'grant', '--agent', 'coordinator', '--decision', 'drop', '--epic', epic,
      '--count', '2', '--expires', '7d', '--json']);
    expect(granted.code, granted.stdout + granted.stderr).toBe(0);
    const file = path.join(root, 'openspec', 'backlog.md');
    const before = fs.readFileSync(file);
    const agentEnv = { SDLC_AGENT: 'coordinator', SDLC_MANDATE_TOKEN: granted.json().token as string };
    for (const bad of [`x${ESC}y`, 'x\u200by']) {
      const r = runCli(['mandate', 'drop', item, '--note', bad, '--json'], root, { ...env, ...agentEnv });
      expect(r.code, r.stdout + r.stderr).toBe(1);
      expect(codeOf(r)).toBe('invalid_option');
      expect(r.stdout + r.stderr, 'the message does not echo the control').not.toMatch(/[\u001b\u200b]|\\u001b/);
    }
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    const left = cli(['mandate', 'list', '--json']).json().mandates[0].left;
    expect(left, 'both uses are given back').toBe(2);
  }, 180000);

  it('a BMAD import with a title that is not plain text writes nothing', () => {
    const { root, cli } = project();
    const target = path.join(root, '_bmad-output', 'plain');
    fs.cpSync(path.join(REPO_ROOT, 'test', 'fixtures', 'bmad', 'checkout'), target, { recursive: true });
    // The second epic's first story: the first epic and its stories would be written before it.
    const tickets = path.join(target, 'epic-cart-rules', 'tickets.toml');
    const text = fs.readFileSync(tickets, 'utf8');
    fs.writeFileSync(tickets, text.replace('Change item quantity', 'Change item \u200b quantity'));
    const file = path.join(root, 'openspec', 'backlog.md');
    const before = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
    const r = cli(['import', 'bmad', '_bmad-output/plain', '--to-backlog', '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(1);
    expect(codeOf(r)).toBe('invalid_option');
    const after = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
    expect(after?.toString('utf8'), 'no epic and no first item stay behind').toBe(before?.toString('utf8'));
  }, 120000);

  it('an issue title or an alert title is made plain instead of refusing the import', () => {
    const listed = parseIssueList([
      { number: 7, title: 'Pay\u200bment \u200ffails', state: 'open' },
      { number: 8, title: 'Fine \u0437\u0430\u043a\u0430\u0437' },
    ]);
    expect(listed.map((issue) => issue.title)).toEqual(['Pay ment fails', 'Fine \u0437\u0430\u043a\u0430\u0437']);
    expect(plainText(`a${ESC}b\u202e\u{e0001}c`)).toBe('a [31mb c');
    const { root, cli, env } = project();
    const alert = JSON.stringify({ id: 'PD-9', title: 'Checkout \u200f\u202eanswers 500', severity: 'high' });
    const r = runCli(['triage', 'intake', '--json'], root, env, alert);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const titles = cli(['backlog', 'list', '--json']).json().items.map((item: { title: string }) => item.title);
    expect(titles.join('|')).toMatch(/Checkout answers 500/);
  }, 120000);
});

describe('B387 with review F3: invisible format characters are not plain text', () => {
  const refused = ['\u200b', '\u2060', '\u2061', '\u2064', '\ufeff', '\u180e', '\u00ad', '\ufff9', '\ufffb',
    '\u{e0001}', '\u{e007f}', '\u206a', '\u206f'];
  for (const char of refused) {
    it(`refuses U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`, () => {
      expect(isPlainText(`a${char}b`)).toBe(false);
    });
  }

  it('negative: the zero-width joiner and non-joiner that scripts need are kept, and so is a tab', () => {
    expect(isPlainText('\u0645\u200c\u0631')).toBe(true);
    expect(isPlainText('\u0915\u094d\u200d\u0937')).toBe(true);
    expect(isPlainText('a\tb')).toBe(true);
  });

  it('negative: the characters just outside the refused ranges are kept', () => {
    for (const char of ['\u2065', '\u2070', '\u{e0080}', '\u3164']) expect(isPlainText(`a${char}b`)).toBe(true);
  });
});
