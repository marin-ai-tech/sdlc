import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { readMandates, writeMandates, type Mandate as StoredMandate } from '../src/core/mandates.js';
import { processIdentity } from '../src/core/process-identity.js';
import { acquireWriterLock } from '../src/core/writer-lock.js';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B382 review rounds 1 and 2 (change a-person-grants-a-bureaucrat-a-mandate, amendment 1): findings F1-F5, F7-F10
 * and F21-F26 of review.md. Oracles: spec backlog-mandates (a use is spent once and logged, revoke needs no note,
 * the store fails closed), design.md (only the person and the named agent hold the token) and the existing lock
 * and fix-text contracts.
 */

// The store's own reads go through this mock so a test can make one read fail with a chosen code; every other call
// reads as usual. The CLI cases run in child processes and are not affected.
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  return { ...real, readFileSync: vi.fn(real.readFileSync) };
});

const COORDINATOR = 'agent-space-coordinator';
const STORE = 'openspec/mandates.yaml';

type Cli = (args: string[]) => ReturnType<typeof runCli>;
type Mandate = { id: string; left: number; state: string };
type LogRecord = { event: string; detail?: string; mandate?: { id: string } };

function project() {
  const root = tempDir('sdlc-mandate-review-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(tempDir('sdlc-home-'));
  const cli: Cli = (args) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const epic = (title: string) => cli(['backlog', 'epic', 'add', title, '--json']).json().epic.id as string;
  const item = (title: string, epicId: string) =>
    cli(['backlog', 'add', title, '--epic', epicId, '--json']).json().item.id as string;
  const agent = (token: string): Cli => (args) =>
    runCli(args, root, { ...person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: token });
  return { root, person, cli, epic, item, agent };
}

function grant(cli: Cli, epics: string[], extra: string[] = []) {
  const args = ['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--decision', 'drop',
    ...epics.flatMap((id) => ['--epic', id]), '--count', '10', '--expires', '7d', ...extra, '--json'];
  const result = cli(args);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return { id: result.json().mandate.id as string, token: result.json().token as string };
}

function mandates(cli: Cli): Mandate[] {
  const list = cli(['mandate', 'list', '--json']);
  expect(list.code, list.stdout + list.stderr).toBe(0);
  return list.json().mandates as Mandate[];
}

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

function records(root: string): LogRecord[] {
  const file = path.join(root, 'openspec', '.sdlc', 'log.jsonl');
  return read(file).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as LogRecord);
}

function storeBytes(root: string): string {
  return read(path.join(root, STORE));
}

describe('B382 R1 F1: a use is given back only when the backlog is unchanged', () => {
  // The unclosed fence sits in the body of the epic's last item; the move puts the first item after it, so the
  // saved file hides the moved item and the re-read after the save fails.
  it('an open code fence: the move is written, the re-read fails, the use stays spent', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const first = p.item('Gift cards', e1);
    const last = p.item('Pay by fax', e1);
    const file = path.join(p.root, 'openspec', 'backlog.md');
    write(file, read(file).replace('## Unassigned', '```text\nan unclosed note\n\n## Unassigned'));
    const before = read(file);
    const single = grant(p.cli, [e1], ['--count', '1']);
    const used = p.agent(single.token)(['mandate', 'move', first, '--after', last, '--json']);
    expect(used.code, used.stdout + used.stderr).toBe(1);
    expect(code(used)).toBe('unknown_backlog_item');
    expect(read(file), 'the move stands on disk').not.toBe(before);
    expect(mandates(p.cli)[0]).toMatchObject({ id: single.id, left: 0, state: 'spent' });
    const moved = records(p.root).filter((record) => record.event === 'backlog.moved');
    expect(moved, 'R2 F21: the change that stands is logged with its mandate').toHaveLength(1);
    expect(moved[0].mandate?.id).toBe(single.id);
    expect(moved[0].detail).toContain(first);
  }, 120000);

  it('negative: a change that fails before writing gives the use back (move --after B99)', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const first = p.item('Gift cards', e1);
    const granted = grant(p.cli, [e1]);
    const before = read(path.join(p.root, 'openspec', 'backlog.md'));
    const failed = p.agent(granted.token)(['mandate', 'move', first, '--after', 'B99', '--json']);
    expect(failed.code, failed.stdout + failed.stderr).toBe(1);
    expect(read(path.join(p.root, 'openspec', 'backlog.md'))).toBe(before);
    expect(mandates(p.cli)[0].left).toBe(10);
    expect(records(p.root).filter((record) => record.event === 'backlog.moved')).toEqual([]);
  }, 120000);
});

