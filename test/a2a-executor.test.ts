import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { stringify } from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultConfig, serializeConfig } from '../dist/core/config.js';
import { humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';
import { reckonLikeCard, startCardServer, type CardServer } from './fixtures/a2a-card-server.js';

// E30 wave 1 (B355, B356): an A2A agent registered as an executor of type a2a, its card fetched safely, a person
// accepting its digest, and the token never leaving the call. Lead's acceptance test.

const TOKEN = 'rkc_testtoken_0123456789abcdefghijklmnopqrstuv';
const servers: CardServer[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.stop())); });

async function server(card: unknown = reckonLikeCard(), mode?: Parameters<typeof startCardServer>[1]) {
  const s = await startCardServer(card, mode);
  servers.push(s);
  return s;
}

function project(entry: Record<string, unknown>, extraYaml = '') {
  const root = tempDir('sdlc-a2a-executor-');
  initGitRepo(root);
  write(path.join(root, 'openspec/config.yaml'), 'schema: spec-driven\n');
  write(path.join(root, 'openspec/sdlc.yaml'), stringify(serializeConfig(defaultConfig())));
  const yaml = `# registry kept by a person\n${stringify({ executors: { reckon: entry } })}${extraYaml}`;
  write(path.join(root, 'openspec/executors.yaml'), yaml);
  const home = tempDir('sdlc-a2a-person-');
  const person = (args: string[], extra: NodeJS.ProcessEnv = {}) => runCli(args, root, humanEnv(home, extra));
  const agent = (args: string[]) => runCli(args, root, humanEnv(home, { SDLC_AGENT: 'test' }));
  const registry = () => read(path.join(root, 'openspec/executors.yaml'));
  const log = () => {
    const file = path.join(root, 'openspec/.sdlc/log.jsonl');
    return fs.existsSync(file) ? read(file) : '';
  };
  return { root, person, agent, registry, log };
}

function entry(card: string, extra: Record<string, unknown> = {}) {
  return { type: 'a2a', card, token_env: 'RECKON_A2A_TOKEN', workspace: '../shop-a2a', max_risk: 'medium', ...extra };
}

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const digestOf = (bytes: string) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

