import type { A2aBinding, A2aQuestion } from '../core/board-a2a.js';
import type { BoardContext } from '../core/board-service.js';
import type { BoardClaim } from '../core/board-store.js';
import { appendLog } from '../core/log.js';
import { keepQuestion } from '../mcp/inbox.js';

/**
 * E30 B359: an A2A agent's question for a person. The question is data the agent wrote: bounded when it is parsed
 * (task.ts), shown in the inbox, never acted on. Only `sdlc task answer`, a person's command, sends an answer.
 */

const ASKED_MAX = 50;

/**
 * Under the board lock: mark the claim waiting with this question. Returns true the first time a question is seen,
 * so it reaches the inbox and the log once. The same key on a later sync changes nothing: a question already
 * answered is not put back while the agent has not yet taken the answer, so it cannot be answered twice.
 */
export function waitForAnswer(binding: A2aBinding, question: A2aQuestion | undefined): boolean {
  binding.waiting = true;
  if (!question) return false;
  const asked = binding.asked ?? [];
  if (asked.includes(question.key)) return false;
  binding.question = question;
  binding.asked = [...asked, question.key].slice(-ASKED_MAX);
  return true;
}

/** After the lock: one inbox item and one `a2a.question` record for a new question. */
export function putQuestion(ctx: BoardContext, claim: BoardClaim): void {
  const binding = claim.a2a!;
  const question = binding.question!;
  keepQuestion(ctx.root, { change: claim.change, task: claim.task, executor: claim.executor, a2aTask: binding.task,
    key: question.key, question: question.text, options: question.options,
    ...(question.suggested !== undefined ? { suggested: question.suggested } : {}) });
  appendLog(ctx.root, ctx.config, { event: 'a2a.question', change: claim.change, task: claim.task,
    executor: claim.executor, a2aTask: binding.task, detail: question.text.slice(0, 500) });
}