describe('B382 R1 F2: only a missing store is empty', () => {
  it('negative: a store that cannot be read as a file refuses list and grant and stays as it is', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    fs.mkdirSync(path.join(p.root, STORE));
    const listed = p.cli(['mandate', 'list', '--json']);
    expect(listed.code, listed.stdout + listed.stderr).toBe(1);
    expect(code(listed)).toBe('mandates_invalid');
    const granted = p.cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', e1,
      '--count', '1', '--expires', '1d', '--json']);
    expect(granted.code, granted.stdout + granted.stderr).toBe(1);
    expect(code(granted)).toBe('mandates_invalid');
    expect(fs.statSync(path.join(p.root, STORE)).isDirectory()).toBe(true);
    const text = p.cli(['mandate', 'list']);
    expect(text.stdout + text.stderr).toContain(STORE);
    expect(text.stdout + text.stderr, 'R2 F22: an unreadable store is not restored from git').not.toMatch(/restore/i);
    // Round 2 review F2, F5: the message names the cause, and a folder is not sent to retry.
    expect(text.stdout + text.stderr).toContain('EISDIR');
    expect(text.stdout + text.stderr).toMatch(/not a regular file/);
    expect(text.stdout + text.stderr).not.toMatch(/retry/i);
  }, 120000);

  it.each(['EACCES', 'EPERM', 'EBUSY'])('negative: a read that fails with %s refuses instead of reading empty', (err) => {
    const root = tempDir('sdlc-mandate-read-');
    // B391 review round 1 F2: mandates need the ledger, so the project is a git repository.
    initGitRepo(root);
    write(path.join(root, STORE), 'version: 1\nmandates: []\n');
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error(`${err}: simulated`), { code: err });
    });
    expect(() => readMandates(root)).toThrow(expect.objectContaining({ code: 'mandates_invalid' }));
    expect(readMandates(root)).toEqual([]);
  });

  it('negative: the store writer refuses an entry its own parser would refuse and writes nothing', () => {
    const root = tempDir('sdlc-mandate-write-');
    const entry: StoredMandate = {
      id: 'M1', agent: COORDINATOR, decisions: ['move'], epics: ['E01'], count: 1, left: 1,
      expires: new Date(Date.now() + 3600 * 1000).toISOString(), grantedBy: 'Maria Ruiz <maria@nw.example>',
      grantedAt: new Date().toISOString(), tokenSha256: 'a'.repeat(64),
    };
    expect(() => writeMandates(root, [entry])).toThrow(expect.objectContaining({ code: 'mandates_invalid' }));
    expect(fs.existsSync(path.join(root, STORE))).toBe(false);
  });
});

function verifyProbe(p: ReturnType<typeof project>): string {
  const out = tempDir('sdlc-mandate-probe-');
  const script = path.join(out, 'probe.cjs').split(path.sep).join('/');
  const seen = path.join(out, 'seen.txt');
  write(script, [
    "const fs = require('node:fs');",
    `fs.writeFileSync(${JSON.stringify(seen)}, process.env.SDLC_MANDATE_TOKEN ?? 'none');`,
  ].join('\n'));
  const file = path.join(p.root, 'openspec', 'sdlc.yaml');
  const config = parse(read(file)) as Record<string, unknown>;
  const commands = [{ name: 'probe', run: `node ${script}` }];
  config.verify = { ...(config.verify as Record<string, unknown>), commands };
  write(file, stringify(config));
  const created = p.cli(['new', 'probe-token', '--json']);
  expect(created.code, created.stdout + created.stderr).toBe(0);
  return seen;
}