describe('E30 wave 1: an A2A agent is registered as an executor of type a2a', () => {
  it('A1 a complete a2a entry parses and is listed without any token value', async () => {
    const p = project(entry('http://127.0.0.1:7710/.well-known/agent-card.json'));
    const r = p.person(['task', 'executors', '--json']);
    expect(r.code, code(r)).toBe(0);
    const listed = r.json().executors.find((e: { id: string }) => e.id === 'reckon');
    expect(listed).toMatchObject({ type: 'a2a', card: 'http://127.0.0.1:7710/.well-known/agent-card.json',
      tokenEnv: 'RECKON_A2A_TOKEN', workspace: '../shop-a2a' });
    expect(r.stdout).not.toContain('rkc_');
  });

  it.each([
    ['token', { token: TOKEN }],
    ['token_env', { token_env: TOKEN }],
    ['token_sha256', { token_sha256: 'a'.repeat(64) }],
    ['card_sha256', { card_sha256: 'sha256:abc123' }],
  ])('A2 a2a field %s with a token value or a bad form is refused by name', (field, extra) => {
    const p = project(entry('http://127.0.0.1:7710/.well-known/agent-card.json', extra));
    const r = p.person(['task', 'executors', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('executors_invalid');
    expect(code(r)).toContain('reckon');
    expect(code(r)).toContain(field);
    expect(code(r)).not.toContain(TOKEN);
  });
});

describe('E30 wave 1: the card is fetched only from a safe address with limits', () => {
  it('C1 check shows the version, skills and the digest of the exact bytes served; not accepted yet', async () => {
    const s = await server();
    const p = project(entry(s.cardUrl));
    const served = await (await fetch(s.cardUrl)).text();
    const r = p.agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code, code(r)).toBe(0);
    const out = r.json();
    expect(out).toMatchObject({ executor: 'reckon', version: '3.232.2', accepted: false, digest: digestOf(served) });
    expect(out.skills).toEqual(['rescue', 'review']);
  }, 30000);

  it('C2 an http card on a public address is refused before any request', () => {
    const p = project(entry('http://93.184.216.34/.well-known/agent-card.json'));
    const started = Date.now();
    const r = p.agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_card_address');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it.each([
    ['https://user:pass@example.com/.well-known/agent-card.json'],
    ['ftp://127.0.0.1/.well-known/agent-card.json'],
  ])('C3 a card URL %s with user info or another scheme is refused', (card) => {
    const p = project(entry(card));
    const r = p.agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_card_address');
    expect(code(r)).not.toContain('pass@');
  });

  it.each([
    ['redirect', 'a2a_redirect'],
    ['big-card', 'a2a_card_too_large'],
    ['silent', 'a2a_timeout'],
  ] as const)('C4 a card server answering with %s is refused as %s within 7 seconds', async (mode, expected) => {
    const s = await server(reckonLikeCard(), mode);
    const p = project(entry(s.cardUrl));
    // The 5 s card timeout runs inside the CLI; its start-up is measured here and taken off, because under a loaded
    // Windows run it alone passed 2 s and C4 (silent) failed at 7.7 s twice while the timeout held (B362 audit).
    const bootStart = Date.now();
    p.agent(['--version']);
    const boot = Date.now() - bootStart;
    const started = Date.now();
    const r = p.agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain(expected);
    expect(Date.now() - started - boot).toBeLessThan(7000);
  }, 30000);

  it('C5 an interface on another origin than the card is refused', async () => {
    const card = { ...reckonLikeCard(), supportedInterfaces: [
      { url: 'http://127.0.0.1:9/a2a/v1', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }] };
    const s = await server(card);
    const r = project(entry(s.cardUrl)).agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_interface_origin');
  }, 30000);

  it.each([
    ['no skills', { skills: [] }],
    ['no version', { version: undefined }],
    ['an old protocol', { supportedInterfaces: [
      { url: '{{origin}}/a2a/v1', protocolBinding: 'JSONRPC', protocolVersion: '0.3' }] }],
  ])('C6 a card with %s is refused as a2a_card_invalid', async (_name, change) => {
    const s = await server({ ...reckonLikeCard(), ...change });
    const r = project(entry(s.cardUrl)).agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_card_invalid');
  }, 30000);
});

describe('E30 wave 1: a person accepts a card digest and a changed card waits for a person', () => {
  async function checked() {
    const s = await server();
    const p = project(entry(s.cardUrl));
    const digest = p.agent(['task', 'executors', 'check', 'reckon', '--json']).json().digest as string;
    return { s, p, digest };
  }

  it('P1 a person accepts the digest check showed; the rest of the registry is kept', async () => {
    const { p, digest } = await checked();
    const r = p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest, '--json']);
    expect(r.code, code(r)).toBe(0);
    expect(p.registry()).toContain(`card_sha256: ${digest}`);
    expect(p.registry()).toContain('# registry kept by a person');
    const records = p.log().trim().split('\n').filter((l) => l.includes('executor.card_accepted'));
    expect(records).toHaveLength(1);
    expect(JSON.parse(records[0])).toMatchObject({ executor: 'reckon', digest, version: '3.232.2' });
    expect(p.agent(['task', 'executors', 'check', 'reckon', '--json']).json().accepted).toBe(true);
  }, 60000);

  it('P2 an agent cannot accept a card', async () => {
    const { p, digest } = await checked();
    const before = p.registry();
    const r = p.agent(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest, '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('agent_cannot_accept_card');
    expect(p.registry()).toBe(before);
    expect(p.log()).not.toContain('executor.card_accepted');
  }, 60000);

  it('P3 a card that changed after acceptance is not accepted until a person accepts it again', async () => {
    const { s, p, digest } = await checked();
    expect(p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest]).code).toBe(0);
    await s.setCard(reckonLikeCard('3.233.0'));
    const r = p.agent(['task', 'executors', 'check', 'reckon', '--json']);
    expect(r.json()).toMatchObject({ accepted: false, version: '3.233.0' });
    expect(code(r)).toContain('a2a_card_changed');
    expect(r.json().digest).not.toBe(digest);
  }, 60000);

  it('P4 a stale expected digest is refused: nothing written, nothing logged', async () => {
    const { s, p, digest } = await checked();
    await s.setCard(reckonLikeCard('3.233.0'));
    const before = p.registry();
    const r = p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest, '--json']);
    expect(r.code).not.toBe(0);
    expect(p.registry()).toBe(before);
    expect(p.log()).not.toContain('executor.card_accepted');
  }, 60000);

  it('P5 a short digest is refused', async () => {
    const { p, digest } = await checked();
    const r = p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest.slice(0, 19), '--json']);
    expect(r.code).not.toBe(0);
    expect(p.registry()).not.toContain('card_sha256');
  }, 60000);
});

