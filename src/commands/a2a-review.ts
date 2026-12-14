import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { reviewA2a } from '../a2a/review.js';
import { SdlcError } from '../core/errors.js';
import { t } from '../core/i18n.js';

/** `sdlc review a2a` (E30 B360): one review pass from an A2A agent into review.md; it decides no gate. */
export async function reviewA2aCommand(opts: {
  change?: string; executor?: string; skill?: string; wait?: string; base?: string; json?: boolean;
}): Promise<void> {
  try {
    if (!opts.executor) throw new SdlcError('executor_required', { key: 'error.executor_required' });
    const ctx = loadProject();
    const result = await reviewA2a(ctx, { ...opts, executor: opts.executor });
    if (opts.json) {
      printJson(result);
      return;
    }
    line(t('review.a2a.done', { task: result.a2aTask, findings: String(result.findings), raw: String(result.raw) }));
  } catch (error) {
    reportFailure(error, opts.json);
  }
}
