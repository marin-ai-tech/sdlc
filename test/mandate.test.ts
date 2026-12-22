import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { BIN, git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B382 (change a-person-grants-a-bureaucrat-a-mandate), spec backlog-mandates. A person grants a named agent a
 * bounded mandate for backlog move and drop; the agent acts with `sdlc mandate move` / `sdlc mandate drop` only with
 * its name in SDLC_AGENT and the token in SDLC_MANDATE_TOKEN. Oracle: the spec scenarios, one or more cases each.
 */

const COORDINATOR = 'agent-space-coordinator';

const ROLES = ['version: 1', 'signing: off', 'people:',
  '  maria: { name: Maria Ruiz, emails: [maria@nw.example] }',
  '  bob: { name: Bob Stone, emails: [bob@nw.example] }',
  'roles:', '  product-owner: [maria]', '  engineer: [bob]', '  code-owner: [bob]', ''].join('\n');

type Mandate = { id: string; agent: string; decisions: string[]; epics: string[]; count: number; left: number;
  expires: string; state: string; grantedBy?: string };
type Record = { event: string; agent?: string; by?: string; detail?: string;
  mandate?: { id: string; grantedBy: string } };

function project(options: { roles?: boolean } = {}) {
  const root = tempDir('sdlc-mandate-');
  const home = tempDir('sdlc-home-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(home);
  const cli = (args: string[]) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  if (options.roles) write(path.join(root, 'openspec/roles.yaml'), ROLES);
  const epic = (title: string) => cli(['backlog', 'epic', 'add', title, '--json']).json().epic.id as string;
  const item = (title: string, epicId: string, ready: string[] = []) =>
    cli(['backlog', 'add', title, '--epic', epicId, ...ready, '--json']).json().item.id as string;
  const agent = (token: string | undefined, name = COORDINATOR, extra: NodeJS.ProcessEnv = {}) =>
    (args: string[]) => runCli(args, root, {
      ...person, ...extra, SDLC_AGENT: name, ...(token === undefined ? {} : { SDLC_MANDATE_TOKEN: token }),
    });
  return { root, person, cli, epic, item, agent };
}

function grantArgs(epics: string[], extra: string[] = []): string[] {
  const covered = epics.flatMap((id) => ['--epic', id]);
  return ['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--decision', 'drop', ...covered,
    '--count', '10', '--expires', '7d', ...extra, '--json'];
}

function grant(cli: (args: string[]) => ReturnType<typeof runCli>, epics: string[], extra: string[] = []) {
  const result = cli(grantArgs(epics, extra));
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return { id: result.json().mandate.id as string, token: result.json().token as string, raw: result };
}

function mandates(cli: (args: string[]) => ReturnType<typeof runCli>): Mandate[] {
  const list = cli(['mandate', 'list', '--json']);
  expect(list.code, list.stdout + list.stderr).toBe(0);
  return list.json().mandates as Mandate[];
}

function records(root: string): Record[] {
  const file = path.join(root, 'openspec', '.sdlc', 'log.jsonl');
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Record);
}

function statusOf(cli: (args: string[]) => ReturnType<typeof runCli>, id: string): string {
  const items = cli(['backlog', 'list', '--json']).json().items as Array<{ id: string; status: string; epic?: string }>;
  const found = items.find((entry) => entry.id === id)!;
  return `${found.status} ${found.epic ?? ''}`.trim();
}

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

/**
 * Moves one mandate's expiry a minute into the past, as time would. The store's format (design.md, decision 3): a
 * `mandates:` list whose entries carry `id:` and `expires:` (an ISO time) lines.
 */
function expireInStore(root: string, id: string): void {
  const store = path.join(root, 'openspec', 'mandates.yaml');
  const lines = fs.readFileSync(store, 'utf8').split('\n');
  const start = lines.findIndex((line) => new RegExp(`\\bid: ['"]?${id}['"]?\\s*$`).test(line));
  expect(start, `mandate ${id} in the store`).toBeGreaterThanOrEqual(0);
  const offset = lines.slice(start).findIndex((line) => /^\s*expires:/.test(line));
  expect(offset, `expires of ${id}`).toBeGreaterThan(0);
  const past = new Date(Date.now() - 60000).toISOString();
  lines[start + offset] = lines[start + offset].replace(/expires:.*/, `expires: '${past}'`);
  fs.writeFileSync(store, lines.join('\n'));
}

/** Every file under openspec/, as text, to prove a token is nowhere on disk. */
function openspecText(root: string): string {
  const parts: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else parts.push(fs.readFileSync(full, 'latin1'));
    }
  };
  walk(path.join(root, 'openspec'));
  return parts.join('\n');
}

