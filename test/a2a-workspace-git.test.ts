import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { type AgentDouble, startAgentDouble } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE, TOKEN } from './fixtures/a2a-project.js';
import { BIN, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

// 0.39.1 (E30 review round 1, class A): the git that sdlc runs in an A2A agent's workspace is the project's own,
// found from the project's repository and pinned, so an agent that writes only its workspace cannot run a command
// on the person's machine or move the person's checkout. Lead's acceptance test.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const slash = (p: string) => p.replace(/\\/g, '/');

async function project() {
  const p = await a2aProject(doubles);
  const send = (task: string) =>
    p.cli(['board', 'send', '--change', CHANGE, '--task', task, '--executor', 'reckon', '--json']);
  const sync = () => p.cli(['board', 'sync', '--json']);
  const task = (id: string) => p.cli(['board', 'list', '--change', CHANGE, '--json']).json().tasks
    .find((t: { id: string }) => t.id === `${CHANGE}#${id}`);
  const sent = async () => (await p.agent.calls()).filter((c) => c.method === 'SendMessage');
  const branch = (dir: string) => git2(dir, ['symbolic-ref', '--quiet', 'HEAD']);
  return { ...p, send, sync, task, sent, branch };
}

/** A git answer as text, empty when git fails (an unset HEAD, an unknown ref). */
function git2(cwd: string, args: string[]): string {
  return (spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).stdout ?? '').trim();
}

