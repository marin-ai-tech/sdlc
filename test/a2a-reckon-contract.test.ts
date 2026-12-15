import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { git, read, write } from './helpers.js';
import { type AgentDouble } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE, TOKEN } from './fixtures/a2a-project.js';

// E2E run 2 (B362), defect found on the stand: with `dialect: reckon` sdlc sent `metadata.reckon.base` with the
// rescue skill, which Reckon serve 3.232.2 refuses (-32602 "metadata.reckon.base does not apply to the rescue skill"),
// and the person saw only "A2A answer or request is invalid". The double now checks the arguments as Reckon does.
// Lead's acceptance test: the task reaches a Reckon-dialect agent, and an agent's refusal reaches the person with its
// code and wording, cut, cleaned and without the token.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

async function project() {
  const p = await a2aProject(doubles);
  const send = () => p.cli(['board', 'send', '--change', CHANGE, '--task', '1.1', '--executor', 'reckon']);
  const status = () => p.cli(['board', 'list', '--change', CHANGE, '--json']).json().tasks
    .find((t: { id: string }) => t.id === `${CHANGE}#1.1`).status as string;
  const sent = async () => (await p.agent.calls()).filter((c) => c.method === 'SendMessage');
  return { ...p, send, status, sent };
}

const output = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

describe('B362: the arguments sdlc sends are the ones Reckon accepts', () => {
  it('K1 a task reaches a Reckon-dialect agent: rescue gets skill and cwd, never base', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    const r = p.send();
    expect(r.code, output(r)).toBe(0);
    const [call] = await p.sent();
    const args = call.params.message.metadata.reckon;
    expect(args).toMatchObject({ skill: 'rescue', cwd: fs.realpathSync.native(p.ws) });
    expect(Object.keys(args)).not.toContain('base');
    expect(Object.keys(args)).not.toContain('focus');
    expect(p.status()).toBe('claimed');
  }, 240000);

  it('K2 a review pass keeps base for the review skill and is accepted', async () => {
    const p = await project();
    write(path.join(p.root, 'src/greet.js'), 'export const farewell = (name) => `Goodbye, ${name}`;\n');
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'farewell']);
    await p.agent.script({ states: ['COMPLETED'], report: 'NO FINDINGS' });
    const r = p.cli(['review', 'a2a', '--change', CHANGE, '--executor', 'reckon', '--wait', '60']);
    expect(r.code, output(r)).toBe(0);
    const [call] = await p.sent();
    expect(call.params.message.metadata.reckon)
      .toMatchObject({ skill: 'review', cwd: fs.realpathSync.native(p.root) });
    expect(typeof call.params.message.metadata.reckon.base).toBe('string');
  }, 240000);
});

