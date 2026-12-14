import { callA2a } from './client.js';
import { inProgress } from '../core/board-a2a.js';
import { readBoard } from '../core/board-store.js';
import type { SdlcConfig } from '../core/config.js';
import { SdlcError } from '../core/errors.js';
import { appendLog } from '../core/log.js';

/**
 * E30 wave 2: before a claim bound to an A2A task in progress is released, sdlc asks the agent to cancel that task.
 * A refused or failed cancel is logged and the release still goes ahead: the board, not the agent, owns the claim.
 */
export async function cancelBoundTask(root: string, config: SdlcConfig, claimId: string,
  executor?: string): Promise<void> {
  const claim = readBoard(root).claims.find((entry) => entry.id === claimId && entry.state === 'held');
  if (claim?.a2a === undefined || !inProgress(claim.a2a) || claim.a2a.canceled) return;
  // The release below would refuse a wrong executor; then nothing is cancelled either.
  if (executor !== undefined && claim.executor !== executor) return;
  const entry = { change: claim.change, task: claim.task, executor: claim.executor, a2aTask: claim.a2a.task };
  try {
    await callA2a(root, claim.executor, 'CancelTask', { id: claim.a2a.task });
    appendLog(root, config, { event: 'a2a.task_canceled', ...entry });
  } catch (error) {
    const code = error instanceof SdlcError ? error.code : 'a2a_cancel_failed';
    appendLog(root, config, { event: 'a2a.cancel_refused', ...entry, detail: code });
  }
}
