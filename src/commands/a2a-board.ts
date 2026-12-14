import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { sendTask, type SendOptions } from '../a2a/send.js';
import { syncTasks } from '../a2a/sync.js';
import { publicClaim } from '../core/board-service.js';
import { t } from '../core/i18n.js';
import { cliActor } from '../plugins/broker.js';

/** `sdlc board send` and `sdlc board sync` (E30 wave 2): work assignment and state, never a gate decision. */

export async function boardSendCommand(opts: SendOptions & { json?: boolean }): Promise<void> {
  try {
    const ctx = loadProject();
    const { claim, item, a2a } = await sendTask(ctx, opts, cliActor(ctx.root, opts.executor));
    if (opts.json) {
      printJson({ claim: publicClaim(claim), item, a2a });
      return;
    }
    line(t('board.send.done', { item: claim.item, executor: claim.executor, task: a2a.task }));
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

export async function boardSyncCommand(opts: { change?: string; wait?: string; json?: boolean }): Promise<void> {
  try {
    const ctx = loadProject();
    const entries = await syncTasks(ctx, opts, cliActor(ctx.root));
    if (opts.json) {
      printJson({ synced: entries });
      return;
    }
    if (entries.length === 0) {
      line(t('board.sync.none'));
      return;
    }
    for (const entry of entries) {
      const state = entry.state === undefined ? '' : ` ${entry.state}`;
      const code = entry.code === undefined ? '' : ` (${entry.code})`;
      line(`  ${entry.item}  ${entry.a2aTask}${state}  ${entry.outcome}${code}`);
    }
  } catch (error) {
    reportFailure(error, opts.json);
  }
}
