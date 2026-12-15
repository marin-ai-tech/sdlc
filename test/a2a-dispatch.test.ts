import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { read, write } from './helpers.js';
import { type AgentDouble, type Script } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE, TOKEN } from './fixtures/a2a-project.js';

// E30 wave 2 (B357, B358): sdlc sends a task to an A2A executor, follows its states on the board, and lands its result
// as one commit that only check-result, verify and a person judge. Lead's acceptance test.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

async function project(opts: { maxRisk?: string } = {}) {
  const p = await a2aProject(doubles, opts);
  const board = (args: string[]) => p.cli(['board', ...args, '--json']);
  const send = (task: string, extra: string[] = []) =>
    board(['send', '--change', CHANGE, '--task', task, '--executor', 'reckon', ...extra]);
  const task = (id: string) => board(['list', '--change', CHANGE]).json().tasks
    .find((t: { id: string }) => t.id === `${CHANGE}#${id}`);
  return { ...p, board, send, task };
}

const COMPLETED: Script = {
  states: ['SUBMITTED', 'WORKING', 'COMPLETED'],
  writes: {
    'src/greet.js': 'export const farewell = (name = "guest") => `Goodbye, ${name}`;\n',
    'test/greet.promo.test.js': 'import test from "node:test";\ntest("f", () => {});\n',
    '.reckon/obligations.json': '{}\n',
  },
  report: 'Done. cost: about $0.18 this run',
  verdict: { done: true, reasons: [], gate: 'passed', changedFiles: ['test/greet.promo.test.js'], costUsdEst: null },
};
const FAILED: Script = {
  states: ['FAILED'],
  writes: { 'src/greet.js': '// half done\n' },
  verdict: { done: false, reasons: [{ code: 'gate-red', text: 'npm test exited 1' }], gate: 'failed',
    changedFiles: ['src/greet.js'], costUsdEst: 0.02 },
};
const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const sent = async (p: { agent: AgentDouble }) => (await p.agent.calls()).filter((c) => c.method === 'SendMessage');

describe('E30 wave 2: a task is sent only within the executor limits', () => {
  it('W1 a task above max_risk is never sent and leaves no claim', async () => {
    const p = await project({ maxRisk: 'low' });
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(await sent(p)).toHaveLength(0);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('W2 one task at a time per workspace', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    const first = p.send('1.1');
    expect(first.code, code(first)).toBe(0);
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_busy');
    expect(code(r)).toContain('1.1');
    expect(await sent(p)).toHaveLength(1);
  }, 240000);

  it('W3 a dirty workspace is refused with its files, which stay unchanged', async () => {
    const p = await project();
    write(path.join(p.ws, 'src/a.js'), 'keep me\n');
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_dirty');
    expect(code(r)).toContain('src/a.js');
    expect(read(path.join(p.ws, 'src/a.js'))).toBe('keep me\n');
    expect(await sent(p)).toHaveLength(0);
  }, 240000);
});

describe('E30 wave 2: the brief carries the whole task contract', () => {
  it('W4 scenario bodies, proof lines and the contract item reach the agent; the token does not', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    const r = p.send('1.2');
    expect(r.code, code(r)).toBe(0);
    expect(r.json().claim.id).toEqual(expect.any(String));
    const [call] = await sent(p);
    expect(call.authorized).toBe(true);
    const message = call.params.message;
    const text = message.parts.map((part: { text?: string }) => part.text ?? '').join('\n');
    for (const line of ['- **WHEN** Ada signs out', '- **THEN** the message is "Goodbye, Ada"',
      '- **WHEN** a guest signs out', '- **THEN** the message is "Goodbye, guest"',
      '`npm test` passes with both farewell cases', '`node -e "import(\'./src/greet.js\')"` loads without error']) {
      expect(text).toContain(line);
    }
    expect(message.metadata.sdlc.task.id).toBe('1.2');
    expect(message.metadata.reckon).toMatchObject({ skill: 'rescue', cwd: fs.realpathSync.native(p.ws) });
    expect(JSON.stringify(call.params)).not.toContain(TOKEN);
  }, 240000);
});

