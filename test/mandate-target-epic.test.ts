import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, read, runCli, tempDir } from './helpers.js';

/**
 * A mandated move stays inside the mandate's epics at both ends: the item's epic and the epic it is moved into,
 * whether that epic is named by --epic or reached through --before or --after an item of another epic. A refused
 * move spends no use and leaves the backlog as it was.
 */

const AGENT = 'agent-space-coordinator';

type Cli = (args: string[]) => ReturnType<typeof runCli>;

function project() {
  const root = tempDir('sdlc-mandate-target-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(tempDir('sdlc-home-'));
  const cli: Cli = (args) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const epic = (title: string) => cli(['backlog', 'epic', 'add', title, '--json']).json().epic.id as string;
  const item = (title: string, epicId?: string) =>
    cli(['backlog', 'add', title, ...(epicId ? ['--epic', epicId] : []), '--json']).json().item.id as string;
  const e1 = epic('Checkout');
  const e2 = epic('Payments');
  const e3 = epic('Later');
  const grant = cli(['mandate', 'grant', '--agent', AGENT, '--decision', 'move', '--epic', e1, '--epic', e2,
    '--count', '10', '--expires', '7d', '--json']);
  expect(grant.code, grant.stdout + grant.stderr).toBe(0);
  const token = grant.json().token as string;
  const agent: Cli = (args) => runCli(args, root, { ...person, SDLC_AGENT: AGENT, SDLC_MANDATE_TOKEN: token });
  const left = () => cli(['mandate', 'list', '--json']).json().mandates[0].left as number;
  const epicOf = (id: string) => {
    const items = cli(['backlog', 'list', '--json']).json().items as Array<{ id: string; epic?: string }>;
    return items.find((entry) => entry.id === id)?.epic;
  };
  const backlog = () => read(path.join(root, 'openspec/backlog.md'));
  return { root, person, cli, agent, item, left, epicOf, backlog, e1, e2, e3 };
}

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

describe('a mandated move checks the epic it moves the item into', () => {
  it('negative: --epic outside the mandate is refused, spends no use and changes nothing', () => {
    const p = project();
    const moved = p.item('Gift cards', p.e1);
    const before = p.backlog();
    const r = p.agent(['mandate', 'move', moved, '--epic', p.e3, '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toBe('mandate_out_of_scope');
    expect(r.json().status[0].message).toContain(p.e3);
    expect(p.epicOf(moved)).toBe(p.e1);
    expect(p.left()).toBe(10);
    expect(p.backlog()).toBe(before);
  }, 120000);

  it('negative: --before or --after an item of another epic or of no epic is refused the same way', () => {
    const p = project();
    const moved = p.item('Gift cards', p.e1);
    const later = p.item('Pay by fax', p.e3);
    const loose = p.item('Dark mode');
    const before = p.backlog();
    const cases: Array<[string[], string]> = [
      [['--before', later], p.e3],
      [['--after', later], p.e3],
      [['--before', loose], 'no epic'],
      [['--after', loose], 'no epic'],
    ];
    for (const [target, named] of cases) {
      const r = p.agent(['mandate', 'move', moved, ...target, '--json']);
      expect(r.code, target.join(' ')).not.toBe(0);
      expect(code(r)).toBe('mandate_out_of_scope');
      expect(r.json().status[0].message, target.join(' ')).toContain(named);
    }
    expect(p.epicOf(moved)).toBe(p.e1);
    expect(p.left()).toBe(10);
    expect(p.backlog()).toBe(before);
  }, 120000);

  it('negative: a wrong token is reported before an unknown item beside, and neither spends a use', () => {
    const p = project();
    const moved = p.item('Gift cards', p.e1);
    const wrong = runCli(['mandate', 'move', moved, '--before', 'B999', '--json'], p.root,
      { ...p.person, SDLC_AGENT: AGENT, SDLC_MANDATE_TOKEN: 'not-the-token' });
    expect(wrong.code).not.toBe(0);
    expect(code(wrong)).toBe('mandate_token_invalid');
    const unknown = p.agent(['mandate', 'move', moved, '--before', 'B999', '--json']);
    expect(unknown.code).not.toBe(0);
    expect(code(unknown)).toBe('unknown_backlog_item');
    expect(p.epicOf(moved)).toBe(p.e1);
    expect(p.left()).toBe(10);
  }, 120000);

  it('a move into another covered epic, or within one, passes and spends one use each', () => {
    const p = project();
    const moved = p.item('Gift cards', p.e1);
    const other = p.item('Coupons', p.e1);
    const payments = p.item('Wallets', p.e2);
    const intoE2 = p.agent(['mandate', 'move', moved, '--epic', p.e2, '--json']);
    expect(intoE2.code, intoE2.stdout + intoE2.stderr).toBe(0);
    expect(p.epicOf(moved)).toBe(p.e2);
    const top = p.agent(['mandate', 'move', other, '--top', '--json']);
    expect(top.code, top.stdout + top.stderr).toBe(0);
    const beside = p.agent(['mandate', 'move', other, '--after', payments, '--json']);
    expect(beside.code, beside.stdout + beside.stderr).toBe(0);
    expect(p.epicOf(other)).toBe(p.e2);
    expect(p.left()).toBe(7);
  }, 120000);
});