describe('B382 grant: a person grants a bounded mandate and receives its token once', () => {
  it('grant over one epic: id and token, the list shows the bounds and no token', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const granted = grant(p.cli, [e5]);
    expect(granted.id).toMatch(/^M\d+$/);
    expect(granted.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [only] = mandates(p.cli);
    expect(only).toMatchObject({ id: granted.id, agent: COORDINATOR, decisions: ['move', 'drop'], epics: [e5],
      count: 10, left: 10, state: 'active' });
    expect(Date.parse(only.expires) - Date.now()).toBeGreaterThan(6 * 24 * 3600 * 1000);
    expect(JSON.stringify(mandates(p.cli))).not.toContain(granted.token);
    const log = records(p.root).filter((record) => record.event === 'mandate.granted');
    expect(log).toHaveLength(1);
    expect(log[0].by).toContain('maria@nw.example');
  }, 120000);

  it.each([
    ['count 0', ['--count', '0']],
    ['count 101', ['--count', '101']],
    ['expiry past', ['--expires', '2020-01-01T00:00:00Z']],
    ['expiry over 30 days', ['--expires', '31d']],
    ['unknown decision', ['--decision', 'approve']],
    ['unknown epic', ['--epic', 'E99']],
  ])('negative: bounds are refused (%s) and nothing is stored', (_name, override) => {
    const p = project();
    const e5 = p.epic('Checkout');
    const args = grantArgs([e5]);
    for (let i = 0; i < override.length; i += 2) {
      const at = args.indexOf(override[i]);
      if (at >= 0 && override[i] !== '--decision' && override[i] !== '--epic') args[at + 1] = override[i + 1];
      else args.splice(args.length - 1, 0, override[i], override[i + 1]);
    }
    const refused = p.cli(args);
    expect(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect(code(refused)).toBe('invalid_option');
    expect(mandates(p.cli)).toEqual([]);
  }, 120000);

  it('negative: a missing expiry, the fallback name agent, or an unsafe name is refused', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const noExpiry = grantArgs([e5]).filter((arg, i, all) => arg !== '--expires' && all[i - 1] !== '--expires');
    expect(code(p.cli(noExpiry))).toBe('invalid_option');
    for (const name of ['agent', 'agent space', 'x;rm']) {
      const args = grantArgs([e5]);
      args[args.indexOf('--agent') + 1] = name;
      const refused = p.cli(args);
      expect(refused.code, name).toBe(1);
      expect(code(refused), name).toBe('invalid_option');
    }
    expect(mandates(p.cli)).toEqual([]);
  }, 120000);

  it('the token appears only in the grant output: not in the log, list, errors or any file under openspec', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const first = p.item('Pay by card', e5);
    const granted = grant(p.cli, [e5]);
    const use = p.agent(granted.token)(['mandate', 'drop', first, '--note', 'moot', '--json']);
    expect(use.code, use.stdout + use.stderr).toBe(0);
    const wrong = p.agent(granted.token, 'agent-space-analyst')(['mandate', 'drop', first, '--note', 'x', '--json']);
    const listed = p.cli(['mandate', 'list']);
    expect(p.cli(['mandate', 'revoke', granted.id, '--note', 'done', '--json']).code).toBe(0);
    const outputs = [use.stdout, use.stderr, wrong.stdout, wrong.stderr, listed.stdout, listed.stderr];
    for (const text of outputs) expect(text).not.toContain(granted.token);
    expect(openspecText(p.root)).not.toContain(granted.token);
  }, 120000);
});

