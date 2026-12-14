import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { reckonLikeCard } from './fixtures/a2a-card-server.js';
import { type AgentDouble } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE } from './fixtures/a2a-project.js';
import { git, read, REPO_ROOT, tempDir, write } from './helpers.js';

// E30 B361: an A2A executor taken from the team registry (SkillForge's get_a2a_agent): the registry's policy and its
// card digest are checked before the person's accepted digest, and team sync lists the registry's A2A agents. The
// fake registry answers as SkillForge's sdlc-registry plugin does. Lead's acceptance test.

const FAKE = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-registry.mjs').replace(/\\/g, '/');
const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

interface Agent { id: string; version: string; agent_version: string; card_url: string; card_digest: string;
  allowed: boolean; reasons?: string[] }

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

async function digestOf(url: string): Promise<string> {
  const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** The planned A2A project with the registry server configured; `entry` changes the executor entry. */
async function project(opts: { agents?: (url: string, digest: string) => Agent[] | undefined;
  entry?: (e: Record<string, unknown>) => void } = {}) {
  const file = path.join(tempDir('sdlc-a2a-registry-data-'), 'registry.json');
  fs.writeFileSync(file, JSON.stringify({ roles: [], skills: [] }));
  const p = await a2aProject(doubles, { env: { FAKE_REGISTRY_FILE: file } });
  const serve = async (agents: Agent[] | undefined) =>
    fs.writeFileSync(file, JSON.stringify({ roles: [], skills: [], ...(agents ? { a2aAgents: agents } : {}) }));
  const digest = await digestOf(p.agent.cardUrl);
  await serve(opts.agents ? opts.agents(p.agent.cardUrl, digest) : undefined);
  const sdlc = path.join(p.root, 'openspec/sdlc.yaml');
  const config = parse(read(sdlc));
  config.mcp = { servers: { registry: { type: 'stdio', command: ['node', FAKE], stages: [] } } };
  config.team = { registry: 'registry' };
  write(sdlc, stringify(config));
  const executors = path.join(p.root, 'openspec/executors.yaml');
  const registry = parse(read(executors));
  const entry = registry.executors.reckon as Record<string, unknown>;
  delete entry.card;
  delete entry.card_sha256;
  entry.registry = 'reckon';
  opts.entry?.(entry);
  write(executors, stringify(registry));
  git(p.root, ['add', '-A']);
  git(p.root, ['commit', '-q', '-m', 'the A2A agent comes from the team registry']);
  const check = () => p.cli(['task', 'executors', 'check', 'reckon', '--json']);
  const accept = (d: string) => p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', d, '--json']);
  const send = () => p.cli(['board', 'send', '--change', CHANGE, '--task', '1.2', '--executor', 'reckon', '--json']);
  const sent = async () => (await p.agent.calls()).filter((c) => c.method === 'SendMessage');
  return { ...p, serve, digest, check, accept, send, sent };
}

const allowed = (url: string, digest: string, extra: Partial<Agent> = {}): Agent => ({ id: 'reckon',
  version: '3.221.0', agent_version: '3.221.0', card_url: url, card_digest: digest, allowed: true, ...extra });

describe('E30 B361: an A2A executor from the team registry', () => {
  it('G1 an allowed registry agent is checked, accepted by a person and reached by board send', async () => {
    const p = await project({ agents: (url, digest) => [allowed(url, digest)] });
    const checked = p.check();
    expect(checked.code, code(checked)).toBe(0);
    expect(checked.json().digest).toBe(p.digest);
    expect(p.accept(p.digest).code).toBe(0);
    await p.agent.script({ states: ['WORKING'] });
    const sent = p.send();
    expect(sent.code, code(sent)).toBe(0);
    expect(await p.sent()).toHaveLength(1);
  }, 240000);

  it('G2 the registry policy refuses the agent: check and send fail with its reason, nothing is sent', async () => {
    const p = await project({ agents: (url, digest) => [allowed(url, digest,
      { allowed: false, reasons: ['card_url is outside the A2A policy'] })] });
    const checked = p.check();
    expect(checked.code).not.toBe(0);
    expect(code(checked)).toContain('a2a_registry_refused');
    expect(code(checked)).toContain('card_url is outside the A2A policy');
    expect(code(p.send())).toContain('a2a_registry_refused');
    expect(await p.sent()).toHaveLength(0);
  }, 240000);

  it('G3 the agent serves another card than the registry reviewed: refused, nothing is sent', async () => {
    const wrong = `sha256:${'0'.repeat(64)}`;
    const p = await project({ agents: (url) => [allowed(url, wrong)] });
    expect(code(p.check())).toContain('a2a_registry_mismatch');
    expect(code(p.accept(p.digest))).toContain('a2a_registry_mismatch');
    expect(code(p.send())).toContain('a2a_registry_mismatch');
    expect(await p.sent()).toHaveLength(0);
  }, 240000);

  it('G4 a new card version reviewed by the registry still waits for a person', async () => {
    const p = await project({ agents: (url, digest) => [allowed(url, digest)] });
    expect(p.accept(p.digest).code).toBe(0);
    await p.agent.setCard({ ...reckonLikeCard(), version: '3.300.0' });
    const next = await digestOf(p.agent.cardUrl);
    expect(next).not.toBe(p.digest);
    await p.serve([allowed(p.agent.cardUrl, next, { version: '3.300.0', agent_version: '3.300.0' })]);
    expect(code(p.send())).toContain('a2a_card_changed');
    expect(await p.sent()).toHaveLength(0);
    expect(p.accept(next).code).toBe(0);
    await p.agent.script({ states: ['WORKING'] });
    expect(p.send().code).toBe(0);
  }, 240000);

  it('G5 card and registry are exclusive: both, or neither, refuse the executor registry by field', async () => {
    const both = await project({ agents: (url, digest) => [allowed(url, digest)],
      entry: (e) => { e.card = 'http://127.0.0.1:9/.well-known/agent-card.json'; } });
    const twice = both.check();
    expect(code(twice)).toContain('executors_invalid');
    expect(code(twice)).toMatch(/registry|card/);
    const neither = await project({ agents: (url, digest) => [allowed(url, digest)],
      entry: (e) => { delete e.registry; } });
    expect(code(neither.check())).toContain('executors_invalid');
  }, 480000);
});

describe('E30 B361: team sync lists the registry A2A agents', () => {
  it('G6 the registry agents with their policy verdict; roles sync as before', async () => {
    const p = await project({ agents: (url, digest) => [allowed(url, digest),
      allowed(url, digest, { id: 'old', allowed: false }), allowed(url, digest, { id: 'Not An Id' })] });
    const r = p.person(['team', 'sync', '--json']);
    expect(r.code, code(r)).toBe(0);
    const agents = r.json().registry.a2aAgents as Array<{ id: string; allowed: boolean }>;
    expect(agents.map((a) => [a.id, a.allowed])).toEqual([['reckon', true], ['old', false]]);
    expect(r.json().registry.reachable).toBe(true);
  }, 240000);

  it('G7 an older registry without list_a2a_agents: sync succeeds and lists none', async () => {
    const p = await project();
    const r = p.person(['team', 'sync', '--json']);
    expect(r.code, code(r)).toBe(0);
    expect(r.json().registry.a2aAgents).toEqual([]);
  }, 240000);
});
