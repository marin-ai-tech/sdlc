import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect } from 'vitest';
import { parse, stringify } from 'yaml';
import { FILES } from '../farewell-fixture.js';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from '../helpers.js';
import { startAgentDouble, type AgentDouble } from './a2a-agent-double.js';

/**
 * E30 waves 2 and B360: a project with change add-farewell (risk medium) planned and approved, an a2a executor
 * `reckon` whose card a person accepted, and the executor's workspace as a detached worktree next to the project.
 */

export const TOKEN = 'rkc_dispatchtoken_0123456789abcdefghijklmno';
export const CHANGE = 'add-farewell';
export const AGENT = { CLAUDECODE: '1', RECKON_A2A_TOKEN: TOKEN };
const TASKS = ['# Tasks', '', '## 1. Farewell', '', '- [ ] 1.1 Add test/greet.test.js and verify it fails first',
  '- [ ] 1.2 Implement farewell and verify npm test passes', ''].join('\n');
export const SPEC = ['## ADDED Requirements', '', '### Requirement: Farewell', 'The app SHALL say goodbye.', '',
  '#### Scenario: Named farewell', '- **WHEN** Ada signs out', '- **THEN** the message is "Goodbye, Ada"', '',
  '#### Scenario: Anonymous farewell', '- **WHEN** a guest signs out', '- **THEN** the message is "Goodbye, guest"',
  ''].join('\n');
const PLAN = ['# Plan', '', '## Files that change', '- `src/greet.js` (modified)', '- `test/greet.test.js` (new)', '',
  '## Order of work', '1. Test. 2. Implement.', '', '## Proof', '- `npm test` passes with both farewell cases',
  '- `node -e "import(\'./src/greet.js\')"` loads without error', '', '## Rollback', 'Revert.', ''].join('\n');

export interface Entry { event: string; [key: string]: unknown }

function plannedRepo(root: string, person: (args: string[]) => ReturnType<typeof runCli>, cardUrl: string,
  ws: string, maxRisk: string): void {
  const config = path.join(root, 'openspec/sdlc.yaml');
  const settings = parse(read(config));
  settings.verify.commands = [{ name: 'unit', run: 'npm test', required: true }];
  write(config, stringify(settings));
  const change = (rel: string) => path.join(root, 'openspec/changes', CHANGE, rel);
  const approve = (gate: string) => expect(person(['approve', gate, '--change', CHANGE, '--json']).code).toBe(0);
  expect(person(['new', CHANGE, '--risk', 'medium', '--json']).code).toBe(0);
  write(change('intent.md'), FILES['intent.md']);
  approve('intent');
  write(change('proposal.md'), FILES['proposal.md']);
  write(change('specs/greeting/spec.md'), SPEC);
  write(change('design.md'), FILES['design.md']);
  approve('spec');
  write(change('plan.md'), PLAN);
  write(change('tasks.md'), TASKS);
  const registry = { executors: { reckon: { type: 'a2a', card: cardUrl, token_env: 'RECKON_A2A_TOKEN',
    workspace: `../${path.basename(ws)}`, max_risk: maxRisk, skill: 'rescue', review_skill: 'review',
    dialect: 'reckon', scratch: ['.reckon'] } } };
  write(path.join(root, 'openspec/executors.yaml'), stringify(registry));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'planning and executor registry']);
  approve('plan');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'plan approved']);
}

export async function a2aProject(doubles: AgentDouble[],
  opts: { maxRisk?: string; env?: NodeJS.ProcessEnv } = {}) {
  const agent = await startAgentDouble();
  doubles.push(agent);
  const root = tempDir('sdlc-a2a-project-');
  const ws = `${root}-ws`;
  initGitRepo(root);
  git(root, ['checkout', '-q', '-b', 'main']);
  const pkg = { name: 'demo', type: 'module', scripts: { test: 'node --test' } };
  write(path.join(root, 'package.json'), JSON.stringify(pkg));
  write(path.join(root, 'src/greet.js'), 'export function greet(name) {\n  return `Hello, ${name}`;\n}\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  // B361: `env` reaches every CLI run, e.g. the data file of the fake team registry.
  const env = humanEnv(tempDir('sdlc-a2a-home-'), opts.env ?? {});
  const person = (args: string[]) => runCli(args, root, env);
  const cli = (args: string[]) => runCli(args, root, { ...env, ...AGENT });
  // B359: a person who answers an agent's question holds the executor's token variable too.
  const personA2a = (args: string[]) => runCli(args, root, { ...env, RECKON_A2A_TOKEN: TOKEN });
  expect(person(['init', '--tools', 'claude', '--json']).code).toBe(0);
  plannedRepo(root, person, agent.cardUrl, ws, opts.maxRisk ?? 'medium');
  git(root, ['worktree', 'add', '-q', '--detach', ws, 'HEAD']);
  const digest = cli(['task', 'executors', 'check', 'reckon', '--json']).json().digest as string;
  expect(person(['task', 'executors', 'accept', 'reckon', '--expect-digest', digest]).code).toBe(0);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'card accepted']);
  const log = (): Entry[] => {
    const at = path.join(root, 'openspec/.sdlc/log.jsonl');
    return fs.existsSync(at) ? read(at).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : [];
  };
  const out = (args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const change = (rel: string) => path.join(root, 'openspec/changes', CHANGE, rel);
  return { agent, root, ws, cli, person, personA2a, log, out, change };
}