describe('B382 granting and revoking are human decisions', () => {
  it('negative: an agent cannot grant or revoke, with or without a token, and nothing is stored', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const asAgent = p.agent(undefined, COORDINATOR, { CLAUDECODE: '1' });
    const refused = asAgent(grantArgs([e5]));
    expect(refused.code).toBe(1);
    expect(code(refused)).toBe('agent_cannot_grant');
    expect(mandates(p.cli)).toEqual([]);
    const granted = grant(p.cli, [e5]);
    const revoke = p.agent(granted.token)(['mandate', 'revoke', granted.id, '--note', 'mine', '--json']);
    expect(revoke.code).toBe(1);
    expect(code(revoke)).toBe('agent_cannot_grant');
    expect(mandates(p.cli)[0].state).toBe('active');
  }, 120000);

  it('with roles.yaml only a product-owner grants; without it any person may', () => {
    const p = project({ roles: true });
    const e5 = p.epic('Checkout');
    git(p.root, ['config', 'user.email', 'bob@nw.example']);
    const bob = p.cli(grantArgs([e5]));
    expect(bob.code).toBe(1);
    expect(code(bob)).toBe('missing_role');
    expect(bob.json().status[0].message).toContain('Maria Ruiz');
    git(p.root, ['config', 'user.email', 'maria@nw.example']);
    grant(p.cli, [e5]);
    const open = project();
    git(open.root, ['config', 'user.email', 'bob@nw.example']);
    grant(open.cli, [open.epic('Search')]);
  }, 120000);
});

