import { Worker } from 'node:worker_threads';
import { reckonLikeCard } from './a2a-card-server.js';

/**
 * E30 wave 2 (B357, B358): a scripted A2A agent for tests. It serves an Agent Card and the JSON-RPC methods
 * SendMessage, GetTask and CancelTask, and it records every call (the Authorization header only as present or
 * absent). Each task follows the script given before it is sent: GetTask number n answers with states[n], and when
 * the state is COMPLETED or FAILED the double first writes `writes` into the folder named by the message's
 * `metadata.reckon.cwd` and attaches its report and verdict. It runs in a worker thread, so it keeps answering while
 * the test waits in spawnSync for the CLI. B359: while a task is INPUT_REQUIRED its status message carries the
 * script's `question` as Reckon serve does (a text part and a data part); a SendMessage that names an existing
 * task id is a follow-up on that task and is recorded, not a new task.
 *
 * E2E run 2 (B362): `metadata.reckon` is checked as Reckon serve 3.232.2 checks it (`core/scripts/lib/serve-a2a.mjs`,
 * the arguments section): only its known keys, a known skill, an absolute cwd, and no argument of the other skill
 * (`base` and `focus` belong to review, `until`, `untilAll`, `method`, `tier` and `readOnly` to rescue). A refused
 * message gets JSON-RPC -32602 with Reckon's wording, as the real agent answered run 2.
 *
 * E2E run 2 (B362): a SendMessage without `configuration.returnImmediately: true` is answered, as Reckon serve does
 * (`settle` in serve-a2a.mjs), only once its task is terminal; the double never settles, so such a call hangs until
 * the client gives up, as the person's answer did on the stand.
 */

export type State = 'SUBMITTED' | 'WORKING' | 'INPUT_REQUIRED' | 'COMPLETED' | 'FAILED' | 'CANCELED' | 'REJECTED';

export interface Script {
  states: State[];
  writes?: Record<string, string | null>;
  report?: string;
  verdict?: Record<string, unknown>;
  question?: { question: string; options?: string[]; suggested?: string | null; questionId?: string | null };
  /** E2E run 2 (B362): the next SendMessage that starts a task is answered with this JSON-RPC error. */
  refuse?: { code: number; message: string };
  /** 0.39.1: the SendMessage that starts the task is answered this many milliseconds after it arrives. */
  delayMs?: number;
}

export interface Call {
  method: string;
  params: any;
  authorized: boolean;
}

export interface AgentDouble {
  origin: string;
  cardUrl: string;
  script(next: Script): Promise<void>;
  calls(): Promise<Call[]>;
  down(): Promise<void>;
  /** B361: serve another card from now on (a new card version); `{{origin}}` is replaced as before. */
  setCard(card: Record<string, unknown>): Promise<void>;
  stop(): Promise<void>;
}

