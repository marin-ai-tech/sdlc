import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/core/config.js';
import { evaluateToolCall, normalizeToolCall } from '../src/core/policy.js';
import { projectPaths } from '../src/core/project.js';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B391 (+D165, D166), owner decision 2026-12-22: an append-only ledger in the git directory (`.git/sdlc/`, outside
 * git history) records each CLI write of `openspec/mandates.yaml`: revocations, spent and returned uses, and the
 * digest of the store written. The ledger wins over the store, and a store whose digest is none the CLI wrote is
 * refused at use as changed outside sdlc. Oracle: the backlog item's acceptance (revoke, commit, revert: still
 * revoked; spend, stash and drop: still spent; a hand-edited store refused at use while a person's grant and revoke
 * still work) and the deferred items D165 and D166. Review round 1: a person accepts a changed store only with
 * --accept-store after reading what changed (owner, 2026-12-23), a revoke reaches a mandate hidden from the store,
 * the ledger is found without the agent's git variables, and the hook guards the ledger folder.
 */

const COORDINATOR = 'agent-space-coordinator';
const STORE = 'openspec/mandates.yaml';
const LEDGER = '.git/sdlc/mandates.jsonl';

function project() {
  const root = tempDir('sdlc-ledger-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(tempDir('sdlc-home-'));
  const cli = (args: string[]) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const e1 = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
  const item = (title: string) => cli(['backlog', 'add', title, '--epic', e1, '--json']).json().item.id as string;
  const agent = (token: string) => (args: string[]) =>
    runCli(args, root, { ...person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: token });
  const grant = (count = 5) => {
    const granted = cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', e1,
      '--count', String(count), '--expires', '7d', '--json']);
    expect(granted.code, granted.stdout + granted.stderr).toBe(0);
    return { id: granted.json().mandate.id as string, token: granted.json().token as string };
  };
  const commit = (message: string, files: string[]) => {
    git(root, ['add', '--', ...files]);
    git(root, ['commit', '-q', '-m', message]);
  };
  return { root, cli, e1, item, agent, grant, commit };
}

type Cli = (args: string[]) => ReturnType<typeof runCli>;

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

function listed(cli: Cli, id: string): { state: string; left: number } {
  const list = cli(['mandate', 'list', '--json']);
  expect(list.code, list.stdout + list.stderr).toBe(0);
  return (list.json().mandates as Array<{ id: string; state: string; left: number }>).find((m) => m.id === id)!;
}

describe('B391: a revocation and a spent use outlive git', () => {
  it('D165: revoke, commit, git revert that commit: the mandate is still refused as revoked', () => {
    const p = project();
    const a = p.item('Gift cards');
    p.item('Refunds');
    const granted = p.grant();
    p.commit('grant', [STORE]);
    expect(p.cli(['mandate', 'revoke', granted.id, '--note', 'done', '--json']).code).toBe(0);
    p.commit('revoke', [STORE]);
    git(p.root, ['revert', '--no-edit', 'HEAD']);
    expect(fs.readFileSync(path.join(p.root, STORE), 'utf8')).not.toMatch(/revoked_at/);
    const moved = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    expect(moved.code, moved.stdout + moved.stderr).toBe(1);
    expect(code(moved)).toBe('mandate_revoked');
    expect(listed(p.cli, granted.id).state).toBe('revoked');
  }, 180000);

  it('D166: spend a use, stash and drop mandates.yaml: the count is still spent', () => {
    const p = project();
    const a = p.item('Gift cards');
    const b = p.item('Refunds');
    const granted = p.grant(1);
    p.commit('grant', [STORE, 'openspec/backlog.md']);
    expect(p.agent(granted.token)(['mandate', 'move', b, '--top', '--json']).code).toBe(0);
    p.commit('move', ['openspec/backlog.md']);
    git(p.root, ['stash', 'push', '--', STORE]);
    git(p.root, ['stash', 'drop']);
    expect(fs.readFileSync(path.join(p.root, STORE), 'utf8')).toMatch(/left: 1/);
    expect(listed(p.cli, granted.id)).toMatchObject({ left: 0, state: 'spent' });
    const again = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    expect(code(again)).toBe('mandate_spent');
  }, 180000);
});