describe('B382 an agent with the name and the token moves and drops within the mandate', () => {
  it('move an open item of E5 into E9 and drop another; the count drops by two; the log names all three', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const e9 = p.epic('Later');
    const moved = p.item('Gift cards', e5);
    const dropped = p.item('Pay by fax', e5);
    // A move is checked at its destination too (spec backlog-mandates, as modified for B390), so E9 is covered.
    const granted = grant(p.cli, [e5, e9]);
    const coordinator = p.agent(granted.token);
    const move = coordinator(['mandate', 'move', moved, '--epic', e9, '--json']);
    expect(move.code, move.stdout + move.stderr).toBe(0);
    const drop = coordinator(['mandate', 'drop', dropped, '--note', 'nobody faxes', '--json']);
    expect(drop.code, drop.stdout + drop.stderr).toBe(0);
    expect(statusOf(p.cli, moved)).toBe(`open ${e9}`);
    expect(statusOf(p.cli, dropped)).toBe(`dropped ${e5}`);
    expect(mandates(p.cli)[0].left).toBe(8);
    const used = records(p.root).filter((record) => ['backlog.moved', 'backlog.dropped'].includes(record.event));
    expect(used.map((record) => [record.event, record.agent, record.mandate?.id])).toEqual([
      ['backlog.moved', COORDINATOR, granted.id],
      ['backlog.dropped', COORDINATOR, granted.id],
    ]);
    for (const record of used) expect(record.mandate?.grantedBy).toContain('maria@nw.example');
  }, 120000);

  it('negative: each refusal names its reason and changes neither the backlog nor the count', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const e6 = p.epic('Search');
    const open = p.item('Gift cards', e5);
    const outside = p.item('Find by tag', e6);
    const started = p.item('Pay by card', e5, ['--outcome', 'cards paid', '--accept', 'a card payment lands']);
    expect(p.cli(['backlog', 'start', started, '--change', 'pay-by-card', '--json']).code).toBe(0);
    const moveOnly = grant(p.cli, [e5], ['--count', '10']);
    const both = grant(p.cli, [e5]);
    expect(p.cli(['mandate', 'revoke', moveOnly.id, '--note', 'x', '--json']).code).toBe(0);
    const cases: Array<[string, ReturnType<typeof runCli>]> = [
      ['mandate_token_invalid', p.agent(undefined)(['mandate', 'drop', open, '--note', 'x', '--json'])],
      ['mandate_token_invalid', p.agent('A'.repeat(43))(['mandate', 'drop', open, '--note', 'x', '--json'])],
      ['mandate_token_invalid', p.agent(both.token, 'agent-space-analyst')(['mandate', 'drop', open, '--note', 'x',
        '--json'])],
      ['mandate_out_of_scope', p.agent(both.token)(['mandate', 'drop', outside, '--note', 'x', '--json'])],
      ['mandate_item_not_open', p.agent(both.token)(['mandate', 'drop', started, '--note', 'x', '--json'])],
      ['mandate_revoked', p.agent(moveOnly.token)(['mandate', 'drop', open, '--note', 'x', '--json'])],
    ];
    for (const [expected, result] of cases) {
      expect(result.code, expected + result.stdout + result.stderr).toBe(1);
      expect(code(result)).toBe(expected);
    }
    expect(statusOf(p.cli, open)).toBe(`open ${e5}`);
    expect(statusOf(p.cli, outside)).toBe(`open ${e6}`);
    expect(mandates(p.cli).find((entry) => entry.id === both.id)?.left).toBe(10);
  }, 120000);

  it('negative: a decision the mandate does not allow, a spent count and an expired mandate are refused', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const a = p.item('A', e5);
    const b = p.item('B', e5);
    const moveOnly = p.cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', e5,
      '--count', '10', '--expires', '7d', '--json']);
    expect(moveOnly.code, moveOnly.stdout + moveOnly.stderr).toBe(0);
    const notAllowed = p.agent(moveOnly.json().token)(['mandate', 'drop', a, '--note', 'x', '--json']);
    expect(code(notAllowed)).toBe('mandate_decision_not_allowed');
    const single = grant(p.cli, [e5], ['--count', '1']);
    expect(p.agent(single.token)(['mandate', 'move', a, '--top', '--json']).code).toBe(0);
    const spent = p.agent(single.token)(['mandate', 'move', b, '--top', '--json']);
    expect(code(spent)).toBe('mandate_spent');
    const short = grant(p.cli, [e5], ['--expires', '1h']);
    expireInStore(p.root, short.id);
    const expired = p.agent(short.token)(['mandate', 'move', b, '--top', '--json']);
    expect(code(expired)).toBe('mandate_expired');
    expect(statusOf(p.cli, b)).toBe(`open ${e5}`);
  }, 120000);

  it('negative: the fallback agent name never matches a mandate, even with its token', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const open = p.item('Gift cards', e5);
    const granted = grant(p.cli, [e5]);
    const unsafe = p.agent(granted.token, 'agent space')(['mandate', 'drop', open, '--note', 'x', '--json']);
    expect(code(unsafe)).toBe('mandate_token_invalid');
    expect(statusOf(p.cli, open)).toBe(`open ${e5}`);
  }, 120000);

  it('negative: a person does not use mandate commands and is pointed to backlog move and drop', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const open = p.item('Gift cards', e5);
    const granted = grant(p.cli, [e5]);
    const asPerson = runCli(['mandate', 'drop', open, '--note', 'x', '--json'], p.root,
      { ...p.person, SDLC_MANDATE_TOKEN: granted.token });
    expect(asPerson.code).toBe(1);
    expect(code(asPerson)).toBe('mandate_not_agent');
    expect(JSON.stringify(asPerson.json().status[0])).toContain('backlog drop');
    expect(statusOf(p.cli, open)).toBe(`open ${e5}`);
  }, 120000);
});

