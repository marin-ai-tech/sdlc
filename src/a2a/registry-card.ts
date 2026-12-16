import { loadConfig } from '../core/config.js';
import { SdlcError } from '../core/errors.js';
import type { Executor } from '../core/executors.js';
import { projectPaths } from '../core/project.js';
import { RegistryItemError, registryServer, withRegistry } from '../team/registry-client.js';
import { agentLine } from './agent-text.js';
import { fetchA2aCard, type A2aCard } from './card.js';

/**
 * E30 B361: the card of an A2A executor, from its `card:` address or through the team registry (`registry:`). For a
 * registry agent the registry's policy must allow it and the agent must serve the card the registry reviewed (its
 * `card_digest`). The person's accepted digest is checked by the caller afterwards, as for `card:`. The registry is
 * trusted for policy, never for the card itself: the bytes always come from the agent under the address rules.
 */

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const REASON_LIMIT = 300;
const REASONS_MAX = 5;

interface RegistryAgent {
  cardUrl: string;
  digest: string;
  allowed: boolean;
  reasons: string[];
}

function unavailable(id: string, detail: string): never {
  throw new SdlcError('a2a_registry_unavailable',
    { key: 'error.a2a_registry_unavailable', params: { agent: id, detail: agentLine(detail, REASON_LIMIT) } });
}

function parseAgent(id: string, answer: unknown): RegistryAgent {
  const raw = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer as Record<string, unknown> : {};
  const policy = raw.policy && typeof raw.policy === 'object' ? raw.policy as Record<string, unknown> : {};
  if (typeof raw.card_url !== 'string' || typeof raw.card_digest !== 'string' || !DIGEST.test(raw.card_digest)
    || typeof policy.allowed !== 'boolean') unavailable(id, 'the answer of get_a2a_agent is not valid');
  const reasons = Array.isArray(policy.reasons) ? policy.reasons : [];
  return {
    cardUrl: raw.card_url as string,
    digest: raw.card_digest as string,
    allowed: policy.allowed as boolean,
    reasons: reasons.filter((reason): reason is string => typeof reason === 'string')
      .slice(0, REASONS_MAX).map((reason) => agentLine(reason, REASON_LIMIT)),
  };
}

async function registryAgent(root: string, id: string): Promise<RegistryAgent> {
  const server = registryServer(loadConfig(projectPaths(root).sdlcConfig));
  if (!server) unavailable(id, 'team.registry is not set');
  try {
    return parseAgent(id, await withRegistry(server, (call) => call('get_a2a_agent', { id })));
  } catch (error) {
    if (error instanceof SdlcError && error.code === 'a2a_registry_unavailable') throw error;
    const detail = error instanceof RegistryItemError || error instanceof Error ? error.message : String(error);
    return unavailable(id, agentLine(detail, REASON_LIMIT));
  }
}

/** The card an A2A executor serves now; for a registry agent, only once the registry allows it and has reviewed it. */
export async function resolveA2aCard(root: string, executor: Executor): Promise<A2aCard> {
  if (executor.type !== 'a2a' || executor.registry === undefined) return fetchA2aCard(executor);
  const agent = await registryAgent(root, executor.registry);
  if (!agent.allowed) {
    throw new SdlcError('a2a_registry_refused', { key: 'error.a2a_registry_refused',
      params: { agent: executor.registry, reasons: agent.reasons.join('; ') || '-' } });
  }
  const card = await fetchA2aCard({ ...executor, card: agent.cardUrl });
  if (card.digest !== agent.digest) {
    throw new SdlcError('a2a_registry_mismatch', { key: 'error.a2a_registry_mismatch',
      params: { agent: executor.registry } });
  }
  return card;
}