describe('B382 R1 F3: no process sdlc starts inherits the token', () => {
  it('a verify check run with SDLC_MANDATE_TOKEN set does not see it', () => {
    const p = project();
    const seen = verifyProbe(p);
    const token = 'T'.repeat(43);
    const verify = runCli(['verify', '--change', 'probe-token', '--json'], p.root,
      { ...p.person, SDLC_MANDATE_TOKEN: token });
    expect(verify.code, verify.stdout + verify.stderr).toBe(0);
    expect(fs.existsSync(seen), 'the check ran').toBe(true);
    expect(read(seen)).toBe('none');
  }, 180000);
});

describe('B382 R1 F4: a grant is checked with the store\'s own rules', () => {
  it('negative: an epic E01 is refused, the store is unchanged and the earlier mandate still works', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const open = p.item('Gift cards', e1);
    const file = path.join(p.root, 'openspec', 'backlog.md');
    write(file, `${read(file).replace(/\s*$/, '')}\n\n## E01 Legacy\n`);
    expect(p.cli(['backlog', 'list', '--json']).stdout, 'the backlog holds E01').toContain('"E01"');
    const earlier = grant(p.cli, [e1]);
    const before = storeBytes(p.root);
    const refused = p.cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', 'E01',
      '--count', '1', '--expires', '1d', '--json']);
    expect(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect(code(refused)).toBe('invalid_option');
    expect(storeBytes(p.root)).toBe(before);
    expect(mandates(p.cli).map((entry) => entry.id)).toEqual([earlier.id]);
    const used = p.agent(earlier.token)(['mandate', 'move', open, '--top', '--json']);
    expect(used.code, used.stdout + used.stderr).toBe(0);
  }, 120000);
});

describe('B382 R1 F5: revoke takes an optional note', () => {
  it('revoke without a note stops the next use and is logged', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const open = p.item('Gift cards', e1);
    const granted = grant(p.cli, [e1]);
    const revoked = p.cli(['mandate', 'revoke', granted.id, '--json']);
    expect(revoked.code, revoked.stdout + revoked.stderr).toBe(0);
    expect(code(p.agent(granted.token)(['mandate', 'move', open, '--top', '--json']))).toBe('mandate_revoked');
    expect(records(p.root).filter((record) => record.event === 'mandate.revoked')).toHaveLength(1);
  }, 120000);

  it('a note is trimmed; negative: a note of two lines is refused and the mandate stays active', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const first = grant(p.cli, [e1]);
    const second = grant(p.cli, [e1]);
    const twoLines = p.cli(['mandate', 'revoke', first.id, '--note', 'one\ntwo', '--json']);
    expect(twoLines.code, twoLines.stdout + twoLines.stderr).toBe(1);
    expect(code(twoLines)).toBe('invalid_option');
    expect(mandates(p.cli).find((entry) => entry.id === first.id)?.state).toBe('active');
    expect(p.cli(['mandate', 'revoke', second.id, '--note', '  enough  ', '--json']).code).toBe(0);
    const log = records(p.root).filter((record) => record.event === 'mandate.revoked');
    expect(log.map((record) => record.detail)).toEqual([`${second.id} enough`]);
  }, 120000);

  it('R2: a blank note is no note and a trailing CRLF is trimmed; other control characters are refused', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const [blank, crlf, escape, nel, separator] = [1, 2, 3, 4, 5].map(() => grant(p.cli, [e1]).id);
    expect(p.cli(['mandate', 'revoke', blank, '--note', '   ', '--json']).code).toBe(0);
    expect(p.cli(['mandate', 'revoke', crlf, '--note', 'done\r\n', '--json']).code).toBe(0);
    for (const [id, note] of [[escape, 'a\u001b[2Jb'], [nel, 'a\u0085b'], [separator, 'a\u2028b']]) {
      const refused = p.cli(['mandate', 'revoke', id, '--note', note, '--json']);
      expect(refused.code, JSON.stringify(note)).toBe(1);
      expect(code(refused), JSON.stringify(note)).toBe('invalid_option');
    }
    const log = records(p.root).filter((record) => record.event === 'mandate.revoked');
    expect(log.map((record) => record.detail)).toEqual([blank, `${crlf} done`]);
    const states = mandates(p.cli).filter((entry) => [escape, nel, separator].includes(entry.id));
    expect(states.map((entry) => entry.state)).toEqual(['active', 'active', 'active']);
  }, 120000);

  it('round 2 review F2: a bidi override is refused; a tab and letters of another script are kept', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const [bidi, tab, letters] = [1, 2, 3].map(() => grant(p.cli, [e1]).id);
    const refused = p.cli(['mandate', 'revoke', bidi, '--note', 'a\u202eb', '--json']);
    expect(code(refused)).toBe('invalid_option');
    expect(refused.stdout + refused.stderr).not.toContain('\u202e');
    expect(p.cli(['mandate', 'revoke', tab, '--note', 'a\tb', '--json']).code).toBe(0);
    const other = '\u0437\u0430\u043a\u0430\u0437 \u6ce8\u6587';
    expect(p.cli(['mandate', 'revoke', letters, '--note', other, '--json']).code).toBe(0);
    const log = records(p.root).filter((record) => record.event === 'mandate.revoked');
    expect(log.map((record) => record.detail)).toEqual([`${tab} a\tb`, `${letters} ${other}`]);
    expect(mandates(p.cli).find((entry) => entry.id === bidi)?.state).toBe('active');
  }, 120000);
});

