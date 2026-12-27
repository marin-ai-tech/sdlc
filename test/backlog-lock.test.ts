import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/core/config.js';
import { evaluateToolCall, normalizeToolCall } from '../src/core/policy.js';
import { projectPaths } from '../src/core/project.js';
import { acquireWriterLock } from '../src/core/writer-lock.js';
import { BIN, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B385 (+D175), spec backlog-lock. Every command that changes openspec/backlog.md reads, checks and saves it under
 * one writer lock, openspec/.sdlc/backlog.lock, so two additions with one source at the same moment make one epic or
 * item, no id is given twice or lost, and a mandated use holds the backlog while it checks and moves. Oracle: the
 * backlog item's acceptance and the review findings an-epic-takes-a-source F6 and a-mandated-move F2.
 */

const LOCK = 'openspec/.sdlc/backlog.lock';
const COORDINATOR = 'agent-space-coordinator';

type Result = { code: number | null; stdout: string };

function project() {
  const root = tempDir('sdlc-backlog-lock-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(tempDir('sdlc-home-'));
  const cli = (args: string[]) => runCli(args, root, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const start = (args: string[], env: NodeJS.ProcessEnv = person) => new Promise<Result>((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args, '--json'], { cwd: root, env, windowsHide: true });
    let stdout = '';
    child.stdout.on('data', (part) => { stdout += part; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
    child.once('exit', (exitCode) => { clearTimeout(timer); resolve({ code: exitCode, stdout }); });
  });
  return { root, person, cli, start };
}

function code(result: Result): string {
  return JSON.parse(result.stdout).status[0].code as string;
}

function listed(cli: (args: string[]) => ReturnType<typeof runCli>) {
  const json = cli(['backlog', 'list', '--json']).json();
  return { epics: json.epics as Array<{ id: string; title: string }>, items: json.items as Array<{ id: string;
    title: string; status: string }> };
}

describe('B385: additions with one source at the same moment make one epic or item', () => {
  it('three concurrent epic add calls with one source: one epic, the other duplicate_epic', async () => {
    const p = project();
    const args = ['backlog', 'epic', 'add', 'Checkout', '--source-type', 'ticket', '--source-ref', 'AS-7'];
    const results = await Promise.all([p.start(args), p.start(args), p.start(args)]);
    expect(results.map((result) => result.code).sort()).toEqual([0, 1, 1]);
    for (const loser of results.filter((result) => result.code === 1)) expect(code(loser)).toBe('duplicate_epic');
    expect(listed(p.cli).epics.map((epic) => epic.title)).toEqual(['Checkout']);
  }, 180000);

  it('three concurrent backlog add calls with one source: one item, the other duplicate_item', async () => {
    const p = project();
    const args = ['backlog', 'add', 'Card payments', '--source-type', 'ticket', '--source-ref', 'AS-8'];
    const results = await Promise.all([p.start(args), p.start(args), p.start(args)]);
    expect(results.map((result) => result.code).sort()).toEqual([0, 1, 1]);
    for (const loser of results.filter((result) => result.code === 1)) expect(code(loser)).toBe('duplicate_item');
    expect(listed(p.cli).items.map((item) => item.title)).toEqual(['Card payments']);
  }, 180000);

  it('negative: six concurrent additions of different items and epics keep all six, each id once', async () => {
    const p = project();
    const titles = ['A1', 'A2', 'A3'];
    const epics = ['E-one', 'E-two', 'E-three'];
    const results = await Promise.all([
      ...titles.map((title) => p.start(['backlog', 'add', title])),
      ...epics.map((title) => p.start(['backlog', 'epic', 'add', title])),
    ]);
    expect(results.map((result) => result.code)).toEqual([0, 0, 0, 0, 0, 0]);
    const after = listed(p.cli);
    expect(after.items.map((item) => item.title).sort()).toEqual(titles);
    expect(after.epics.map((epic) => epic.title).sort()).toEqual([...epics].sort());
    expect(new Set(after.items.map((item) => item.id)).size).toBe(3);
    expect(new Set(after.epics.map((epic) => epic.id)).size).toBe(3);
  }, 180000);
});

describe('B385: backlog writers wait for the backlog lock', () => {
  it('while another writer holds the lock, backlog add is refused with writer_locked and writes nothing', () => {
    const p = project();
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = fs.existsSync(file) ? read(file) : '';
    fs.mkdirSync(path.join(p.root, 'openspec', '.sdlc'), { recursive: true });
    const lease = acquireWriterLock(path.join(p.root, LOCK), 1000);
    try {
      const refused = p.cli(['backlog', 'add', 'Gift cards', '--json']);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.json().status[0].code).toBe('writer_locked');
    } finally {
      lease.release();
    }
    expect(fs.existsSync(file) ? read(file) : '').toBe(before);
    expect(p.cli(['backlog', 'add', 'Gift cards', '--json']).code).toBe(0);
  }, 120000);

  it('D175: a mandated move waits for the backlog lock too, and spends nothing when refused', () => {
    const p = project();
    const e1 = p.cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
    const first = p.cli(['backlog', 'add', 'A', '--epic', e1, '--json']).json().item.id as string;
    p.cli(['backlog', 'add', 'B', '--epic', e1, '--json']);
    const granted = p.cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', e1,
      '--count', '3', '--expires', '7d', '--json']).json();
    const file = path.join(p.root, 'openspec', 'backlog.md');
    const before = read(file);
    const lease = acquireWriterLock(path.join(p.root, LOCK), 1000);
    try {
      const moved = runCli(['mandate', 'move', first, '--epic', e1, '--json'], p.root,
        { ...p.person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: granted.token as string });
      expect(moved.code, moved.stdout + moved.stderr).toBe(1);
      expect(moved.json().status[0].code).toBe('writer_locked');
    } finally {
      lease.release();
    }
    expect(read(file)).toBe(before);
    const list = p.cli(['mandate', 'list', '--json']).json().mandates as Array<{ left: number }>;
    expect(list[0].left).toBe(3);
  }, 120000);

  for (const mode of ['warn', 'block'] as const) {
    it(`an agent edit or shell write of the lock or its writers folder is refused (${mode})`, () => {
      const root = tempDir('sdlc-backlog-lock-guard-');
      write(path.join(root, 'openspec/sdlc.yaml'), 'version: 1\n');
      const config = defaultConfig();
      config.enforcement.mode = mode;
      const ctx = { paths: projectPaths(root), config };
      const decide = (tool: string, input: Record<string, unknown>) => {
        const result = evaluateToolCall(normalizeToolCall(tool, input, root), ctx);
        return { decision: result.decision, rule: result.decision === 'allow' ? undefined : result.rule };
      };
      const denied = { decision: 'deny', rule: 'state-integrity' };
      expect(decide('Write', { file_path: path.join(root, LOCK), content: 'x' })).toEqual(denied);
      // Review F4: the Edit tool, a file in the writers folder and a path in other case.
      expect(decide('Edit', { file_path: path.join(root, LOCK), old_string: 'a', new_string: 'b' })).toEqual(denied);
      expect(decide('Write', { file_path: path.join(root, `${LOCK}.writers`, 'w1'), content: 'x' })).toEqual(denied);
      expect(decide('Write', { file_path: path.join(root, LOCK.toUpperCase()), content: 'x' })).toEqual(denied);
      for (const command of [`rm ${LOCK}`, `echo x > ${LOCK}`, `rm -rf ${LOCK}.writers`]) {
        expect(decide('Bash', { command }), command).toEqual(denied);
      }
      expect(decide('Bash', { command: `cat ${LOCK}` }), 'negative: reading is allowed').toEqual({ decision: 'allow',
        rule: undefined });
    });
  }

  it('review F1, F3, F4: every backlog writer is refused while the lock is held and writes nothing', () => {
    const p = project();
    const ready = ['--outcome', 'o', '--accept', 'a', '--json'];
    const e1 = p.cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
    const open = p.cli(['backlog', 'add', 'Open one', '--epic', e1, ...ready]).json().item.id as string;
    const linkable = p.cli(['backlog', 'add', 'Link one', '--epic', e1, ...ready]).json().item.id as string;
    const toArchive = p.cli(['backlog', 'add', 'Archive one', '--epic', e1, ...ready]).json().item.id as string;
    const toDrop = p.cli(['backlog', 'add', 'Drop one', '--epic', e1, ...ready]).json().item.id as string;
    expect(p.cli(['backlog', 'start', toArchive, '--change', 'archive-one', '--json']).code).toBe(0);
    expect(p.cli(['backlog', 'start', toDrop, '--change', 'drop-one', '--json']).code).toBe(0);
    expect(p.cli(['new', 'bare-change', '--json']).code).toBe(0);
    const backlog = path.join(p.root, 'openspec', 'backlog.md');
    const changes = path.join(p.root, 'openspec', 'changes');
    const before = read(backlog);
    const folders = fs.readdirSync(changes).sort();
    const writers: string[][] = [
      ['backlog', 'add', 'New one'],
      ['backlog', 'epic', 'add', 'Search'],
      ['backlog', 'edit', open, '--title', 'Renamed'],
      ['backlog', 'epic', 'edit', e1, '--title', 'Renamed'],
      ['backlog', 'epic', 'status', e1, '--state', 'blocked'],
      ['backlog', 'move', open, '--top'],
      ['backlog', 'drop', open, '--note', 'not needed'],
      ['backlog', 'start', open, '--change', 'started-now'],
      ['backlog', 'link', linkable, '--change', 'bare-change'],
      ['archive', 'archive-one', '--yes', '--force', '--note', 'test'],
      ['drop', 'drop-one', '--note', 'not needed'],
    ];
    const lease = acquireWriterLock(path.join(p.root, LOCK), 1000);
    try {
      for (const args of writers) {
        const refused = p.cli([...args, '--json']);
        expect(refused.code, args.join(' ')).toBe(1);
        expect(refused.json().status[0].code, args.join(' ')).toBe('writer_locked');
      }
    } finally {
      lease.release();
    }
    expect(read(backlog)).toBe(before);
    expect(fs.readdirSync(changes).sort(), 'no change was created, archived or dropped').toEqual(folders);
    expect(read(path.join(changes, 'bare-change', '.sdlc.yaml'))).not.toMatch(/backlog/);
  }, 600000);

  it('review F4: doctor reports a held backlog lock', () => {
    const p = project();
    expect(p.cli(['backlog', 'add', 'Gift cards', '--json']).code).toBe(0);
    const lease = acquireWriterLock(path.join(p.root, LOCK), 1000);
    try {
      const doctor = p.cli(['doctor', '--json']);
      const checks = doctor.json().checks as Array<{ check: string }>;
      expect(checks.map((entry) => entry.check)).toContain('backlog writer');
    } finally {
      lease.release();
    }
  }, 120000);

  it('the lock is kept out of git status', () => {
    const p = project();
    expect(p.cli(['backlog', 'add', 'Gift cards', '--json']).code).toBe(0);
    const ignored = spawnSync('git', ['check-ignore', '-q', LOCK], { cwd: p.root });
    expect(ignored.status, 'the lock is in the local git exclude').toBe(0);
    const writers = spawnSync('git', ['check-ignore', '-q', `${LOCK}.writers/w1`], { cwd: p.root });
    expect(writers.status, 'the writers folder is in the local git exclude').toBe(0);
  }, 120000);
});
