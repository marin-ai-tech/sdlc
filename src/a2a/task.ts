import * as crypto from 'node:crypto';
import { agentLine, hasUnsafeText } from './agent-text.js';
import { A2A_STATES, A2A_TASK_ID, type A2aQuestion, type A2aState } from '../core/board-a2a.js';
import { SdlcError } from '../core/errors.js';

/**
 * E30 wave 2: an A2A 1.0 Task as sdlc reads it, parsed at the boundary. The agent writes all of it, so nothing here
 * is trusted beyond its shape: the report and verdict become data files, the reasons become log text, and the
 * verdict's own file list is never read.
 */

export const EVIDENCE_LIMIT = 1024 * 1024;
const REASON_LIMIT = 500;
const REASONS_MAX = 20;
const QUESTION_LIMIT = 4096;
const OPTION_LIMIT = 500;
const OPTIONS_MAX = 10;

export interface A2aVerdict {
  /** The verdict exactly as the agent sent it, kept only to be saved as data. */
  raw: unknown;
  reasons: string[];
  /** `costUsdEst` when it is a finite number of at least 0, else null. */
  cost: number | null;
}

export interface A2aTask {
  id: string;
  context: string;
  state: A2aState;
  report?: string;
  verdict?: A2aVerdict;
  /** The question of an INPUT_REQUIRED task (B359), bounded. */
  question?: A2aQuestion;
}

function refused(): never {
  throw new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stateOf(raw: Record<string, unknown>): A2aState {
  const value = record(raw.status)?.state;
  const name = typeof value === 'string' ? value.replace(/^TASK_STATE_/, '') : '';
  if (!A2A_STATES.includes(name as A2aState)) {
    throw new SdlcError('a2a_state_unknown', { key: 'error.a2a_state_unknown' });
  }
  return name as A2aState;
}

function reasonsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, REASONS_MAX).flatMap((entry) => {
    const item = record(entry);
    const code = typeof item?.code === 'string' ? item.code : '';
    const text = typeof item?.text === 'string' ? item.text : typeof entry === 'string' ? entry : '';
    const joined = code && text ? `${code}: ${text}` : code || text;
    return joined ? [agentLine(joined, REASON_LIMIT)] : [];
  });
}

function verdictOf(data: unknown): A2aVerdict {
  const raw = record(data);
  const cost = raw?.costUsdEst;
  return {
    raw: data,
    reasons: reasonsOf(raw?.reasons),
    cost: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null,
  };
}

function artifactParts(raw: Record<string, unknown>, name: string): Record<string, unknown>[] {
  const artifacts = Array.isArray(raw.artifacts) ? raw.artifacts : [];
  const found = artifacts.map(record).find((artifact) => artifact?.name === name || artifact?.artifactId === name);
  const parts: unknown[] = Array.isArray(found?.parts) ? found.parts : [];
  return parts.flatMap((part): Record<string, unknown>[] => {
    const item = record(part);
    return item ? [item] : [];
  });
}

function line(value: unknown, limit: number): string {
  return typeof value === 'string' ? agentLine(value, limit) : '';
}

/**
 * The status message of an INPUT_REQUIRED task: a data part `{question, options, suggested, questionId}` as Reckon
 * serve writes it, or else its text parts. The key is the question id, or a hash of the text.
 */
function questionOf(raw: Record<string, unknown>): A2aQuestion | undefined {
  const message = record(record(raw.status)?.message);
  const parts: unknown[] = Array.isArray(message?.parts) ? message.parts : [];
  const data = parts.map((part) => record(record(part)?.data)).find((entry) => entry?.question !== undefined);
  const plain = parts.map((part) => record(part)?.text).filter((text) => typeof text === 'string').join('\n');
  const text = data ? line(data.question, QUESTION_LIMIT) : agentLine(plain, QUESTION_LIMIT);
  if (text === '') return undefined;
  const options = Array.isArray(data?.options)
    ? data.options.slice(0, OPTIONS_MAX).map((option) => line(option, OPTION_LIMIT)).filter(Boolean) : [];
  const id = line(data?.questionId, 128);
  const key = id !== '' ? `id:${id}` : `sha256:${crypto.createHash('sha256').update(text).digest('hex')}`;
  const suggested = line(data?.suggested, OPTION_LIMIT);
  return { key, text, options, ...(suggested !== '' ? { suggested } : {}) };
}

/**
 * The agent's context id, sent back with every later call. It is stored and may be shown, so one with characters
 * that cleaning would remove is refused rather than changed.
 */
function contextOf(raw: Record<string, unknown>): string {
  if (typeof raw.contextId !== 'string' || raw.contextId === '') return raw.id as string;
  if (hasUnsafeText(raw.contextId)) refused();
  return raw.contextId.slice(0, 256);
}

/** Parse a GetTask, CancelTask or SendMessage result (`{ task }` or the task itself). */
export function parseA2aTask(result: unknown): A2aTask {
  const outer = record(result);
  const raw = record(outer?.task) ?? outer;
  if (!raw) refused();
  if (typeof raw.id !== 'string' || !A2A_TASK_ID.test(raw.id)) refused();
  const context = contextOf(raw);
  const task: A2aTask = { id: raw.id, context, state: stateOf(raw) };
  const report = artifactParts(raw, 'report').map((part) => typeof part.text === 'string' ? part.text : '').join('\n');
  if (report !== '') task.report = report;
  const verdict = artifactParts(raw, 'verdict').find((part) => part.data !== undefined);
  if (verdict) task.verdict = verdictOf(verdict.data);
  const question = task.state === 'INPUT_REQUIRED' ? questionOf(raw) : undefined;
  if (question) task.question = question;
  return task;
}

/** Evidence text at most EVIDENCE_LIMIT bytes; longer text is cut and marked. */
export function boundedEvidence(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= EVIDENCE_LIMIT) return text;
  const marker = '\n\n[cut by sdlc: the agent sent more than 1 MiB]\n';
  return `${bytes.subarray(0, EVIDENCE_LIMIT - Buffer.byteLength(marker)).toString('utf8')}${marker}`;
}