describe('B382 R1 F7: the defence in depth has its own tests', () => {
  it('negative: with roles.yaml a person without the role cannot revoke; the mandate stays active', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    write(path.join(p.root, 'openspec/roles.yaml'), ['version: 1', 'signing: off', 'people:',
      '  maria: { name: Maria Ruiz, emails: [maria@nw.example] }',
      '  bob: { name: Bob Stone, emails: [bob@nw.example] }',
      'roles:', '  product-owner: [maria]', '  engineer: [bob]', ''].join('\n'));
    const granted = grant(p.cli, [e1]);
    git(p.root, ['config', 'user.email', 'bob@nw.example']);
    const bob = p.cli(['mandate', 'revoke', granted.id, '--note', 'mine', '--json']);
    expect(bob.code).toBe(1);
    expect(code(bob)).toBe('missing_role');
    expect(mandates(p.cli)[0].state).toBe('active');
  }, 120000);

  it('negative: a store entry for the fallback name agent makes the store invalid', () => {
    const p = project();
    const future = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    write(path.join(p.root, STORE), stringify({ version: 1, mandates: [{
      id: 'M1', agent: 'agent', decisions: ['move'], epics: ['E1'], count: 1, left: 1, expires: future,
      granted_by: 'Maria Ruiz <maria@nw.example>', granted_at: new Date().toISOString(), token_sha256: 'a'.repeat(64),
    }] }));
    const listed = p.cli(['mandate', 'list', '--json']);
    expect(listed.code).toBe(1);
    expect(code(listed)).toBe('mandates_invalid');
  }, 120000);

  it('the list holds neither the token nor its digest; the grant record names the bounds', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const granted = grant(p.cli, [e1]);
    const digest = createHash('sha256').update(granted.token).digest('hex');
    expect(storeBytes(p.root), 'the store keeps the digest').toContain(digest);
    const listed = p.cli(['mandate', 'list', '--json']);
    expect(listed.stdout).not.toContain(digest);
    expect(listed.stdout).not.toContain(granted.token);
    expect(Object.keys(listed.json().mandates[0]).filter((key) => /token|sha/i.test(key))).toEqual([]);
    const [record] = records(p.root).filter((entry) => entry.event === 'mandate.granted');
    const expires = mandates(p.cli)[0] as Mandate & { expires: string };
    for (const part of [granted.id, COORDINATOR, 'move,drop', e1, 'count 10', expires.expires]) {
      expect(record.detail, part).toContain(part);
    }
  }, 120000);
});

