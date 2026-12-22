import { createHash } from 'node:crypto';
import { SdlcError } from '../core/errors.js';
import { hasUnsafeText } from './agent-text.js';
import { requestBytes } from './http.js';
export const CARD_LIMIT = 64 * 1024;
export const CARD_TIMEOUT_MS = 5_000;
export const CARD_VERSION_MAX = 128;
function invalidCard() {
    throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
}
/**
 * 0.39.1: the card's identity text (version, skill ids) is refused rather than cleaned when it holds a character
 * cleaning would remove, or when the version is too long, so a person never accepts a card whose shown identity
 * differs from its bytes. The refusal never repeats the card's text.
 */
function assertPlainIdentity(version, skills) {
    if (version.length > CARD_VERSION_MAX || hasUnsafeText(version))
        invalidCard();
    if (skills.some((skill) => hasUnsafeText(skill.id)))
        invalidCard();
}
function parsedCard(bytes, cardUrl) {
    let raw;
    try {
        raw = JSON.parse(bytes.toString('utf8'));
    }
    catch {
        throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        invalidCard();
    const card = raw;
    if (typeof card.version !== 'string' || !card.version || !Array.isArray(card.skills) ||
        card.skills.length === 0 || card.skills.some((skill) => !skill || typeof skill !== 'object' ||
        typeof skill.id !== 'string'))
        invalidCard();
    assertPlainIdentity(card.version, card.skills);
    const interfaces = card.supportedInterfaces;
    const chosen = Array.isArray(interfaces) ? interfaces.find((item) => item && typeof item === 'object' &&
        item.protocolBinding === 'JSONRPC' && item.protocolVersion === '1.0' && typeof item.url === 'string') : undefined;
    if (!chosen)
        throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
    let interfaceUrl;
    try {
        interfaceUrl = new URL(chosen.url);
    }
    catch {
        throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
    }
    if (interfaceUrl.origin !== new URL(cardUrl).origin || interfaceUrl.username || interfaceUrl.password) {
        throw new SdlcError('a2a_interface_origin', { key: 'error.a2a_interface_origin' });
    }
    return {
        version: card.version,
        skills: card.skills.map((skill) => skill.id),
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        interfaceUrl: interfaceUrl.href,
    };
}
export async function fetchA2aCard(executor) {
    if (executor.type !== 'a2a' || !executor.card) {
        throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
    }
    const bytes = await requestBytes(executor.card, 'GET', CARD_LIMIT, CARD_TIMEOUT_MS);
    return parsedCard(bytes, executor.card);
}
