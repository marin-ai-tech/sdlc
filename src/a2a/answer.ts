import * as crypto from 'node:crypto';
import { callA2a } from './client.js';
import { inProgress } from '../core/board-a2a.js';
import { waitsForPerson } from '../core/board-dispatch.js';
import type { BoardContext } from '../core/board-service.js';
import { readBoard, updateBoard, type BoardClaim } from '../core/board-store.js';
import { SdlcError } from '../core/errors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { appendLog } from '../core/log.js';
import { closeQuestion } from '../mcp/inbox.js';

/**
 * `sdlc task answer` (E30 B359): a person's answer to the question an A2A task waits on. The answer is a follow-up
 * message on the same A2A task with text only: no metadata, so it cannot change the task's fixed arguments. The
 * caller has already refused an agent session. A refused or failed send changes nothing.
 */

export const ANSWER_LIMIT = 4096;

export interface AnswerInput {
  change: string;
  task: string;
  text: string;
}

export interface AnswerResult {
  item: string;
  executor: string;
  a2aTask: string;
  question: string;
}

function notWaiting(input: AnswerInput): never {
  throw new SdlcError('a2a_not_waiting',
    { key: 'error.a2a_not_waiting', params: { change: input.change, task: input.task } });
}

function waitingClaim(ctx: BoardContext, input: AnswerInput): BoardClaim {
  const now = Date.now();
  const claim = readBoard(ctx.root).claims.find((entry) => entry.change === input.change && entry.task === input.task
    && entry.state === 'held' && (Date.parse(entry.expiresAt) > now || waitsForPerson(entry))
    && inProgress(entry.a2a));
  const binding = claim?.a2a;
  if (!claim || !binding || binding.landing || binding.state !== 'INPUT_REQUIRED' || !binding.question) {
    notWaiting(input);
  }
  return claim;
}

function answerText(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '' || Buffer.byteLength(trimmed, 'utf8') > ANSWER_LIMIT) {
    throw new SdlcError('a2a_answer_invalid', { key: 'error.a2a_answer_invalid', params: { limit: ANSWER_LIMIT } });
  }
  return trimmed;
}

/** Clears the question it answered, if the claim still waits on it. */
function markAnswered(ctx: BoardContext, claim: BoardClaim, key: string): void {
  updateBoard(ctx.root, (board) => {
    const stored = board.claims.find((entry) => entry.id === claim.id)?.a2a;
    if (stored?.task !== claim.a2a!.task || stored.question?.key !== key) return;
    delete stored.question;
    stored.waiting = false;
  });
}

export async function answerQuestion(ctx: BoardContext, input: AnswerInput): Promise<AnswerResult> {
  const text = answerText(input.text);
  const claim = waitingClaim(ctx, input);
  const binding = claim.a2a!;
  const question = binding.question!;
  // Without returnImmediately an agent may hold the reply until the task ends (Reckon serve does; E2E run 2, B362).
  await callA2a(ctx.root, claim.executor, 'SendMessage', { message: {
    messageId: `sdlc-${crypto.randomUUID()}`, role: 'ROLE_USER', taskId: binding.task, contextId: binding.context,
    parts: [{ text }],
  }, configuration: { returnImmediately: true } });
  markAnswered(ctx, claim, question.key);
  closeQuestion(ctx.root, binding.task, question.key);
  const by = formatIdentity(gitIdentity(ctx.root));
  appendLog(ctx.root, ctx.config, { event: 'a2a.answered', change: claim.change, task: claim.task,
    executor: claim.executor, a2aTask: binding.task, detail: question.text.slice(0, 500), ...(by ? { by } : {}) });
  return { item: claim.item, executor: claim.executor, a2aTask: binding.task, question: question.text };
}