const SOURCE = `
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { parentPort, workerData } = require('node:worker_threads');
let origin = '';
let down = false;
let pending = { states: ['COMPLETED'] };
const calls = [];
const tasks = new Map();
let count = 0;
let served = workerData.card;
const card = () => JSON.stringify(served).split('{{origin}}').join(origin);
function artifacts(task) {
  if (!['COMPLETED', 'FAILED'].includes(task.state)) return [];
  const out = [{ artifactId: 'report', name: 'report', parts: [{ text: task.script.report || 'report text' }] }];
  if (task.script.verdict) out.push({ artifactId: 'verdict', name: 'verdict', parts: [{ data: task.script.verdict }] });
  return out;
}
function status(task) {
  const out = { state: 'TASK_STATE_' + task.state };
  const q = task.script.question;
  if (task.state === 'INPUT_REQUIRED' && q) {
    const text = ['Question: ' + q.question, ...(q.options || []).map((o) => '- ' + o)].join(String.fromCharCode(10));
    out.message = { role: 'ROLE_AGENT', parts: [{ text }, { data: q, mediaType: 'application/json' }] };
  }
  return out;
}
const view = (task) => ({ id: task.id, contextId: task.contextId, status: status(task), artifacts: artifacts(task) });
function land(task) {
  const cwd = task.message && task.message.metadata && task.message.metadata.reckon && task.message.metadata.reckon.cwd;
  if (!cwd) return;
  for (const [rel, text] of Object.entries(task.script.writes || {})) {
    const file = path.join(cwd, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 0.39.1: an agent may replace a file git marks hidden on Windows (a worktree's .git), which a plain write refuses.
    fs.rmSync(file, { force: true });
    // 0.39.1 round 2: null deletes the file, so a result can remove what the base had.
    if (text !== null) fs.writeFileSync(file, text);
  }
}
const ARG_KEYS = new Set(['skill', 'cwd', 'until', 'untilAll', 'method', 'tier', 'model', 'effort', 'readOnly',
  'base', 'focus']);
const RESCUE_ONLY = new Set(['until', 'untilAll', 'method', 'tier', 'readOnly']);
const REVIEW_ONLY = new Set(['base', 'focus']);
function reckonError(message) {
  const args = message && message.metadata ? message.metadata.reckon : undefined;
  if (args === undefined) return null;
  const bad = (text) => ({ code: -32602, message: text });
  if (!args || typeof args !== 'object' || Array.isArray(args)) return bad('metadata.reckon must be an object');
  for (const key of Object.keys(args)) {
    if (!ARG_KEYS.has(key)) return bad('metadata.reckon.' + key + ' is not a known argument');
  }
  const skill = args.skill === undefined ? 'rescue' : args.skill;
  if (!['rescue', 'review', 'adversarial-review'].includes(skill)) {
    return bad('metadata.reckon.skill must be one of rescue, review, adversarial-review');
  }
  if (args.cwd !== undefined && !path.isAbsolute(args.cwd)) return bad('metadata.reckon.cwd must be an absolute path');
  const other = skill === 'rescue' ? REVIEW_ONLY : RESCUE_ONLY;
  const misplaced = Object.keys(args).filter((key) => other.has(key));
  if (misplaced.length) return bad('metadata.reckon.' + misplaced[0] + ' does not apply to the ' + skill + ' skill');
  // Reckon serve passes a review's message text on the command line of its review process; on Windows a line over
  // 32767 characters fails to start (E2E run 2: -32603 "Internal error: spawn ENAMETOOLONG").
  const text = (message.parts || []).map((part) => part.text || '').join('');
  if (skill !== 'rescue' && text.length > REVIEW_TEXT_LIMIT) {
    return { code: -32603, message: 'Internal error: spawn ENAMETOOLONG' };
  }
  return null;
}
const REVIEW_TEXT_LIMIT = 30000;
const TERMINAL = ['COMPLETED', 'FAILED', 'CANCELED', 'REJECTED'];
const blocking = (params) => !(params.configuration && params.configuration.returnImmediately === true);
function rpc(method, params) {
  if (method === 'SendMessage' && params.message && params.message.taskId) {
    const task = tasks.get(params.message.taskId);
    if (!task) return { error: { code: -32001, message: 'Task not found' } };
    if (blocking(params) && !TERMINAL.includes(task.state)) return { hold: true };
    return { task: view(task) };
  }
  if (method === 'SendMessage') {
    if (pending.refuse) return { error: pending.refuse };
    const refused = reckonError(params.message);
    if (refused) return { error: refused };
    count += 1;
    const task = { id: 'a2a-double-' + count, contextId: 'ctx-double-' + count, state: 'SUBMITTED',
      script: pending, step: 0, message: params.message };
    tasks.set(task.id, task);
    if (blocking(params)) return { hold: true };
    return { task: view(task), delay: pending.delayMs || 0 };
  }
  const task = tasks.get(params && params.id);
  if (!task) return { error: { code: -32001, message: 'Task not found' } };
  if (method === 'CancelTask') {
    task.state = 'CANCELED';
    return view(task);
  }
  if (method === 'GetTask') {
    if (task.state !== 'CANCELED') {
      const next = task.script.states[Math.min(task.step, task.script.states.length - 1)];
      task.step += 1;
      if (next !== task.state && ['COMPLETED', 'FAILED'].includes(next)) land(task);
      task.state = next;
    }
    return view(task);
  }
  return { error: { code: -32601, message: 'Method not found' } };
}
const server = http.createServer((req, res) => {
  if (down) { req.socket.destroy(); return; }
  if (req.url === '/.well-known/agent-card.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(card());
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const message = JSON.parse(body || '{}');
    calls.push({ method: message.method, params: message.params, authorized: !!req.headers.authorization });
    const out = rpc(message.method, message.params);
    if (out && out.hold) return;
    const delay = out && out.delay ? out.delay : 0;
    if (out && out.delay !== undefined) delete out.delay;
    const answer = out && out.error ? { jsonrpc: '2.0', id: message.id, error: out.error }
      : { jsonrpc: '2.0', id: message.id, result: out };
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    }, delay);
  });
});
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  parentPort.postMessage({ origin });
});
parentPort.on('message', (m) => {
  if (m.script) pending = m.script;
  if (m.down) down = true;
  if (m.card) served = m.card;
  if (m.stop) { server.closeAllConnections(); server.close(() => process.exit(0)); return; }
  parentPort.postMessage({ calls: m.calls ? calls : undefined });
});
`;

export async function startAgentDouble(): Promise<AgentDouble> {
  const worker = new Worker(SOURCE, { eval: true, workerData: { card: reckonLikeCard() } });
  const origin = await new Promise<string>((resolve, reject) => {
    worker.once('message', (m: { origin: string }) => resolve(m.origin));
    worker.once('error', reject);
  });
  const send = <T>(message: unknown) => new Promise<T>((resolve) => {
    worker.once('message', (m: T) => resolve(m));
    worker.postMessage(message);
  });
  return {
    origin,
    cardUrl: `${origin}/.well-known/agent-card.json`,
    script: async (next) => { await send({ script: next }); },
    calls: async () => (await send<{ calls: Call[] }>({ calls: true })).calls,
    down: async () => { await send({ down: true }); },
    setCard: async (next) => { await send({ card: next }); },
    stop: async () => {
      worker.postMessage({ stop: true });
      await worker.terminate();
    },
  };
}