describe('B382 R1 F8: the fix text for a broken store names the file', () => {
  it('negative: no placeholder is left in the refusal', () => {
    const p = project();
    write(path.join(p.root, STORE), 'version: 2\nmandates: []\n');
    const listed = p.cli(['mandate', 'list']);
    expect(listed.code).toBe(1);
    const text = listed.stdout + listed.stderr;
    expect(text).toContain(STORE);
    expect(text).not.toMatch(/\{[a-z0-9_]+\}/i);
  }, 120000);
});

describe('B382 R1 F9: the mandates lock is set up like the board and log locks', () => {
  it('a grant works without openspec/.sdlc and the lock is ignored by git', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    fs.rmSync(path.join(p.root, 'openspec', '.sdlc'), { recursive: true, force: true });
    grant(p.cli, [e1]);
    const ignored = spawnSync('git', ['check-ignore', '-q', 'openspec/.sdlc/mandates.lock'], { cwd: p.root });
    expect(ignored.status).toBe(0);
    const writers = spawnSync('git', ['check-ignore', '-q', 'openspec/.sdlc/mandates.lock.writers/w1'],
      { cwd: p.root });
    expect(writers.status).toBe(0);
  }, 120000);

  it('R2 F25: a project reached through a link from another git tree still grants (the exclude is tidiness)', (ctx) => {
    const p = project();
    const e1 = p.epic('Checkout');
    fs.rmSync(path.join(p.root, 'openspec', '.sdlc', '.gitignore'), { force: true });
    const outer = tempDir('sdlc-mandate-outer-');
    initGitRepo(outer);
    const link = path.join(outer, 'linked');
    try {
      fs.symlinkSync(p.root, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) ctx.skip();
      throw error;
    }
    const granted = runCli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', e1,
      '--count', '1', '--expires', '1d', '--json'], link, p.person);
    expect(granted.code, granted.stdout + granted.stderr).toBe(0);
    expect(mandates(p.cli)).toHaveLength(1);
  }, 120000);

  it('doctor reports a mandates lock left by a process that is gone', () => {
    const p = project();
    const relative = 'openspec/.sdlc/mandates.lock';
    const identity = processIdentity(process.pid);
    expect(identity).toBeTypeOf('string');
    write(path.join(p.root, relative),
      JSON.stringify({ version: 1, pid: process.pid, instance: `${identity}0`, nonce: 'old-instance' }));
    const checks = p.cli(['doctor', '--json']).json().checks as Array<{ check: string; code: string }>;
    expect(checks.find((entry) => entry.check === 'mandates writer')).toMatchObject({ code: 'writer_dead' });
  }, 120000);

  it('negative: while another writer holds the lock a use is refused and the count is unchanged', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const open = p.item('Gift cards', e1);
    const granted = grant(p.cli, [e1]);
    const lease = acquireWriterLock(path.join(p.root, 'openspec/.sdlc/mandates.lock'), 1000);
    const held = (() => {
      try {
        return p.agent(granted.token)(['mandate', 'move', open, '--top', '--json']);
      } finally {
        lease.release();
      }
    })();
    expect(held.code).toBe(1);
    expect(code(held)).toBe('writer_locked');
    expect(mandates(p.cli)[0].left).toBe(10);
  }, 120000);
});

describe('B382 R1 F10: the not-an-agent fix uses the configured cli', () => {
  it('a person running mandate drop is pointed to the configured cli\'s backlog drop', () => {
    const p = project();
    const e1 = p.epic('Checkout');
    const open = p.item('Gift cards', e1);
    const file = path.join(p.root, 'openspec', 'sdlc.yaml');
    const config = parse(read(file)) as Record<string, unknown>;
    write(file, stringify({ ...config, cli: 'npx sdlc' }));
    const refused = p.cli(['mandate', 'drop', open, '--note', 'x', '--json']);
    expect(refused.code).toBe(1);
    expect(code(refused)).toBe('mandate_not_agent');
    expect(JSON.stringify(refused.json().status[0])).toContain(`npx sdlc backlog drop ${open}`);
  }, 120000);
});
