import { afterEach, describe, expect, it } from 'vitest';
import { type AgentDouble, type Script } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE } from './fixtures/a2a-project.js';

// E30 B359: an A2A agent's question reaches a person through the inbox, and only a person's answer goes back to the
// same A2A task. Lead's acceptance test.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

const QUESTION = { question: 'Round half up or down?', options: ['up', 'down'], suggested: 'down', questionId: 'q-1' };
const ASKS: Script = { states: ['INPUT_REQUIRED', 'INPUT_REQUIRED', 'WORKING'], question: QUESTION };

async function project() {
  const p = await a2aProject(doubles);
  const send = (extra: string[] = []) =>
    p.cli(['board', 'send', '--change', CHANGE, '--task', '1.2', '--executor', 'reckon', '--json', ...extra]);
  const sync = () => p.cli(['board', 'sync', '--json']);
  const answer = (run: typeof p.cli, text = 'down', task = '1.2') =>
    run(['task', 'answer', '--change', CHANGE, '--task', task, '--text', text, '--json']);
  const questions = () => p.cli(['inbox', 'list', '--json']).json().items
    .filter((item: { kind?: string }) => item.kind === 'a2a-question');
  const followUps = async () => (await p.agent.calls())
    .filter((c) => c.method === 'SendMessage' && c.params.message.taskId !== undefined);
  const task = () => p.cli(['board', 'list', '--change', CHANGE, '--json']).json().tasks
    .find((t: { id: string }) => t.id === `${CHANGE}#1.2`);
  return { ...p, send, sync, answer, questions, followUps, task };
}

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

describe('E30 B359: a question reaches the inbox once', () => {
  it('Q1 the question, its options and the suggestion are one inbox item and one log record', async () => {
    const p = await project();
    await p.agent.script(ASKS);
    const id = p.send().json().a2a.task as string;
    expect(p.sync().code).toBe(0);
    expect(p.sync().code).toBe(0);
    const items = p.questions();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ change: CHANGE, task: '1.2', executor: 'reckon', a2aTask: id,
      question: 'Round half up or down?', options: ['up', 'down'], suggested: 'down', done: false });
    const logged = p.log().filter((e) => e.event === 'a2a.question');
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged[0])).toContain(id);
    expect(JSON.stringify(p.task())).toContain('Round half up or down?');
  }, 240000);

  it('Q2 a waiting question extends the lease on each sync and nothing is cancelled', async () => {
    const p = await project();
    await p.agent.script({ states: ['INPUT_REQUIRED'], question: QUESTION });
    expect(p.send(['--lease', '120']).code).toBe(0);
    let before = Date.parse(p.task().expiresAt);
    for (let i = 0; i < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(p.sync().code).toBe(0);
      const after = Date.parse(p.task().expiresAt);
      expect(after).toBeGreaterThan(before);
      before = after;
    }
    expect(p.task().status).toBe('claimed');
    expect((await p.agent.calls()).some((c) => c.method === 'CancelTask')).toBe(false);
  }, 240000);
});

describe('E30 B359: only a person answers, on the same task', () => {
  it('Q3 the answer reaches the same A2A task, the item is done and the task goes on', async () => {
    const p = await project();
    await p.agent.script(ASKS);
    const id = p.send().json().a2a.task as string;
    p.sync();
    const r = p.answer(p.personA2a);
    expect(r.code, code(r)).toBe(0);
    const [follow] = await p.followUps();
    expect(follow.params.message.taskId).toBe(id);
    expect(follow.params.message.parts).toEqual([{ text: 'down' }]);
    expect(follow.params.message.metadata).toBeUndefined();
    expect(p.questions()[0].done).toBe(true);
    expect(p.log().find((e) => e.event === 'a2a.answered')).toMatchObject({ a2aTask: id, by: expect.any(String) });
    p.sync();
    p.sync();
    const states = p.log().filter((e) => e.event === 'a2a.task_state').map((e) => e.state);
    expect(states.at(-1)).toBe('WORKING');
  }, 240000);

  it('Q4 an agent cannot answer; the question still waits', async () => {
    const p = await project();
    await p.agent.script(ASKS);
    p.send();
    p.sync();
    const r = p.answer(p.cli);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('agent_cannot_answer');
    expect(await p.followUps()).toHaveLength(0);
    expect(p.questions()[0].done).toBe(false);
  }, 240000);

  it('Q6 an answered question is not answered twice while the agent has not taken the answer yet', async () => {
    const p = await project();
    await p.agent.script({ states: ['INPUT_REQUIRED'], question: QUESTION });
    p.send();
    p.sync();
    expect(p.answer(p.personA2a).code).toBe(0);
    expect(p.sync().code).toBe(0);
    const again = p.answer(p.personA2a, 'up');
    expect(code(again)).toContain('a2a_not_waiting');
    expect(await p.followUps()).toHaveLength(1);
    expect(p.questions()).toHaveLength(1);
    expect(p.questions()[0].done).toBe(true);
  }, 240000);

  it('Q5 nothing waits: a working claim or no claim at all is refused and nothing is sent', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'] });
    p.send();
    p.sync();
    const working = p.answer(p.personA2a);
    expect(working.code).not.toBe(0);
    expect(code(working)).toContain('a2a_not_waiting');
    const none = p.answer(p.personA2a, 'down', '1.1');
    expect(code(none)).toContain('a2a_not_waiting');
    expect(p.answer(p.personA2a, '').code).not.toBe(0);
    expect(await p.followUps()).toHaveLength(0);
  }, 240000);
});
