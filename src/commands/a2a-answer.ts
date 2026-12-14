import { answerQuestion } from '../a2a/answer.js';
import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { agentEnvironment } from '../core/agent-env.js';
import { SdlcError } from '../core/errors.js';
import { humanCommandFix } from '../core/human-command.js';
import { t } from '../core/i18n.js';

interface AnswerOptions {
  change: string;
  task: string;
  text: string;
  json?: boolean;
}

/** `sdlc task answer` (E30 B359): only a person answers an A2A agent's question. */
export async function taskAnswerCommand(opts: AnswerOptions): Promise<void> {
  try {
    if (agentEnvironment()) {
      throw new SdlcError('agent_cannot_answer', { key: 'error.agent_cannot_answer' },
        humanCommandFix(`task answer --change ${opts.change} --task ${opts.task}`));
    }
    const ctx = loadProject();
    const result = await answerQuestion(ctx, { change: opts.change, task: opts.task, text: opts.text });
    if (opts.json) {
      printJson({ answered: result });
      return;
    }
    line(t('task.answer.done', { item: result.item, executor: result.executor, task: result.a2aTask }));
  } catch (error) {
    reportFailure(error, opts.json);
  }
}
