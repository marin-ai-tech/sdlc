import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { agentLine } from '../a2a/agent-text.js';
import { listed, RegistryItemError, type RegistryCall } from './registry-client.js';

/**
 * E30 B361: the A2A agents the team registry offers (`list_a2a_agents`, SkillForge's sdlc-registry plugin), shown by
 * `sdlc team sync`. Shown only: registering an executor stays a person's edit of `openspec/executors.yaml`. A
 * registry without the tool offers none.
 */

export interface RegistryA2aAgent {
  id: string;
  version: string;
  agentVersion: string | null;
  allowed: boolean;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEXT_LIMIT = 64;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? agentLine(value, TEXT_LIMIT) || null : null;

export async function registryA2aAgents(call: RegistryCall): Promise<RegistryA2aAgent[]> {
  let answer: unknown;
  try {
    answer = await call('list_a2a_agents');
  } catch (error) {
    if (error instanceof RegistryItemError || error instanceof McpError) return [];
    throw error;
  }
  const agents: RegistryA2aAgent[] = [];
  for (const item of listed(answer, 'a2a_agents')) {
    const version = text(item.version);
    if (typeof item.id !== 'string' || !ID.test(item.id) || version === null) continue;
    agents.push({ id: item.id, version, agentVersion: text(item.agent_version), allowed: item.allowed === true });
  }
  return agents;
}
