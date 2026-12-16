import { createHash } from 'node:crypto';
import { SdlcError } from '../core/errors.js';
import type { Executor } from '../core/executors.js';
import { hasUnsafeText } from './agent-text.js';
import { requestBytes } from './http.js';

export const CARD_LIMIT = 64 * 1024;
export const CARD_TIMEOUT_MS = 5_000;
export const CARD_VERSION_MAX = 128;

function invalidCard(): never {
  throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
}

/**
 * 0.39.1: the card's identity text (version, skill ids) is refused rather than cleaned when it holds a character
 * cleaning would remove, or when the version is too long, so a person never accepts a card whose shown identity
 * differs from its bytes. The refusal never repeats the card's text.
 */
function assertPlainIdentity(version: string, skills: Array<{ id: string }>): void {
  if (version.length > CARD_VERSION_MAX || hasUnsafeText(version)) invalidCard();
  if (skills.some((skill) => hasUnsafeText(skill.id))) invalidCard();
}

export interface A2aCard {
  version: string;
  skills: string[];
  digest: string;
  interfaceUrl: string;
}

function parsedCard(bytes: Buffer, cardUrl: string): A2aCard {
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalidCard();
  const card = raw as Record<string, unknown>;
  if (typeof card.version !== 'string' || !card.version || !Array.isArray(card.skills) ||
    card.skills.length === 0 || card.skills.some((skill) => !skill || typeof skill !== 'object' ||
      typeof (skill as Record<string, unknown>).id !== 'string')) invalidCard();
  assertPlainIdentity(card.version as string, card.skills as Array<{ id: string }>);
  const interfaces = card.supportedInterfaces;
  const chosen = Array.isArray(interfaces) ? interfaces.find((item) => item && typeof item === 'object' &&
    item.protocolBinding === 'JSONRPC' && item.protocolVersion === '1.0' && typeof item.url === 'string') : undefined;
  if (!chosen) throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
  let interfaceUrl: URL;
  try {
    interfaceUrl = new URL(chosen.url);
  } catch {
    throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
  }
  if (interfaceUrl.origin !== new URL(cardUrl).origin || interfaceUrl.username || interfaceUrl.password) {
    throw new SdlcError('a2a_interface_origin', { key: 'error.a2a_interface_origin' });
  }
  return {
    version: card.version,
    skills: card.skills.map((skill: { id: string }) => skill.id),
    digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    interfaceUrl: interfaceUrl.href,
  };
}

export async function fetchA2aCard(executor: Executor): Promise<A2aCard> {
  if (executor.type !== 'a2a' || !executor.card) {
    throw new SdlcError('a2a_card_invalid', { key: 'error.a2a_card_invalid' });
  }
  const bytes = await requestBytes(executor.card, 'GET', CARD_LIMIT, CARD_TIMEOUT_MS);
  return parsedCard(bytes, executor.card);
}