describe('B391: a store changed outside sdlc is refused at use', () => {
  for (const [what, edit] of [
    ['a raised count', (text: string) => text.replace(/count: 2\b/, 'count: 50').replace(/left: 2\b/, 'left: 50')],
    ['an added epic', (text: string) => text.replace(/epics:\n(\s+)- (E\d+)/, 'epics:\n$1- $2\n$1- E99')],
  ] as const) {
    it(`${what} is refused with mandates_store_changed and moves nothing`, () => {
      const p = project();
      const a = p.item('Gift cards');
      const granted = p.grant(2);
      const file = path.join(p.root, STORE);
      const edited = edit(fs.readFileSync(file, 'utf8'));
      expect(edited).not.toBe(fs.readFileSync(file, 'utf8'));
      write(file, edited);
      const backlog = fs.readFileSync(path.join(p.root, 'openspec/backlog.md'));
      const moved = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
      expect(moved.code, moved.stdout + moved.stderr).toBe(1);
      expect(code(moved)).toBe('mandates_store_changed');
      expect(fs.readFileSync(path.join(p.root, 'openspec/backlog.md')).equals(backlog)).toBe(true);
    }, 180000);
  }

  it('negative: a person grants and revokes on a changed store with --accept-store, and a revocation then holds', () => {
    const p = project();
    const a = p.item('Gift cards');
    const first = p.grant(2);
    const file = path.join(p.root, STORE);
    write(file, fs.readFileSync(file, 'utf8').replace(/left: 2\b/, 'left: 1'));
    const grantArgs = ['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', p.e1,
      '--count', '3', '--expires', '7d', '--json'];
    const refused = p.cli(grantArgs);
    expect(refused.code, 'without --accept-store the grant is refused').toBe(1);
    expect(code(refused)).toBe('mandates_store_changed');
    const second = p.cli([...grantArgs, '--accept-store']);
    expect(second.code, second.stdout + second.stderr).toBe(0);
    expect(second.json().storeChanged).toBe(true);
    expect(p.cli(['mandate', 'revoke', first.id, '--json']).code).toBe(0);
    expect(code(p.agent(first.token)(['mandate', 'move', a, '--top', '--json']))).toBe('mandate_revoked');
    const used = p.agent(second.json().token as string)(['mandate', 'move', a, '--top', '--json']);
    expect(used.code, 'the person accepted the store as it is: the new mandate works').toBe(0);
  }, 180000);

  it('negative: without a ledger (a fresh clone) the store is used as it is and the ledger starts', () => {
    const p = project();
    const a = p.item('Gift cards');
    const granted = p.grant(2);
    fs.rmSync(path.join(p.root, LEDGER));
    const moved = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    expect(moved.code, moved.stdout + moved.stderr).toBe(0);
    expect(fs.existsSync(path.join(p.root, LEDGER))).toBe(true);
    expect(listed(p.cli, granted.id).left).toBe(1);
  }, 180000);
});

describe('B391: the ledger itself', () => {
  it('a store emptied by hand does not hand a revoked mandate id to a new grant', () => {
    const p = project();
    const first = p.grant();
    expect(p.cli(['mandate', 'revoke', first.id, '--json']).code).toBe(0);
    write(path.join(p.root, STORE), 'version: 1\nmandates: []\n');
    const second = p.cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', p.e1,
      '--count', '2', '--expires', '7d', '--accept-store', '--json']);
    expect(second.code, second.stdout + second.stderr).toBe(0);
    expect(second.json().mandate.id).not.toBe(first.id);
    expect(listed(p.cli, second.json().mandate.id).state).toBe('active');
  }, 120000);

  it('review F4: a mandate added by hand is named, refused without --accept-store, and starts in the ledger after', () => {
    const p = project();
    const a = p.item('Gift cards');
    const granted = p.grant(2);
    const file = path.join(p.root, STORE);
    const text = fs.readFileSync(file, 'utf8');
    const forged = text.replace(/mandates:\n/, `mandates:\n${forgedEntry(text)}`);
    write(file, forged);
    const listing = p.cli(['mandate', 'list', '--json']);
    expect(listing.json().storeChanges).toMatch(/not granted here: M9/);
    const refused = p.cli(['mandate', 'revoke', granted.id, '--json']);
    expect(code(refused)).toBe('mandates_store_changed');
    expect(refused.stdout + refused.stderr).toMatch(/M9/);
    expect(code(p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']))).toBe('mandates_store_changed');
    expect(fs.readFileSync(file, 'utf8'), 'negative: the refusal writes nothing').toBe(forged);
  }, 180000);
});