describe('E30 wave 2: the A2A task drives the claim', () => {
  it('W5 a completed task is logged state by state and lands as one commit under the gates', async () => {
    const p = await project();
    await p.agent.script(COMPLETED);
    const state = read(p.change('.sdlc.yaml'));
    const s = p.send('1.2');
    expect(s.code, code(s)).toBe(0);
    const id = s.json().a2a.task as string;
    for (let i = 0; i < 3; i += 1) expect(p.board(['sync']).code).toBe(0);
    const events = p.log().filter((e) => e.event.startsWith('a2a.'));
    expect(events.map((e) => e.event)).toEqual(['a2a.task_sent', 'a2a.task_state', 'a2a.task_state',
      'a2a.task_state', 'a2a.result_landed']);
    for (const e of events) expect(JSON.stringify(e)).toContain(id);
    expect(events.slice(1, 4).map((e) => JSON.stringify(e))).toEqual([
      expect.stringContaining('SUBMITTED'), expect.stringContaining('WORKING'), expect.stringContaining('COMPLETED')]);
    expect(events[4]).toMatchObject({ cost: null });
    expect(p.task('1.2').status).toBe('submitted');
    const branch = `sdlc/${CHANGE}/1.2`;
    const files = p.out(['show', '--name-only', '--format=', branch]).split('\n').sort();
    expect(files).toEqual(['src/greet.js', 'test/greet.promo.test.js']);
    expect(p.out(['log', '-1', '--format=%ae', branch])).toBe('reckon@a2a.invalid');
    const body = p.out(['log', '-1', '--format=%B', branch]);
    expect(body.match(/^SDLC-Agent:/gm)).toHaveLength(1);
    expect(body).toContain('SDLC-Agent: a2a:reckon/rescue');
    expect(body).toContain(`SDLC-A2A-Task: ${id}`);
    expect(body).toContain('SDLC-Task: 1.2');
    expect(fs.existsSync(p.change(`a2a/${id}/report.md`))).toBe(true);
    expect(JSON.parse(read(p.change(`a2a/${id}/verdict.json`)))).toMatchObject({ done: true });
    const checked = p.cli(['task', 'check-result', '--change', CHANGE, '--branch', branch, '--json']).json();
    expect(checked.problems).toEqual([]);
    expect(checked.executors).toContain('reckon');
    expect(read(p.change('.sdlc.yaml'))).toBe(state);
  }, 300000);

  it('W6 a silent agent loses the task when its lease ends; nothing is landed', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    expect(p.send('1.2', ['--lease', '2']).code).toBe(0);
    await p.agent.down();
    p.board(['sync']);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(p.task('1.2').status).toBe('open');
    expect(p.log().some((e) => e.event === 'a2a.result_landed')).toBe(false);
  }, 240000);

  it('W7 a failed task is released with the agent reasons', async () => {
    const p = await project();
    await p.agent.script(FAILED);
    expect(p.send('1.2').code).toBe(0);
    expect(p.board(['sync']).code).toBe(0);
    const view = p.task('1.2');
    expect(view.status).toBe('open');
    expect(JSON.stringify(view)).toContain('gate-red');
    expect(p.log().some((e) => e.event === 'a2a.task_state' && JSON.stringify(e).includes('gate-red'))).toBe(true);
    expect(p.log().some((e) => e.event === 'a2a.result_landed')).toBe(false);
  }, 240000);

  it('W8 releasing a bound claim cancels the A2A task', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    const s = p.send('1.2');
    const { claim, a2a } = s.json();
    expect(p.board(['release', '--claim', claim.id]).code).toBe(0);
    const cancels = (await p.agent.calls()).filter((c) => c.method === 'CancelTask');
    expect(cancels.map((c) => c.params.id)).toEqual([a2a.task]);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);
});

describe('E30 wave 2: a result that breaks the rules is refused', () => {
  it('W9 a result that touches a forbidden path is refused: nothing committed, claim released', async () => {
    const p = await project();
    await p.agent.script({ ...COMPLETED, states: ['COMPLETED'],
      writes: { [`openspec/changes/${CHANGE}/.sdlc.yaml`]: 'forged: true\n', 'src/greet.js': '// work\n' } });
    expect(p.send('1.2').code).toBe(0);
    p.board(['sync']);
    const base = p.out(['rev-parse', 'HEAD']);
    const branch = p.out(['rev-parse', '--verify', '--quiet', `sdlc/${CHANGE}/1.2`]);
    expect(branch === '' || branch === base).toBe(true);
    const refused = p.log().find((e) => e.event === 'a2a.result_refused');
    expect(JSON.stringify(refused)).toContain('.sdlc.yaml');
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('W10 a resend keeps the failed attempt files only with --continue, and carries its reasons', async () => {
    const p = await project();
    await p.agent.script(FAILED);
    expect(p.send('1.2').code).toBe(0);
    p.board(['sync']);
    await p.agent.script({ states: ['WORKING'] });
    const plain = p.send('1.2');
    expect(code(plain)).toContain('a2a_workspace_dirty');
    const again = p.send('1.2', ['--continue']);
    expect(again.code, code(again)).toBe(0);
    const calls = await sent(p);
    expect(calls).toHaveLength(2);
    const text = calls[1].params.message.parts.map((part: { text?: string }) => part.text ?? '').join('\n');
    expect(text).toContain('npm test exited 1');
    expect(read(path.join(p.ws, 'src/greet.js'))).toBe('// half done\n');
  }, 240000);
});