describe('B382 the decision list is closed', () => {
  it('negative: with an active mandate and its token, every other human decision is refused as before', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const open = p.item('Gift cards', e5);
    const granted = grant(p.cli, [e5]);
    const coordinator = p.agent(granted.token);
    const attempts = [
      ['backlog', 'move', open, '--top', '--json'],
      ['backlog', 'drop', open, '--note', 'x', '--json'],
      ['mandate', 'grant', ...grantArgs([e5]).slice(2)],
      ['tests', 'unlock', '--change', 'none', '--json'],
      ['track', 'set', 'lite', '--change', 'none', '--json'],
      ['license', 'set', 'community', '--json'],
    ];
    for (const args of attempts) {
      const refused = coordinator(args);
      expect(refused.code, args.join(' ')).toBe(1);
      expect(code(refused), args.join(' ')).toMatch(/^agent_cannot_/);
    }
    expect(statusOf(p.cli, open)).toBe(`open ${e5}`);
    expect(mandates(p.cli)).toHaveLength(1);
  }, 120000);

  it('negative: approve, answer and config apply end the same with the token as without it (F6)', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const granted = grant(p.cli, [e5]);
    const attempts = [
      ['approve', 'plan', '--change', 'none', '--json'],
      ['answer', '1', '--change', 'none', '--artifact', 'proposal', '--text', 'yes', '--json'],
      ['config', 'apply', 'P1', '--json'],
    ];
    for (const args of attempts) {
      const withToken = p.agent(granted.token)(args);
      const withoutToken = p.agent(undefined)(args);
      expect(withToken.code, args.join(' ')).toBe(1);
      expect(withoutToken.code, args.join(' ')).toBe(1);
      expect(code(withToken), args.join(' ')).toBe(code(withoutToken));
      expect(code(withToken), args.join(' ')).toMatch(/^agent_cannot_/);
    }
    expect(mandates(p.cli)[0].left).toBe(10);
  }, 120000);
});

describe('B382 a revocation or the expiry ends a mandate at once', () => {
  it('revoke stops the next use; the log names the person; the list shows revoked', () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const open = p.item('Gift cards', e5);
    const granted = grant(p.cli, [e5]);
    const revoked = p.cli(['mandate', 'revoke', granted.id, '--note', 'enough', '--json']);
    expect(revoked.code, revoked.stdout + revoked.stderr).toBe(0);
    const after = p.agent(granted.token)(['mandate', 'move', open, '--top', '--json']);
    expect(code(after)).toBe('mandate_revoked');
    expect(mandates(p.cli)[0].state).toBe('revoked');
    const log = records(p.root).filter((record) => record.event === 'mandate.revoked');
    expect(log).toHaveLength(1);
    expect(log[0].by).toContain('maria@nw.example');
  }, 120000);

  it('two drops race for the last count: exactly one succeeds, the other is mandate_spent', async () => {
    const p = project();
    const e5 = p.epic('Checkout');
    const a = p.item('A', e5);
    const b = p.item('B', e5);
    const granted = grant(p.cli, [e5], ['--count', '1']);
    const env = { ...p.person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: granted.token };
    const run = (id: string) => new Promise<{ code: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [BIN, 'mandate', 'drop', id, '--note', 'race', '--json'],
        { cwd: p.root, env, windowsHide: true });
      let stdout = '';
      child.stdout.on('data', (part) => { stdout += part; });
      const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
      child.once('exit', (exitCode) => { clearTimeout(timer); resolve({ code: exitCode, stdout }); });
    });
    const results = await Promise.all([run(a), run(b)]);
    expect(results.map((result) => result.code).sort()).toEqual([0, 1]);
    const loser = results.find((result) => result.code === 1)!;
    expect(JSON.parse(loser.stdout).status[0].code).toMatch(/^(mandate_spent|writer_locked)$/);
    const states = [statusOf(p.cli, a), statusOf(p.cli, b)].map((state) => state.split(' ')[0]).sort();
    expect(states).toEqual(['dropped', 'open']);
    expect(mandates(p.cli)[0].left).toBe(0);
  }, 120000);
});