/** A mandate entry an agent could write: a copy of M1 under the id M9 with a count of 100. */
function forgedEntry(text: string): string {
  const first = text.split(/\n(?=\s+- id: )/)[1] ?? '';
  return `${first.replace(/id: M1\b/, 'id: M9').replace(/count: \d+/, 'count: 100').replace(/left: \d+/, 'left: 100')}\n`;
}

describe('B391 review round 1: hidden mandates, git variables, projects sharing a repository', () => {
  it('F1: a store stashed during the revoke brings the mandate back revoked', () => {
    const p = project();
    const a = p.item('Gift cards');
    const granted = p.grant(3);
    // What `git stash -u` does to the file: it is gone while the person revokes, and comes back after.
    const aside = path.join(tempDir('sdlc-stash-'), 'mandates.yaml');
    fs.renameSync(path.join(p.root, STORE), aside);
    const list = p.cli(['mandate', 'list', '--json']);
    expect(list.json().notInStore).toEqual([granted.id]);
    const revoked = p.cli(['mandate', 'revoke', granted.id, '--json']);
    expect(revoked.code, revoked.stdout + revoked.stderr).toBe(0);
    fs.renameSync(aside, path.join(p.root, STORE));
    const moved = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    expect(code(moved)).toBe('mandate_revoked');
  }, 180000);

  it('F2: GIT_DIR pointing elsewhere does not hide the ledger, and a moved .git refuses every mandate', () => {
    const p = project();
    const a = p.item('Gift cards');
    const granted = p.grant(3);
    p.commit('grant', [STORE, 'openspec/backlog.md']);
    expect(p.cli(['mandate', 'revoke', granted.id, '--json']).code).toBe(0);
    git(p.root, ['checkout', 'HEAD', '--', STORE]);
    const elsewhere = tempDir('sdlc-other-git-');
    initGitRepo(elsewhere);
    const env = { SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: granted.token, GIT_DIR: path.join(elsewhere, '.git') };
    const moved = runCli(['mandate', 'move', a, '--top', '--json'], p.root, { ...humanEnv(tempDir('h-')), ...env });
    expect(moved.code).toBe(1);
    fs.renameSync(path.join(p.root, '.git'), path.join(p.root, '.g'));
    const outside = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    fs.renameSync(path.join(p.root, '.g'), path.join(p.root, '.git'));
    expect(outside.code).toBe(1);
    expect(code(outside)).toBe('mandates_ledger_unavailable');
  }, 180000);

  it('F5: two projects in one repository keep their own ledgers', () => {
    const top = tempDir('sdlc-two-projects-');
    initGitRepo(top);
    git(top, ['config', 'user.email', 'maria@nw.example']);
    git(top, ['config', 'user.name', 'Maria Ruiz']);
    git(top, ['commit', '-q', '--allow-empty', '-m', 'init']);
    const person = humanEnv(tempDir('sdlc-home-'));
    const files: string[] = [];
    for (const name of ['one', 'two']) {
      const root = path.join(top, name);
      fs.mkdirSync(root);
      const cli = (args: string[]) => runCli(args, root, person);
      expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
      const epic = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
      const granted = cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', epic,
        '--count', '2', '--expires', '7d', '--json']);
      expect(granted.code, granted.stdout + granted.stderr).toBe(0);
      expect(granted.json().mandate.id).toBe('M1');
    }
    for (const entry of fs.readdirSync(path.join(top, '.git', 'sdlc'))) files.push(entry);
    expect(files.sort()).toEqual([expect.stringMatching(/^mandates-[0-9a-f]{16}\.jsonl$/),
      expect.stringMatching(/^mandates-[0-9a-f]{16}\.jsonl$/)]);
    expect(files[0]).not.toBe(files[1]);
  }, 180000);

  it('an append cut short is ignored and dropped; a line that is not a record refuses every mandate', () => {
    const p = project();
    const a = p.item('Gift cards');
    const granted = p.grant(3);
    const ledger = path.join(p.root, LEDGER);
    fs.appendFileSync(ledger, '{"at":"2026-12-23T10:00:00.000Z","kind":"rev');
    expect(listed(p.cli, granted.id).left).toBe(3);
    expect(p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']).code).toBe(0);
    const lines = fs.readFileSync(ledger, 'utf8').split('\n');
    expect(lines.at(-1), 'the file ends with a newline').toBe('');
    expect(lines.slice(0, -1).map((line) => JSON.parse(line).kind)).toEqual(['grant', 'use']);
    fs.appendFileSync(ledger, 'not a record\n');
    const list = p.cli(['mandate', 'list', '--json']);
    expect(list.code).toBe(1);
    expect(code(list)).toBe('mandates_invalid');
    const moved = p.agent(granted.token)(['mandate', 'move', a, '--top', '--json']);
    expect(code(moved)).toBe('mandates_invalid');
  }, 120000);
});

