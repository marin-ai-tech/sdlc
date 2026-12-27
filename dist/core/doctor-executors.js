import { fetchA2aCard } from '../a2a/card.js';
import { readExecutors } from './executors.js';
import { toDiagnostic } from './errors.js';
import { t } from './i18n.js';
/** Only registered A2A agents are contacted; no token value enters a diagnostic. */
export async function doctorExecutorChecks(root, env, loc) {
    const checks = [];
    let executors;
    try {
        executors = readExecutors(root);
    }
    catch (error) {
        const diagnostic = toDiagnostic(error);
        return [{ check: 'executors', status: 'error', code: diagnostic.code, message: diagnostic.message }];
    }
    for (const executor of executors?.values() ?? []) {
        if (executor.type !== 'a2a')
            continue;
        if (!executor.tokenEnv || !env[executor.tokenEnv]) {
            checks.push({ check: `executor ${executor.id} token`, status: 'warn', code: 'a2a_token_missing',
                message: t('error.a2a_token_missing', { variable: executor.tokenEnv ?? '' }, loc) });
        }
        try {
            const card = await fetchA2aCard(executor);
            const changed = !!executor.cardSha256 && executor.cardSha256 !== card.digest;
            const accepted = executor.cardSha256 === card.digest;
            checks.push({ check: `executor ${executor.id} card`, status: changed ? 'warn' : 'ok',
                ...(changed ? { code: 'a2a_card_changed' } : {}),
                message: changed ? t('doctor.a2aCardChanged', { executor: executor.id }, loc) :
                    t('doctor.a2aCardStatus', { executor: executor.id, version: card.version,
                        status: t(accepted ? 'doctor.a2aAccepted' : 'doctor.a2aNotAccepted', undefined, loc) }, loc) });
        }
        catch (error) {
            const diagnostic = toDiagnostic(error);
            checks.push({ check: `executor ${executor.id} card`, status: 'warn', code: diagnostic.code,
                message: diagnostic.message });
        }
    }
    return checks;
}
