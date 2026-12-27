import { SdlcError } from '../core/errors.js';
import { readExecutors } from '../core/executors.js';
import { agentRefusal } from './agent-error.js';
import { resolveA2aCard } from './registry-card.js';
import { requestBytes } from './http.js';
export const ANSWER_LIMIT = 4 * 1024 * 1024;
export const ANSWER_TIMEOUT_MS = 60_000;
/** Fetch the accepted card again before reading or transmitting the token. */
export async function callA2a(root, executorId, method, params) {
    // readExecutors names the bad field itself; the registry holds no secret, so its error passes through.
    const executor = readExecutors(root)?.get(executorId);
    if (!executor || executor.type !== 'a2a' || !executor.tokenEnv) {
        throw new SdlcError('unknown_executor', { key: 'error.unknown_executor' });
    }
    const card = await resolveA2aCard(root, executor);
    if (!executor.cardSha256)
        throw new SdlcError('a2a_card_not_accepted', { key: 'error.a2a_card_not_accepted' });
    if (executor.cardSha256 !== card.digest)
        throw new SdlcError('a2a_card_changed', { key: 'error.a2a_card_changed' });
    const token = process.env[executor.tokenEnv];
    if (!token) {
        throw new SdlcError('a2a_token_missing', { key: 'error.a2a_token_missing', params: { variable: executor.tokenEnv } });
    }
    let body;
    try {
        body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    }
    catch {
        throw new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
    }
    const bytes = await requestBytes(card.interfaceUrl, 'POST', ANSWER_LIMIT, ANSWER_TIMEOUT_MS, { 'A2A-Version': '1.0', Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body);
    let answer;
    try {
        answer = JSON.parse(bytes.toString('utf8'));
    }
    catch {
        throw new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
    }
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
        throw new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
    }
    const response = answer;
    if (response.jsonrpc === '2.0' && response.id === 1 && response.error !== undefined) {
        throw agentRefusal(response.error, token);
    }
    if (response.jsonrpc !== '2.0' || response.id !== 1 || !Object.prototype.hasOwnProperty.call(response, 'result')) {
        throw new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
    }
    return response.result;
}