describe('B391: the ledger lives in the git directory and the hook guards it', () => {
  it('a grant writes the ledger under the git directory, outside git status', () => {
    const p = project();
    p.grant();
    const ledger = path.join(p.root, LEDGER);
    expect(fs.existsSync(ledger)).toBe(true);
    const lines = fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(lines.map((record) => record.kind)).toEqual(['grant']);
    expect(lines[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(lines[0].fields, 'the grant holds the digest of its fixed fields').toMatch(/^[0-9a-f]{64}$/);
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: p.root, encoding: 'utf8' }).stdout;
    expect(status).not.toMatch(/mandates\.jsonl/);
  }, 120000);

  for (const mode of ['warn', 'block'] as const) {
    it(`an agent write or delete of the ledger is refused (${mode})`, () => {
      const root = tempDir('sdlc-ledger-guard-');
      write(path.join(root, 'openspec/sdlc.yaml'), 'version: 1\n');
      const config = defaultConfig();
      config.enforcement.mode = mode;
      const ctx = { paths: projectPaths(root), config };
      const decide = (tool: string, input: Record<string, unknown>) => {
        const result = evaluateToolCall(normalizeToolCall(tool, input, root), ctx);
        return { decision: result.decision, rule: result.decision === 'allow' ? undefined : result.rule };
      };
      const denied = { decision: 'deny', rule: 'state-integrity' };
      expect(decide('Write', { file_path: path.join(root, LEDGER), content: '' })).toEqual(denied);
      // Review F3: the folder, globs over it and a project-keyed ledger name.
      const keyed = '.git/sdlc/mandates-0123456789abcdef.jsonl';
      for (const command of [`rm ${LEDGER}`, `echo x > ${LEDGER}`, `truncate -s 0 ${LEDGER}`, 'rm -rf .git/sdlc',
        'rm -rf .git/sd*', 'mv .git/sdlc /tmp/x', `rm ${keyed}`]) {
        expect(decide('Bash', { command }), command).toEqual(denied);
      }
      fs.mkdirSync(path.join(root, '.git', 'sdlc'), { recursive: true });
      write(path.join(root, LEDGER), '');
      expect(decide('Bash', { command: 'rm -rf .git/sd*' }), 'a glob over the folder on disk').toEqual(denied);
      expect(decide('Bash', { command: `cat ${LEDGER}` }), 'negative: reading is allowed').toEqual({
        decision: 'allow', rule: undefined });
    });
  }
});