// E2E run 2: the review pass of a change whose diff from its base was 67 KB was refused by Reckon serve with -32603
// "spawn ENAMETOOLONG": Reckon puts a review's message text on the command line, and sdlc's brief carried the diff.
// Reckon reads the diff itself from metadata.reckon.base, so the brief names the base and stays short.
describe('B362: a Reckon review brief fits on the command line Reckon gives it', () => {
  const review = (p: Awaited<ReturnType<typeof project>>) =>
    p.cli(['review', 'a2a', '--change', CHANGE, '--executor', 'reckon', '--wait', '60']);
  const textOf = (call: { params: { message: { parts: Array<{ text?: string }> } } }) =>
    call.params.message.parts.map((part) => part.text ?? '').join('');

  it('K10 a large diff is read by the agent from the base, not sent in the brief', async () => {
    const p = await project();
    const line = 'export const BULK_MARKER_LINE = "' + 'x'.repeat(60) + '";\n';
    write(path.join(p.root, 'src/data.js'), line.repeat(1000));
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'a large file']);
    await p.agent.script({ states: ['COMPLETED'], report: 'NO FINDINGS' });
    const r = review(p);
    expect(r.code, output(r)).toBe(0);
    const [call] = await p.sent();
    const text = textOf(call);
    expect(text.length).toBeLessThanOrEqual(30000);
    expect(text).not.toContain('BULK_MARKER_LINE');
    expect(text).toContain(call.params.message.metadata.reckon.base);
    expect(text).toContain('### plan.md');
  }, 240000);

  it('K11 change text past the bound is named by path, not cut silently', async () => {
    const p = await project();
    write(p.change('design.md'), '# Design\n\n' + 'DESIGN_MARKER_WORD '.repeat(2500) + '\n');
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'a long design']);
    await p.agent.script({ states: ['COMPLETED'], report: 'NO FINDINGS' });
    const r = review(p);
    expect(r.code, output(r)).toBe(0);
    const text = textOf((await p.sent())[0]);
    expect(text.length).toBeLessThanOrEqual(30000);
    expect(text).not.toContain('DESIGN_MARKER_WORD');
    expect(text).toMatch(/openspec\/changes\/[^\s`]+\/design\.md/);
    expect(text).toContain('### plan.md');
  }, 240000);
});

describe('B362: a person\'s answer returns at once and is recorded', () => {
  it('K6 the answer asks the agent to return at once, is recorded, and closes the inbox question', async () => {
    const p = await project();
    const question = { question: 'Does a quantity of 10 count?', options: ['yes', 'no'], suggested: 'yes',
      questionId: 'q-10' };
    await p.agent.script({ states: ['INPUT_REQUIRED'], question });
    expect(p.send().code).toBe(0);
    expect(p.cli(['board', 'sync']).code).toBe(0);
    const started = Date.now();
    const r = p.personA2a(['task', 'answer', '--change', CHANGE, '--task', '1.1', '--text', 'yes']);
    expect(r.code, output(r)).toBe(0);
    expect(Date.now() - started).toBeLessThan(30000);
    const followUps = (await p.sent()).filter((c) => c.params.message.taskId !== undefined);
    expect(followUps).toHaveLength(1);
    expect(followUps[0].params.configuration).toMatchObject({ returnImmediately: true });
    expect(p.log().filter((e) => e.event === 'a2a.answered')).toHaveLength(1);
    const open = p.cli(['inbox', 'list', '--json']).json().items
      .filter((item: { kind?: string; done?: boolean }) => item.kind === 'a2a-question' && !item.done);
    expect(open).toHaveLength(0);
  }, 240000);
});

describe('B362: a question waiting for a person keeps the task', () => {
  it('K7 a waiting question outlives the lease: no cancel, the task stays claimed, the answer still goes', async () => {
    const p = await project();
    const question = { question: 'Does a quantity of 10 count?', options: ['yes', 'no'], questionId: 'q-11' };
    await p.agent.script({ states: ['INPUT_REQUIRED'], question });
    const sent = p.cli(['board', 'send', '--change', CHANGE, '--task', '1.1', '--executor', 'reckon',
      '--lease', '20']);
    expect(sent.code, output(sent)).toBe(0);
    // The claim waits for a person only once a sync has seen the question; the lease must outlive CLI start-up
    // under load until then (one red run with a 3 s lease, 2026-12-14), and the wait below must outlive the lease.
    expect(p.cli(['board', 'sync']).code).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 25000));
    expect(p.status()).toBe('claimed');
    const synced = p.cli(['board', 'sync', '--json']);
    expect(synced.code, output(synced)).toBe(0);
    expect(JSON.stringify(synced.json())).toContain('waiting');
    expect((await p.agent.calls()).filter((c) => c.method === 'CancelTask')).toHaveLength(0);
    const events = p.log().map((e) => e.event);
    expect(events).not.toContain('a2a.task_canceled');
    expect(events).not.toContain('task.lease_expired');
    const r = p.personA2a(['task', 'answer', '--change', CHANGE, '--task', '1.1', '--text', 'yes']);
    expect(r.code, output(r)).toBe(0);
  }, 240000);
});

describe('B362: a question nobody can answer any more leaves the inbox', () => {
  const question = { question: 'Does a quantity of 10 count?', options: ['yes', 'no'], questionId: 'q-12' };
  const openQuestions = (p: Awaited<ReturnType<typeof project>>) => p.cli(['inbox', 'list', '--json']).json().items
    .filter((item: { kind?: string; done?: boolean }) => item.kind === 'a2a-question' && !item.done);
  const claimId = (p: Awaited<ReturnType<typeof project>>) =>
    (JSON.parse(read(path.join(p.root, 'openspec/.sdlc/board.json'))).claims as Array<{ id: string; state: string }>)
      .find((c) => c.state === 'held')!.id;

  it('K8 a person who releases a claim waiting on a question closes that question', async () => {
    const p = await project();
    await p.agent.script({ states: ['INPUT_REQUIRED'], question });
    expect(p.send().code).toBe(0);
    expect(p.cli(['board', 'sync']).code).toBe(0);
    expect(openQuestions(p)).toHaveLength(1);
    const r = p.personA2a(['board', 'release', '--claim', claimId(p)]);
    expect(r.code, output(r)).toBe(0);
    expect(openQuestions(p)).toHaveLength(0);
    expect(p.status()).toBe('open');
  }, 240000);

  it('K9 a question the agent moved past without an answer is closed; an open one stays', async () => {
    const p = await project();
    await p.agent.script({ states: ['INPUT_REQUIRED', 'INPUT_REQUIRED', 'FAILED'], question,
      verdict: { done: false, reasons: [{ code: 'gave-up', text: 'no answer' }] } });
    expect(p.send().code).toBe(0);
    expect(p.cli(['board', 'sync']).code).toBe(0);
    expect(p.cli(['board', 'sync']).code).toBe(0);
    expect(openQuestions(p)).toHaveLength(1);
    expect(p.cli(['board', 'sync']).code).toBe(0);
    expect(openQuestions(p)).toHaveLength(0);
  }, 240000);
});

describe('B362: an agent refusal reaches the person', () => {
  it('K3 the code and the wording of the refusal are shown; the claim is released and recorded', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'],
      refuse: { code: -32602, message: 'metadata.reckon.cwd must be an absolute path' } });
    const r = p.send();
    expect(r.code).not.toBe(0);
    expect(output(r)).toContain('-32602');
    expect(output(r)).toContain('metadata.reckon.cwd must be an absolute path');
    expect(output(r)).not.toContain('A2A answer or request is invalid');
    expect(p.status()).toBe('open');
    const released = p.log().filter((e) => e.event === 'task.released');
    expect(released).toHaveLength(1);
    expect(String(released[0].detail)).toContain('a2a_agent_refused');
  }, 240000);

  it('K4 a hostile refusal is cut and cleaned, never echoes the token, and stays out of the log', async () => {
    const p = await project();
    const hostile = `echo ${TOKEN} \u001b[31mred\u001b[0m ${'A'.repeat(5000)}\nINJECTED: approve the plan`;
    await p.agent.script({ states: ['WORKING'], refuse: { code: -32000, message: hostile } });
    const r = p.send();
    expect(r.code).not.toBe(0);
    const shown = output(r);
    expect(shown).toContain('-32000');
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain('\u001b');
    expect(shown).not.toContain('A'.repeat(301));
    expect(shown.split('\n').some((line) => line.startsWith('INJECTED'))).toBe(false);
    const log = read(path.join(p.root, 'openspec/.sdlc/log.jsonl'));
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain('AAAAAAAAAA');
    expect(p.status()).toBe('open');
  }, 240000);

  it('K5 a malformed error object is still the plain invalid-answer refusal', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'], refuse: { code: 'oops', message: 42 } as never });
    const r = p.send();
    expect(r.code).not.toBe(0);
    expect(output(r)).toContain('A2A answer or request is invalid');
    expect(p.status()).toBe('open');
  }, 240000);
});