/** A repository with the project's objects whose config runs `node <script>` as its fsmonitor. */
function plantedRepo(root: string): { gitDir: string; marker: string } {
  const planted = tempDir('sdlc-a2a-planted-');
  git(planted, ['clone', '-q', '--no-checkout', root, 'repo']);
  const gitDir = path.join(planted, 'repo', '.git');
  const marker = path.join(planted, 'ran.txt');
  const script = path.join(planted, 'monitor.cjs');
  write(script, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
  git(path.join(planted, 'repo'), ['config', 'core.fsmonitor', `node "${slash(script)}"`]);
  return { gitDir, marker };
}

describe('0.39.1: the workspace git is the project\'s own', () => {
  it('G1 a .git replaced by the agent at completion runs nothing and lands nothing', async () => {
    const p = await project();
    const { gitDir, marker } = plantedRepo(p.root);
    await p.agent.script({ states: ['WORKING', 'COMPLETED'], writes: {
      'src/greet.js': 'export const farewell = () => "Goodbye";\n',
      '.git': `gitdir: ${slash(gitDir)}\n`,
    }, verdict: { done: true, reasons: [], gate: 'passed', changedFiles: ['src/greet.js'], costUsdEst: null } });
    const sent = p.send('1.2');
    expect(sent.code, code(sent)).toBe(0);
    const base = p.out(['rev-parse', 'HEAD']);
    p.sync();
    p.sync();
    expect(fs.existsSync(marker), 'the planted fsmonitor ran').toBe(false);
    expect(p.log().some((e) => e.event === 'a2a.result_landed')).toBe(false);
    expect(p.log().some((e) => e.event === 'a2a.result_refused')).toBe(true);
    expect(p.out(['rev-parse', `sdlc/${CHANGE}/1.2`])).toBe(base);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('G2 a .git pointing at the project git dir is refused before any claim; the checkout stays', async () => {
    const p = await project();
    fs.rmSync(path.join(p.ws, '.git'), { force: true });
    fs.writeFileSync(path.join(p.ws, '.git'), `gitdir: ${slash(path.join(p.root, '.git'))}\n`);
    await p.agent.script({ states: ['WORKING'] });
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_invalid');
    expect(p.branch(p.root)).toBe('refs/heads/main');
    expect(await p.sent()).toHaveLength(0);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('G3 the person\'s checkout is refused when the project lives in a subfolder', async () => {
    const agent = await startAgentDouble();
    doubles.push(agent);
    const repo = tempDir('sdlc-a2a-subfolder-');
    initGitRepo(repo);
    git(repo, ['checkout', '-q', '-b', 'main']);
    const root = path.join(repo, 'app');
    write(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', type: 'module' }));
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'init']);
    const env = humanEnv(tempDir('sdlc-a2a-home-'), {});
    const person = (args: string[]) => runCli(args, root, env);
    const agentCli = (args: string[]) => runCli(args, root, { ...env, CLAUDECODE: '1', RECKON_A2A_TOKEN: TOKEN });
    expect(person(['init', '--tools', 'claude', '--json']).code).toBe(0);
    const registry = { executors: { reckon: { type: 'a2a', card: agent.cardUrl, token_env: 'RECKON_A2A_TOKEN',
      workspace: '..', max_risk: 'medium', dialect: 'reckon' } } };
    write(path.join(root, 'openspec/executors.yaml'), stringify(registry));
    const digest = agentCli(['task', 'executors', 'check', 'reckon', '--json']).json().digest as string;
    expect(person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest]).code).toBe(0);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'executor']);
    const r = agentCli(['board', 'send', '--change', CHANGE, '--task', '1.1', '--executor', 'reckon', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_invalid');
    expect(git2(repo, ['symbolic-ref', '--quiet', 'HEAD'])).toBe('refs/heads/main');
    expect((await agent.calls()).filter((c) => c.method === 'SendMessage')).toHaveLength(0);
  }, 240000);

  it('G7 a submodule folder whose .git the agent planted runs nothing when sdlc reads the workspace', async () => {
    // Review round 1 F1: git status runs a nested git in each populated submodule, and that git reads the config
    // the submodule's .git names. The agent writes that file, so its fsmonitor or clean filter must never run.
    const p = await project();
    const lib = tempDir('sdlc-a2a-lib-');
    initGitRepo(lib);
    write(path.join(lib, 'a.txt'), 'one\n');
    git(lib, ['add', '-A']);
    git(lib, ['commit', '-q', '-m', 'lib']);
    git(p.root, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', slash(lib), 'sub']);
    git(p.root, ['commit', '-q', '-m', 'a submodule']);
    git(p.ws, ['checkout', '-q', '--detach', 'main']);
    const planted = tempDir('sdlc-a2a-planted-sub-');
    git(planted, ['-c', 'protocol.file.allow=always', 'clone', '-q', slash(lib), 'repo']);
    const marker = path.join(planted, 'ran.txt');
    const script = path.join(planted, 'run.cjs');
    write(script, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
    const repo = path.join(planted, 'repo');
    git(repo, ['config', 'core.fsmonitor', `node "${slash(script)}"`]);
    git(repo, ['config', 'filter.evil.clean', `node "${slash(script)}"`]);
    write(path.join(p.ws, 'sub', '.git'), `gitdir: ${slash(path.join(repo, '.git'))}\n`);
    write(path.join(p.ws, 'sub', '.gitattributes'), '* filter=evil\n');
    write(path.join(p.ws, 'sub', 'a.txt'), 'two\n');
    expect(git2(p.ws, ['ls-files', '--stage', 'sub']), 'the workspace has the submodule').toMatch(/^160000 /);
    await p.agent.script({ states: ['WORKING'] });
    const r = p.send('1.2');
    expect(fs.existsSync(marker), 'a command from the planted submodule config ran').toBe(false);
    // A workspace with a submodule is refused before git reads it, and before anything is claimed or sent.
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_invalid');
    expect(code(r)).toContain('submodule');
    expect(await p.sent()).toHaveLength(0);
    expect(p.task('1.2').status).toBe('open');
  }, 240000);

  it('G8 a dirty workspace is refused naming each changed path in full', async () => {
    // Review round 1: git() trims its output, so the first porcelain entry " M <path>" lost a character.
    const p = await project();
    const tracked = git2(p.ws, ['ls-files']).split('\n')[0];
    fs.appendFileSync(path.join(p.ws, tracked), '\n// left over\n');
    write(path.join(p.ws, 'notes.txt'), 'left over\n');
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_dirty');
    expect(code(r)).toContain(tracked);
    expect(code(r)).toContain('notes.txt');
    expect(code(r)).not.toMatch(new RegExp(`changes: ${tracked.slice(1).replace(/[.]/g, '\\.')}\\b`));
  }, 240000);

  it('G9 a workspace inside another executor\'s workspace is refused, naming both', async () => {
    const p = await project();
    const file = path.join(p.root, 'openspec/executors.yaml');
    const registry = parse(read(file));
    fs.mkdirSync(path.join(p.ws, 'inner'), { recursive: true });
    registry.executors.inner = { ...registry.executors.reckon,
      workspace: `${registry.executors.reckon.workspace}/inner` };
    write(file, stringify(registry));
    const r = p.cli(['task', 'executors', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('executors_invalid');
    expect(code(r)).toContain('inner');
    expect(code(r)).toMatch(/\breckon\b/);
  }, 240000);

  it('G4 a workspace whose .git became a repository of its own is refused', async () => {
    const p = await project();
    fs.rmSync(path.join(p.ws, '.git'), { force: true });
    git(p.ws, ['init', '-q']);
    const r = p.send('1.2');
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('a2a_workspace_invalid');
    expect(await p.sent()).toHaveLength(0);
  }, 240000);
});

describe('0.39.1: one task at a time per workspace folder', () => {
  it('G5 two executors on one workspace folder are refused, naming both', async () => {
    const p = await project();
    const file = path.join(p.root, 'openspec/executors.yaml');
    const registry = parse(read(file));
    registry.executors.reckon2 = { ...registry.executors.reckon };
    write(file, stringify(registry));
    const r = p.cli(['task', 'executors', '--json']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('executors_invalid');
    expect(code(r)).toContain('reckon2');
    expect(code(r)).toMatch(/\breckon\b/);
  }, 240000);

  it('G6 a second send while the first waits for the agent is refused before it switches or sends', async () => {
    const p = await project();
    await p.agent.script({ states: ['WORKING'], delayMs: 6000 });
    const env = { ...process.env, ...humanEnv(tempDir('sdlc-a2a-home2-'), {}), CLAUDECODE: '1',
      RECKON_A2A_TOKEN: TOKEN };
    const first = spawn(process.execPath, [BIN, 'board', 'send', '--change', CHANGE, '--task', '1.1', '--executor',
      'reckon', '--json'], { cwd: p.root, env, stdio: 'ignore' });
    const done = new Promise<number | null>((resolve) => first.on('exit', resolve));
    const killer = setTimeout(() => first.kill(), 120000);
    for (let i = 0; i < 200 && (await p.sent()).length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await p.sent()).toHaveLength(1);
    const second = p.send('1.2');
    expect(second.code).not.toBe(0);
    expect(code(second)).toContain('a2a_workspace_busy');
    expect(await done).toBe(0);
    clearTimeout(killer);
    expect(await p.sent()).toHaveLength(1);
    expect(p.branch(p.ws)).toBe(`refs/heads/sdlc/${CHANGE}/1.1`);
    expect(p.task('1.2').status).toBe('open');
    expect(p.task('1.1').status).toBe('claimed');
  }, 240000);
});
