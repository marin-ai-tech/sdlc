import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type AgentDouble } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE } from './fixtures/a2a-project.js';
import { git, read, REPO_ROOT, write } from './helpers.js';

// 0.39.1 review round 2 (owner, 2026-12-15, "close the class"): sdlc reads an A2A workspace without letting git walk
// into it. `git add -A` resolved the HEAD of an untracked folder whose .git file the agent wrote (an SMB connection
// to a host the agent chose on Windows). Lead's acceptance test.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const slash = (p: string) => p.replace(/\\/g, '/');
const RLO = '‮';
const DONE = { done: true, reasons: [], gate: 'passed', costUsdEst: null };

async function project() {
  const p = await a2aProject(doubles);
  const send = (task: string) =>
    p.cli(['board', 'send', '--change', CHANGE, '--task', task, '--executor', 'reckon', '--json']);
  const sync = () => p.cli(['board', 'sync', '--json']);
  const task = (id: string) => p.cli(['board', 'list', '--change', CHANGE, '--json']).json().tasks
    .find((t: { id: string }) => t.id === `${CHANGE}#${id}`);
  return { ...p, send, sync, task };
}

function gitOut(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return (r.stdout ?? '').trim();
}

/** Every refusal reason the log holds for A2A results, as one text. */
function refusals(log: Array<Record<string, unknown>>): string {
  return JSON.stringify(log.filter((e) => e.event === 'a2a.result_refused'));
}

describe('0.39.1 round 2: git never walks into the workspace', () => {
  it('G10 an untracked folder with a planted .git refuses the result naming it, and lands nothing', async () => {
    const p = await project();
    const other = path.join(p.root, '.git');
    await p.agent.script({ states: ['WORKING', 'COMPLETED'], writes: {
      'src/greet.js': 'export const farewell = () => "Goodbye";\n',
      'y/f.txt': 'one\n',
      'y/.git': `gitdir: ${slash(other)}\n`,
    }, verdict: { ...DONE, changedFiles: ['src/greet.js'] } });
    const sent = p.send('1.2');
    expect(sent.code, code(sent)).toBe(0);
    const base = p.out(['rev-parse', 'HEAD']);
    p.sync();
    p.sync();
    expect(p.log().some((e) => e.event === 'a2a.result_landed')).toBe(false);
    const refused = refusals(p.log());
    expect(refused).toContain('nested repository');
    expect(refused).toContain('y/');
    expect(p.out(['rev-parse', `sdlc/${CHANGE}/1.2`])).toBe(base);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('G10b no A2A source runs git add on a workspace', () => {
    const dir = path.join(REPO_ROOT, 'src', 'a2a');
    const sources = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));
    const offenders = sources.filter((f) => /\[\s*'add'\s*[,\]]/.test(read(path.join(dir, f))));
    expect(offenders, 'a git add call in src/a2a').toEqual([]);
  });

  it('G11 a stash elsewhere in the repository does not make a clean workspace dirty', async () => {
    const p = await project();
    git(p.root, ['config', 'status.showStash', 'true']);
    write(path.join(p.root, 'scratch-note.txt'), 'stashed\n');
    git(p.root, ['stash', 'push', '-q', '-u', '-m', 'person']);
    expect(gitOut(p.root, ['stash', 'list'])).toContain('person');
    await p.agent.script({ states: ['WORKING'] });
    const sent = p.send('1.2');
    expect(sent.code, code(sent)).toBe(0);
    expect(code(sent)).not.toContain('a2a_workspace_dirty');
  }, 240000);

  it('G12 a result file named with a direction override is refused, and nothing shown or stored holds it', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING', 'COMPLETED'], writes: {
      'src/greet.js': 'export const farewell = () => "Goodbye";\n',
      [`src/evil${RLO}gnp.js`]: 'export {};\n',
    }, verdict: { ...DONE, changedFiles: ['src/greet.js'] } });
    const sent = p.send('1.2');
    expect(sent.code, code(sent)).toBe(0);
    const base = p.out(['rev-parse', 'HEAD']);
    const first = p.sync();
    const second = p.sync();
    expect(p.log().some((e) => e.event === 'a2a.result_landed')).toBe(false);
    expect(p.log().some((e) => e.event === 'a2a.result_refused')).toBe(true);
    expect(p.out(['rev-parse', `sdlc/${CHANGE}/1.2`])).toBe(base);
    expect(JSON.stringify(p.log())).not.toContain(RLO);
    expect(read(path.join(p.root, 'openspec/.sdlc/board.json'))).not.toContain(RLO);
    expect(code(first) + code(second)).not.toContain(RLO);
    const listed = p.cli(['board', 'list', '--change', CHANGE]);
    expect(code(listed)).not.toContain(RLO);
  }, 240000);

  it('G13 a result that changes, adds and deletes files lands the tree git add would give', async () => {
    const p = await project();
    write(path.join(p.root, 'src/old.js'), 'export const old = 1;\n');
    git(p.root, ['add', 'src/old.js']);
    git(p.root, ['commit', '-q', '-m', 'an old file']);
    git(p.root, ['config', 'core.autocrlf', 'true']);
    const changed = 'src/greet.js';
    const removed = 'src/old.js';
    await p.agent.script({ states: ['WORKING', 'COMPLETED'], writes: {
      [changed]: 'export const farewell = () => "Goodbye";\r\nexport const again = 1;\r\n',
      'src/lib/added.js': 'export const added = true;\r\n',
      [removed]: null,
    }, verdict: { ...DONE, changedFiles: [changed, 'src/lib/added.js', removed] } });
    const sent = p.send('1.2');
    expect(sent.code, code(sent)).toBe(0);
    const base = p.out(['rev-parse', 'HEAD']);
    p.sync();
    p.sync();
    expect(p.log().some((e) => e.event === 'a2a.result_landed'), refusals(p.log())).toBe(true);
    const landed = p.out(['rev-parse', `sdlc/${CHANGE}/1.2^{tree}`]);
    const index = path.join(os.tmpdir(), `sdlc-g13-${process.pid}.index`);
    const env = { GIT_INDEX_FILE: index };
    try {
      gitOut(p.ws, ['read-tree', base], env);
      gitOut(p.ws, ['add', '-A', '--', '.'], env);
      expect(landed).toBe(gitOut(p.ws, ['write-tree'], env));
    } finally {
      fs.rmSync(index, { force: true });
    }
    const blob = p.out(['show', `sdlc/${CHANGE}/1.2:src/lib/added.js`]);
    expect(blob).not.toContain('\r');
    expect(p.out(['ls-tree', '--name-only', `sdlc/${CHANGE}/1.2`, '--', removed])).toBe('');
  }, 240000);
});

describe('0.39.1 round 2: isWithin', () => {
  it('U1 a child folder whose name starts with two dots is inside its parent', async () => {
    const { isWithin } = await import('../src/core/fs-utils.js');
    const parent = path.join(os.tmpdir(), 'sdlc-u1', 'ws');
    expect(isWithin(parent, path.join(parent, '..x'))).toBe(true);
    expect(isWithin(parent, path.join(parent, '..x', 'y'))).toBe(true);
    expect(isWithin(parent, path.join(parent, '..'))).toBe(false);
    expect(isWithin(parent, path.join(parent, '..', 'other'))).toBe(false);
    expect(isWithin(parent, parent)).toBe(true);
  });
});
