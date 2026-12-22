import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { agentLine } from '../a2a/agent-text.js';
import { listed, RegistryItemError } from './registry-client.js';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TEXT_LIMIT = 64;
const text = (value) => typeof value === 'string' && value !== '' ? agentLine(value, TEXT_LIMIT) || null : null;
export async function registryA2aAgents(call) {
    let answer;
    try {
        answer = await call('list_a2a_agents');
    }
    catch (error) {
        if (error instanceof RegistryItemError || error instanceof McpError)
            return [];
        throw error;
    }
    const agents = [];
    for (const item of listed(answer, 'a2a_agents')) {
        const version = text(item.version);
        if (typeof item.id !== 'string' || !ID.test(item.id) || version === null)
            continue;
        agents.push({ id: item.id, version, agentVersion: text(item.agent_version), allowed: item.allowed === true });
    }
    return agents;
}
