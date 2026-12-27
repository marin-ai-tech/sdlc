import { resolveA2aCard } from '../a2a/registry-card.js';
import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { agentEnvironment } from '../core/agent-env.js';
import { SdlcError } from '../core/errors.js';
import { acceptExecutorCard, readExecutors } from '../core/executors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { t } from '../core/i18n.js';
import { humanCommandFix } from '../core/human-command.js';
import { appendLog } from '../core/log.js';
import { settingsWrite } from '../plugins/activation.js';
const DIGEST = /^sha256:[0-9a-f]{64}$/;
function a2aExecutor(root, id) {
    const executor = readExecutors(root)?.get(id);
    if (!executor || executor.type !== 'a2a') {
        throw new SdlcError('unknown_executor', { key: 'error.unknown_executor' });
    }
    return executor;
}
export async function taskExecutorCheckCommand(id, opts) {
    try {
        const root = loadProject().root;
        const executor = a2aExecutor(root, id);
        const card = await resolveA2aCard(root, executor);
        const accepted = executor.cardSha256 === card.digest;
        const changed = !!executor.cardSha256 && !accepted;
        const result = { executor: id, version: card.version, skills: card.skills, digest: card.digest, accepted,
            ...(changed ? { code: 'a2a_card_changed' } : {}) };
        if (opts.json)
            printJson(result);
        else
            line(`${id} ${card.version} ${card.digest} ${accepted ? 'accepted' : 'not accepted'}`);
        if (changed) {
            if (!opts.json)
                line(`a2a_card_changed: ${t('error.a2a_card_changed')}`);
            process.exitCode = 1;
        }
    }
    catch (error) {
        reportFailure(error, opts.json);
    }
}
export async function taskExecutorAcceptCommand(id, expected, opts) {
    try {
        if (agentEnvironment()) {
            throw new SdlcError('agent_cannot_accept_card', { key: 'error.agent_cannot_accept_card' }, humanCommandFix(`task executors accept ${id}`));
        }
        if (!DIGEST.test(expected))
            throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
        const ctx = loadProject();
        const executor = a2aExecutor(ctx.root, id);
        const card = await resolveA2aCard(ctx.root, executor);
        if (card.digest !== expected)
            throw new SdlcError('a2a_card_changed', { key: 'error.a2a_card_changed' });
        settingsWrite(ctx.paths.sdlcConfig, !!ctx.config.plugins, () => acceptExecutorCard(ctx.root, id, card.digest));
        const by = formatIdentity(gitIdentity(ctx.root));
        appendLog(ctx.root, ctx.config, { event: 'executor.card_accepted', executor: id,
            digest: card.digest, version: card.version, ...(by ? { by } : {}) });
        if (opts.json)
            printJson({ executor: id, digest: card.digest, version: card.version, accepted: true });
        else
            line(`${id} accepted ${card.digest}`);
    }
    catch (error) {
        reportFailure(error, opts.json);
    }
}
