import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { agentEnvironment } from '../core/agent-env.js';
import { SdlcError } from '../core/errors.js';
import { readText, writeTextAtomic } from '../core/fs-utils.js';
import { t } from '../core/i18n.js';
import type { McpCheckOutcome, VerificationRun } from '../core/verify.js';

/**
 * The inbox (0.9.0): inside an agent session an MCP check's result goes back to the agent in the command's answer;
 * outside one (a person's or CI's `sdlc verify`) it is also kept for the agent, one file per result in
 * `openspec/.sdlc/inbox/<id>.json`. The next session start lists the open ones; `sdlc inbox done <id>` marks one
 * read (any actor: it decides nothing). The files are state only the CLI writes (the hook denies agents' edits).
 */
export const INBOX_DIR = 'openspec/.sdlc/inbox';
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export interface InboxItem {
  id: string;
  change: string;
  check: string;
  server: string;
  tool: string;
  ok: boolean;
  reason?: string;
  result: unknown;
  at: string;
  done: boolean;
}

/** An A2A agent's question for a person (E30 B359); `sdlc task answer` answers it, not `inbox done`. */
export interface InboxQuestion {
  id: string;
  kind: 'a2a-question';
  change: string;
  task: string;
  executor: string;
  a2aTask: string;
  key: string;
  question: string;
  options: string[];
  suggested?: string;
  at: string;
  done: boolean;
}

export type InboxEntry = InboxItem | InboxQuestion;

function inboxDir(root: string): string {
  return path.join(root, INBOX_DIR);
}

/** `<time>-<check>-<random>`: sorts by time, names the check, never collides within a run. */
function newId(at: string, check: string): string {
  const time = at.replace(/[-:.]/g, '');
  const name = check.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'check';
  return `${time}-${name}-${randomBytes(3).toString('hex')}`;
}

function itemOf(change: string, outcome: McpCheckOutcome, at: string): InboxItem {
  const reason = outcome.reason === undefined ? {} : { reason: outcome.reason };
  const { name, server, tool, ok, result } = outcome;
  return { id: newId(at, name), change, check: name, server, tool, ok, ...reason, result, at, done: false };
}

function writeItem(root: string, item: InboxEntry): void {
  writeTextAtomic(path.join(inboxDir(root), `${item.id}.json`), `${JSON.stringify(item, null, 2)}\n`);
}

/** Outside an agent session, keeps each MCP result of the run for the agent; returns the ids written. */
export function keepForAgent(root: string, change: string, run: VerificationRun, env = process.env): string[] {
  if (agentEnvironment(env) !== undefined || !run.mcp || run.mcp.length === 0) return [];
  const items = run.mcp.map((outcome) => itemOf(change, outcome, run.at));
  for (const item of items) writeItem(root, item);
  return items.map((item) => item.id);
}

function readItem(file: string): InboxEntry | undefined {
  try {
    const item = JSON.parse(readText(file) ?? '') as InboxEntry;
    return item && typeof item.id === 'string' && typeof item.change === 'string' ? item : undefined;
  } catch {
    return undefined;
  }
}

/** Every item, newest first; unreadable files are skipped. */
export function readInbox(root: string): InboxEntry[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(inboxDir(root)).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const items = names.map((name) => readItem(path.join(inboxDir(root), name)));
  const known = items.filter((item): item is InboxItem => item !== undefined);
  return known.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}

/** Marks an item read. An unknown id is an error naming it. */
export function markDone(root: string, id: string): InboxEntry {
  const file = path.join(inboxDir(root), `${id}.json`);
  const item = ID.test(id) ? readItem(file) : undefined;
  if (!item) {
    throw new SdlcError(
      'inbox_item_not_found',
      { key: 'error.inbox_item_not_found', params: { id } },
      { key: 'fix.inbox_list' },
    );
  }
  if (!item.done) writeItem(root, { ...item, done: true });
  return { ...item, done: true };
}

/** Keeps an A2A question for a person once; returns the new item. */
export function keepQuestion(root: string,
  question: Omit<InboxQuestion, 'id' | 'kind' | 'at' | 'done'>): InboxQuestion {
  const at = new Date().toISOString();
  const item: InboxQuestion = { id: newId(at, 'a2a-question'), kind: 'a2a-question', ...question, at, done: false };
  writeItem(root, item);
  return item;
}

/** Marks the inbox items of one answered question done. */
export function closeQuestion(root: string, a2aTask: string, key: string): void {
  for (const item of readInbox(root)) {
    if ('kind' in item && item.a2aTask === a2aTask && item.key === key && !item.done) {
      writeItem(root, { ...item, done: true });
    }
  }
}

/** E2E run 2 (B362): every open question of an A2A task that no longer waits for an answer is done. */
export function closeTaskQuestions(root: string, a2aTask: string): void {
  for (const item of readInbox(root)) {
    if ('kind' in item && item.a2aTask === a2aTask && !item.done) writeItem(root, { ...item, done: true });
  }
}

/** One session-start line per open item: change, check, ok or failed, and how to mark it read. */
export function inboxSessionLines(root: string, cli = 'sdlc'): string[] {
  const open = readInbox(root).filter((item) => !item.done);
  return open.map((item) => 'kind' in item ? t('session.inboxQuestion', {
    change: item.change, task: item.task, executor: item.executor, cli,
  }) : t('session.inboxItem', {
    change: item.change,
    check: item.check,
    state: t(item.ok ? 'session.inboxOk' : 'session.inboxFailed'),
    cli,
    id: item.id,
  }));
}