describe('E30 wave 1: the token never leaves the call; doctor reports a2a executors', () => {
  async function accepted(mode: Parameters<typeof startCardServer>[1] = 'card') {
    const s = await server(reckonLikeCard(), mode);
    const p = project(entry(s.cardUrl));
    const digest = p.agent(['task', 'executors', 'check', 'reckon', '--json']).json().digest as string;
    expect(p.person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest]).code).toBe(0);
    return { s, p };
  }

  async function call(root: string) {
    const { callA2a } = await import('../dist/a2a/client.js');
    const previous = process.env.RECKON_A2A_TOKEN;
    process.env.RECKON_A2A_TOKEN = TOKEN;
    try {
      await callA2a(root, 'reckon', 'ListTasks', { pageSize: 1 });
      return { error: undefined as unknown };
    } catch (error) {
      return { error };
    } finally {
      if (previous === undefined) delete process.env.RECKON_A2A_TOKEN;
      else process.env.RECKON_A2A_TOKEN = previous;
    }
  }

  it('T1 a 401 that echoes the token does not put the token into the error', async () => {
    const { s, p } = await accepted();
    await s.setMode('echo-401');
    const { error } = await call(p.root);
    expect(error).toBeDefined();
    const text = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`;
    expect(text).not.toContain(TOKEN);
    expect(p.log()).not.toContain(TOKEN);
  }, 60000);

  it('T2 an oversized answer is refused as a2a_answer_too_large', async () => {
    const { s, p } = await accepted();
    await s.setMode('big-answer');
    const { error } = await call(p.root);
    expect((error as { code?: string }).code).toBe('a2a_answer_too_large');
  }, 60000);

  it('T3 an answer that never finishes is refused as a2a_timeout', async () => {
    const { s, p } = await accepted();
    await s.setMode('endless-answer');
    const { error } = await call(p.root);
    expect((error as { code?: string }).code).toBe('a2a_timeout');
  }, 90000);

  it('T4 a missing token variable is refused by its name, and a changed card is not called', async () => {
    const { s, p } = await accepted();
    const { callA2a } = await import('../dist/a2a/client.js');
    delete process.env.RECKON_A2A_TOKEN;
    await expect(callA2a(p.root, 'reckon', 'ListTasks', { pageSize: 1 }))
      .rejects.toMatchObject({ code: 'a2a_token_missing' });
    await s.setCard(reckonLikeCard('3.233.0'));
    const { error } = await call(p.root);
    expect((error as { code?: string }).code).toBe('a2a_card_changed');
  }, 60000);

  it('T5 a successful call returns the agent result', async () => {
    const { p } = await accepted();
    const { callA2a } = await import('../dist/a2a/client.js');
    process.env.RECKON_A2A_TOKEN = TOKEN;
    try {
      await expect(callA2a(p.root, 'reckon', 'ListTasks', { pageSize: 1 })).resolves.toEqual({ tasks: [] });
    } finally { delete process.env.RECKON_A2A_TOKEN; }
  }, 60000);

  it('D1 doctor names a changed card and a missing token variable, with no token value', async () => {
    const { s, p } = await accepted();
    await s.setCard(reckonLikeCard('3.233.0'));
    const r = p.person(['doctor', '--json'], { RECKON_A2A_TOKEN: '' });
    const text = code(r);
    expect(text).toContain('reckon');
    expect(text).toContain('a2a_card_changed');
    expect(text).toContain('RECKON_A2A_TOKEN');
    expect(text).not.toContain(TOKEN);
  }, 60000);
});
