import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { buildProgram } from '../src/cli/index.js';
import { capturePackage } from '../dist/plugins/package.js';
import { BIN, git, humanEnv, initGitRepo, read, REPO_ROOT, runCli, tempDir, write } from './helpers.js';
import { reckonLikeCard, startCardServer } from './fixtures/a2a-card-server.js';

/**
 * The demo: a small team builds a calculator with sdlc, using every command.
 * Each step is recorded (who, command, exit code, output excerpt, note) into a
 * transcript that the demo deck is generated from. Set SDLC_DEMO_TRANSCRIPT to
 * a path to keep it (e.g. docs/demo/calculator-transcript.json).
 *
 * People: Alice — product owner, release manager, maintainer; Bob — engineer and
 * tech lead (writes the code); Carol — engineer and code owner (reviews).
 */
type Actor = 'alice' | 'bob' | 'carol' | 'agent';
interface Step { id: string; section: string; actor: Actor; command: string; exit: number | null; output: string; note: string }

/** The team, named for the deck's language: SDLC_DEMO_PEOPLE=en (default) or xx. */
const SURNAMES = {
  en: { alice: 'Walker', bob: 'Turner', carol: 'Hughes' },
  xx: { alice: 'Ivanova', bob: 'Petrov', carol: 'Smirnova' },
};
const surnames = process.env.SDLC_DEMO_PEOPLE === 'xx' ? SURNAMES.xx : SURNAMES.en;
const PEOPLE: Record<Exclude<Actor, 'agent'>, { name: string; email: string }> = {
  alice: { name: `Alice ${surnames.alice}`, email: 'alice@calc.example' },
  bob: { name: `Bob ${surnames.bob}`, email: 'bob@calc.example' },
  carol: { name: `Carol ${surnames.carol}`, email: 'carol@calc.example' },
};

const INTENT = '# Intent: basic arithmetic\n\nAuthor: Alice (product). Status: draft. Source: backlog B1\n\n## Problem\nPeople need quick sums at the counter; today they use a phone.\n\n## Proposed outcome\nA calculator library with add, subtract, multiply and divide.\n\n## Affected users and systems\nCashiers; the till app.\n\n## Constraints\nPlain JavaScript, no dependencies.\n\n## Success measures\nAll four operations pass their scenarios.\n\n## Out of scope\nPercent and memory (later backlog items).\n\n## Open questions\n- Must the till show the operation on the receipt?\n';
const PROPOSAL = '# Proposal\n\n## Why\n\nCashiers need exact results for the four basic operations; the till app has no calculator module today.\n\n## What Changes\n\n- Add src/calc.js with add, sub, mul, div.\n\n## Capabilities\n\n### New Capabilities\n- `calculator`: basic arithmetic\n\n## Impact\n\nsrc/calc.js, test/calc.test.js\n';
const SPEC_WITHOUT_SCENARIO = '# Spec Delta\n\n## Purpose\n\nExact results for the four basic arithmetic operations.\n\n## ADDED Requirements\n\n### Requirement: Basic operations\nThe calculator SHALL add, subtract, multiply and divide two numbers.\n';
const SPEC = '# Spec Delta\n\n## Purpose\n\nExact results for the four basic arithmetic operations.\n\n## ADDED Requirements\n\n### Requirement: Basic operations\nThe calculator SHALL add, subtract, multiply and divide two numbers.\n\n#### Scenario: Add\n- **WHEN** the cashier adds 2 and 3\n- **THEN** the result is 5\n\n#### Scenario: Divide\n- **WHEN** the cashier divides 10 by 4\n- **THEN** the result is 2.5\n';
const DESIGN = '# Design\n\n## Context\nsrc/calc.js is new.\n\n## Decisions\nPure functions, one per operation.\n\n## Policy compliance\nNone apply.\n\n## Areas of concern\nDivision by zero (see review).\n';
const PLAN = '# Plan\n\n## Files that change\n- `src/calc.js` (new)\n- `test/calc.test.js` (new)\n\n## Order of work\n1. Tests. 2. Implementation.\n\n## Proof\n`npm test`\n\n## Rollback\nRevert the commit.\n';
const TASKS = '# Tasks\n\n## 1. Calculator\n\n- [ ] 1.1 Add test/calc.test.js and verify it fails first\n- [ ] 1.2 Implement add, sub, mul, div and verify npm test passes\n';
const CODE = 'export const add = (a, b) => a + b;\nexport const sub = (a, b) => a - b;\nexport const mul = (a, b) => a * b;\nexport const div = (a, b) => a / b;\n';
const TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add, div } from '../src/calc.js';\ntest('Add', () => assert.equal(add(2, 3), 5));\ntest('Divide', () => assert.equal(div(10, 4), 2.5));\n";
const COVERAGE = [
  '## Coverage',
  '- bugs: 1 finding',
  '- security: none found — checked: no input reaches a shell or a log',
  '- compliance: 1 finding',
  '- adversarial: none found — checked: huge numbers, NaN, strings',
  '- edge-cases: none found — checked: negative numbers, decimals',
  '- verification-gaps: none found — checked: each scenario has a test',
].join('\n');
const REVIEW = `# Review: basic-arithmetic\n\n## Findings\n\n### F1 [important][bugs] sub() argument order in the till adapter\n- **Where**: src/calc.js:2\n- **Status**: fixed (order documented and tested)\n\n### F2 [nit][compliance] Division by zero returns Infinity\n- **Where**: src/calc.js:4\n- **Status**: deferred (D1)\n\n${COVERAGE}\n`;
const TICKETS = '[[entry]]\nid = 1\ntype = "story"\ntitle = "Square root"\ndescription = "The cashier takes the square root of a number."\nverify = "sqrt(9) shows 3; sqrt(-1) shows an error."\nafter = []\nrisk = "low"\n\n[[entry]]\nid = 2\ntype = "story"\ntitle = "Power"\ndescription = "The cashier raises a number to a power."\nverify = "2 ^ 10 shows 1024."\nafter = [1]\nrisk = "low"\n';
const EPIC = '---\ntype: epic\ntitle: "Scientific mode"\n---\n\n# Scientific mode\n\n## Outcome\n\nEngineers can use the till calculator for quick technical sums.\n';

/** An MCP client's first messages: initialize, then list the tools; the server answers and ends with stdin. */
const MCP_LIST = [
  { jsonrpc: '2.0', id: 0, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo', version: '0' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 1, method: 'tools/list' },
].map((message) => JSON.stringify(message)).join('\n');

/** Every leaf command of the CLI, e.g. `backlog add`, `approvals verify`. */
function cliCommands(): string[] {
  const leaves = (c: ReturnType<typeof buildProgram>, prefix: string): string[] =>
    c.commands.flatMap((s) => {
      const name = prefix ? `${prefix} ${s.name()}` : s.name();
      return s.commands.length ? leaves(s, name) : [name];
    });
  return leaves(buildProgram(), '');
}

/** The CLI command a step ran: the longest leaf its command line starts with. */
function commandName(command: string, commands: string[]): string {
  const matches = commands.filter((name) => command === `sdlc ${name}` || command.startsWith(`sdlc ${name} `));
  return matches.sort((a, b) => b.length - a.length)[0] ?? command.split(' ')[1];
}

function keypair(dir: string, name: string, email: string): { pubPath: string; pub: string } {
  const priv = path.join(dir, name);
  const r = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', email, '-f', priv], { encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`ssh-keygen: ${r.stderr}`);
  return { pubPath: `${priv}.pub`, pub: fs.readFileSync(`${priv}.pub`, 'utf-8').trim() };
}

// Each step is a run of sequential CLI calls (step 6 takes ~22 s alone); under a loaded machine the default 60 s
// limit was hit (bridge gate, 2026-10-06), so the demo gets three times the margin.
describe('demo: a team builds a calculator with sdlc (every command)', { timeout: 180000 }, () => {
  let root: string;
  let env: NodeJS.ProcessEnv;
  let keys: Record<'alice' | 'carol', { pubPath: string; pub: string }>;
  const steps: Step[] = [];
  const change = (id: string) => path.join(root, 'openspec/changes', id);

  const as = (actor: Actor) => {
    if (actor === 'agent') return;
    git(root, ['config', 'user.name', PEOPLE[actor].name]);
    git(root, ['config', 'user.email', PEOPLE[actor].email]);
  };
  /** Runs one command as an actor and records it. `expect` = expected exit code (default 0). */
  const step = (id: string, section: string, actor: Actor, args: string[], note: string,
    opts: { expect?: number; input?: string; env?: NodeJS.ProcessEnv } = {}) => {
    as(actor);
    const actorEnv = actor === 'agent' ? { CLAUDECODE: '1' } : {};
    const r = runCli(args, root, { ...env, ...actorEnv, ...opts.env }, opts.input);
    const output = `${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`.trim().split('\n').slice(0, 40).join('\n');
    steps.push({ id, section, actor, command: `sdlc ${args.join(' ')}`, exit: r.code, output, note });
    expect(r.code, `${id}: ${output}`).toBe(opts.expect ?? 0);
    return r;
  };
  const commit = (actor: Exclude<Actor, 'agent'>, message: string) => {
    as(actor);
    const key = actor === 'alice' || actor === 'carol' ? keys[actor] : undefined;
    git(root, ['add', '-A']);
    git(root, [...(key ? ['-c', 'gpg.format=ssh', '-c', `user.signingkey=${key.pubPath}`] : []), 'commit', '-q', ...(key ? ['-S'] : []), '-m', message]);
  };

  beforeAll(() => {
    root = tempDir('sdlc-demo-calculator-');
    // The CLI speaks the deck's language (SDLC_DEMO_LOCALE); the default run, the acceptance test, is English.
    env = humanEnv(tempDir('sdlc-home-'), { SDLC_LOCALE: process.env.SDLC_DEMO_LOCALE ?? 'en' });
    const k = tempDir('sdlc-demo-keys-');
    keys = { alice: keypair(k, 'alice', PEOPLE.alice.email), carol: keypair(k, 'carol', PEOPLE.carol.email) };
    initGitRepo(root);
    git(root, ['checkout', '-q', '-b', 'main']);
    write(path.join(root, 'package.json'), JSON.stringify({ name: 'till-calculator', type: 'module', scripts: { test: 'node --test' } }, null, 2));
    write(path.join(root, 'README.md'), '# Till calculator\n\nThe calculator used by the till app.\n');
    commit('alice', 'Start the calculator project');
  });

  afterAll(() => {
    const target = process.env.SDLC_DEMO_TRANSCRIPT ?? path.join(tempDir('sdlc-demo-out-'), 'calculator-transcript.json');
    // The deck shows the project as `till-calculator` and never this machine's paths,
    // also where an output is JSON with escaped backslashes.
    const variants = (p: string) => [p, p.replace(/\\/g, '\\\\')].map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = (paths: string[], tail = '') => new RegExp(paths.flatMap(variants).map((p) => `${p}${tail}`).join('|'), 'gi');
    const tmp = fs.realpathSync(path.dirname(root));
    const clean = (s: string) => s
      .replace(pattern([root, fs.realpathSync(root)]), 'till-calculator')
      .replace(pattern([REPO_ROOT]), '<sdlc>')
      .replace(pattern([tmp], '(?:\\\\{1,2}|/)[\\w.-]+'), '<tmp>')
      .replace(pattern([os.tmpdir()]), '<tmp>');
    const commands = cliCommands();
    const cleaned = steps.map((s) => ({ ...s, name: commandName(s.command, commands), command: clean(s.command), output: clean(s.output) }));
    const transcript = { version: 1, generatedAt: new Date().toISOString(), people: PEOPLE, commands, steps: cleaned };
    write(target, `${JSON.stringify(transcript, null, 2)}\n`);
  });

  it('1. setup: install for both tools, check health, get help, make the project AI-ready', () => {
    step('init', 'setup', 'alice', ['init', '--tools', 'claude,opencode', '--statusline'], 'Alice installs sdlc for Claude Code and OpenCode, with the status line.');
    step('doctor', 'setup', 'alice', ['doctor'], 'Installation health.');
    step('health', 'setup', 'alice', ['health'], 'Process health: findings with facts and a recommendation, no score.');
    step('license', 'setup', 'alice', ['license'], 'Which license the project uses sdlc under.');
    step('help', 'setup', 'bob', ['help'], 'The catalog: workflows, commands, and the decisions only people take.');
    step('guide', 'setup', 'bob', ['guide', 'gates'], 'How sdlc works, from the guide the agent answers from.');
    step('layout-check', 'setup', 'agent', ['layout', 'check'], 'Is the project AI-ready? Not yet.');
    step('layout-scaffold', 'setup', 'agent', ['layout', 'scaffold'], 'The agent creates AGENTS.md, CLAUDE.md and the docs skeleton.');
    step('layout-adapt', 'setup', 'agent', ['layout', 'adapt', '--dry-run'], 'Nothing to adapt: everything is at its canonical place.');
    step('layout-convert', 'setup', 'agent', ['layout', 'convert'], 'Nothing to convert (dry run).');
    step('adopt', 'setup', 'agent', ['adopt'], 'The agent drafts settings and roles from the repository: stack, CI, CODEOWNERS, git authors.');
    step('adopt-apply-agent', 'setup', 'agent', ['adopt', '--apply'], 'Applying the draft is a person\'s decision: refused for the agent.', { expect: 1 });
    // Configuration proposals (0.23.0): the agent prepares and shows a precise change; Alice decides.
    step('config-propose', 'setup', 'agent', ['config', 'propose', '--set', 'verify.output_lines=41',
      '--reason', 'Keep one more output line'], 'The agent proposes a validated settings change.');
    step('config-show', 'setup', 'agent', ['config', 'show', 'C1'], 'The agent shows the diff and warnings.');
    step('config-apply', 'setup', 'alice', ['config', 'apply', 'C1'], 'Alice applies the reviewed proposal.');
    step('config-propose-dismiss', 'setup', 'agent', ['config', 'propose', '--set', 'verify.output_lines=42',
      '--reason', 'Consider more output'], 'The agent proposes a second change.');
    step('config-dismiss', 'setup', 'alice', ['config', 'dismiss', 'C2', '--note', 'Not needed'],
      'Alice dismisses the second proposal.');
    step('update', 'setup', 'alice', ['update', '--dry-run'], 'Generated files are up to date.');
    commit('alice', 'Install sdlc and the AI-ready layout');
  });

  it('1b. Alice recovers only the inspected stopped board writer', () => {
    const lock = path.join(root, 'openspec/.sdlc/board.lock');
    const module = new URL('../dist/core/writer-lock.js', import.meta.url).href;
    const stopped = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { acquireWriterLock } from ${JSON.stringify(module)};
       acquireWriterLock(${JSON.stringify(lock)}, 1000); process.exit(0);`],
    { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
    expect(stopped.status, stopped.stdout + stopped.stderr).toBe(0);
    const ownerBytes = fs.readFileSync(lock);
    const owner = `sha256:${createHash('sha256').update(ownerBytes).digest('hex')}`;
    const diagnostic = step('board-writer-doctor', 'board recovery', 'alice', ['doctor', '--json'],
      'The test harness stops a real writer without releasing its lock; Alice inspects the recoverable owner.').json();
    expect(JSON.stringify(diagnostic)).toContain(owner);
    const denied = step('board-recover-agent-denied', 'board recovery', 'agent',
      ['board', 'recover', '--expect-owner', owner, '--json'],
      'An agent cannot perform operator recovery, even with the exact inspected digest.', { expect: 1 }).json();
    expect(denied.status[0].code).toBe('agent_cannot_recover_board');
    expect(fs.readFileSync(lock)).toEqual(ownerBytes);
    const recovered = step('board-recover', 'board recovery', 'alice',
      ['board', 'recover', '--expect-owner', owner, '--json'],
      'Alice recovers that stopped owner; a live or changed owner would remain protected.').json();
    expect(recovered).toEqual({ recovered: true, owner });
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('2. roles: who may approve what, in a file versioned in git', () => {
    write(path.join(root, 'openspec/roles.yaml'), [
      'version: 1', 'signing: warn', 'people:',
      `  alice: { name: ${PEOPLE.alice.name}, emails: [${PEOPLE.alice.email}], signing_key: "${keys.alice.pub}" }`,
      `  bob: { name: ${PEOPLE.bob.name}, emails: [${PEOPLE.bob.email}] }`,
      `  carol: { name: ${PEOPLE.carol.name}, emails: [${PEOPLE.carol.email}], signing_key: "${keys.carol.pub}" }`,
      'roles:', '  product-owner: [alice]', '  release-manager: [alice]', '  maintainer: [alice]',
      '  engineer: [bob, carol]', '  tech-lead: [bob]', '  code-owner: [bob, carol]',
      'separation:', '  author_cannot_approve: [review, release]', '  distinct_approvers: [[spec, review], [plan, review]]', '  max_gates_per_person: 3', '',
    ].join('\n'));
    commit('alice', 'Roles for the calculator team');
    step('roles-check', 'roles', 'bob', ['roles', 'check'], 'Who holds which role.');
    step('roles-migrate', 'roles', 'agent', ['roles', 'migrate'], 'An agent cannot write the roles file.', { expect: 1 });
  });

  it('3. explore the idea before committing to it', () => {
    step('explore', 'explore', 'agent', ['explore', 'calculator'], 'The agent opens an exploration: does the till need its own calculator?');
    fs.appendFileSync(path.join(root, 'openspec/explorations/calculator.md'), '\nRecommendation: proceed with basic operations; percent and memory next.\n');
    step('explore-list', 'explore', 'bob', ['explore', 'list'], 'Explorations in the project.');
  });

  it('4. backlog: an epic, items with acceptance criteria and dependencies; people own the priority', () => {
    step('epic-add', 'backlog', 'agent', ['backlog', 'epic', 'add', 'Calculator MVP', '--goal', 'Cashiers stop using their phones for sums'], 'The epic.');
    step('epic-edit', 'backlog', 'agent', ['backlog', 'epic', 'edit', 'E1', '--goal', 'Cashiers stop using their phones for sums at the till'], 'The agent sharpens the epic goal; titles and goals change, the order does not.');
    step('add-b1', 'backlog', 'agent', ['backlog', 'add', 'Basic arithmetic', '--epic', 'E1', '--kind', 'feature', '--risk', 'low', '--outcome', 'add, subtract, multiply and divide', '--accept', '2 + 3 = 5', '--accept', '10 / 4 = 2.5', '--source-type', 'exploration', '--source-ref', 'openspec/explorations/calculator.md'], 'First item, from the exploration.');
    step('add-b2', 'backlog', 'agent', ['backlog', 'add', 'Percent', '--epic', 'E1', '--outcome', '15% of 200', '--accept', '15% of 200 = 30', '--depends', 'B1'], 'Depends on B1.');
    step('add-b3', 'backlog', 'agent', ['backlog', 'add', 'Memory M+ / MR', '--epic', 'E1', '--outcome', 'keep a running total', '--accept', 'M+ 5, M+ 3, MR = 8', '--depends', 'B1'], 'Depends on B1.');
    step('move-agent', 'backlog', 'agent', ['backlog', 'move', 'B3', '--before', 'B2'], 'Priority is a person\'s decision: refused for the agent.', { expect: 1 });
    step('move', 'backlog', 'alice', ['backlog', 'move', 'B3', '--before', 'B2'], 'Alice puts memory before percent.');
    step('add-b4', 'backlog', 'agent', ['backlog', 'add', 'Scientific notation'], 'An unrefined idea: no outcome yet.');
    step('edit-b4', 'backlog', 'agent', ['backlog', 'edit', 'B4', '--outcome', 'large results in scientific notation', '--accept', '120000 * 1000 shows 1.2e+8'], 'The agent refines the idea; an edit never changes its place.');
    step('drop', 'backlog', 'alice', ['backlog', 'drop', 'B4', '--note', 'Not for the till'], 'Alice drops it.');
    // B382: Alice lets a named agent tidy E1 within bounds; the token goes to that agent alone.
    step('add-b5', 'backlog', 'agent', ['backlog', 'add', 'Roman numerals', '--epic', 'E1'], 'Another raw idea.');
    const granted = step('mandate-grant', 'backlog', 'alice', ['mandate', 'grant', '--agent', 'till-coordinator',
      '--decision', 'move', '--decision', 'drop', '--decision', 'epic-status', '--epic', 'E1', '--count', '3',
      '--expires', '7d', '--json'],
    'Alice grants the coordinator agent three moves, drops or epic statuses in E1 for a week; the token is shown once.');
    const coordinator = { SDLC_AGENT: 'till-coordinator', SDLC_MANDATE_TOKEN: granted.json().token as string };
    step('mandate-move', 'backlog', 'agent', ['mandate', 'move', 'B2', '--after', 'B3'],
      'The coordinator keeps percent after memory, under its mandate.', { env: coordinator });
    step('mandate-drop', 'backlog', 'agent', ['mandate', 'drop', 'B5', '--note', 'Not for the till either'],
      'The coordinator drops the raw idea; the log names the agent and the mandate.', { env: coordinator });
    // B383: how the epic is going, from the coordinator under its mandate and from Alice herself.
    step('mandate-epic-status', 'backlog', 'agent', ['mandate', 'epic-status', 'E1', '--state', 'on-track',
      '--note', 'Three items open, none blocked'], 'The coordinator records how E1 is going, with the counts.',
    { env: coordinator });
    step('epic-status', 'backlog', 'alice', ['backlog', 'epic', 'status', 'E1', '--state', 'at-risk', '--note',
      'Percent waits on rounding rules'], 'Alice sees a risk the counts do not show; both stay in the history.');
    step('mandate-list', 'backlog', 'bob', ['mandate', 'list'], 'The mandate is spent: no uses left.');
    step('mandate-revoke', 'backlog', 'alice', ['mandate', 'revoke', 'M1', '--note', 'Backlog tidy done'],
      'Alice ends the mandate.');
    step('list', 'backlog', 'bob', ['backlog', 'list'], 'The backlog with readiness and the epic bar.');
    step('backlog-next', 'backlog', 'bob', ['backlog', 'next'], 'The first ready item.');
    step('next-empty', 'backlog', 'agent', ['next'], 'No active change: next proposes the backlog item.');
    // B93: work requests arrive as GitHub issues; the team's GitHub server (the test fixture) hands them over.
    const gh = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-github.mjs').replace(/\\/g, '/');
    const sdlcYaml = parseDocument(read(path.join(root, 'openspec/sdlc.yaml')));
    sdlcYaml.setIn(['mcp', 'servers', 'github'], { type: 'stdio', command: ['node', gh], stages: [] });
    sdlcYaml.setIn(['issues'], { server: 'github', repo: 'till/calculator' });
    write(path.join(root, 'openspec/sdlc.yaml'), sdlcYaml.toString());
    env.FAKE_ISSUES = JSON.stringify([
      { number: 7, title: 'Export sums to the till log', state: 'open' },
      { number: 9, title: 'Keyboard shortcut for percent', state: 'open', pull_request: { url: 'https://calc.example/pull/9' } },
    ]);
    step('import-issues', 'backlog', 'agent', ['backlog', 'import', '--issues'],
      'Open GitHub issues become backlog items; pull requests are skipped.');
    step('import-issues-again', 'backlog', 'agent', ['backlog', 'import', '--issues'],
      'The same issues are linked already: a second import adds nothing.');
  });

  it('5. the item becomes a change; the track is suggested, never self-chosen', () => {
    step('start', 'change', 'agent', ['backlog', 'start', 'B1', '--change', 'basic-arithmetic'], 'A change with a draft intent from the item.');
    step('track-agent', 'change', 'agent', ['track', 'set', 'lite', '--change', 'basic-arithmetic'], 'An agent cannot pick the lite track.', { expect: 1 });
    step('status', 'change', 'bob', ['status', '--change', 'basic-arithmetic'], 'The stepper: intent is current.');
    step('instructions', 'change', 'agent', ['instructions', 'intent', '--change', 'basic-arithmetic', '--json'], 'What the intent must contain.');
    step('takeover', 'change', 'alice', ['takeover', '--change', 'basic-arithmetic', '--note', 'I will word the intent with the cashiers myself'], 'Alice takes the change over: the agent may not edit it until she hands it back.');
    step('release-control', 'change', 'alice', ['release-control', '--change', 'basic-arithmetic', '--note', 'Cashiers agreed on the four operations; carry on'], 'Alice hands it back with a note the agent sees.');
  });

  it('6.1 intent, approved by the product owner', () => {
    write(path.join(change('basic-arithmetic'), 'intent.md'), INTENT);
    const snapshot = step('gate-read', 'gates', 'agent',
      ['gate', 'read', 'intent', '--change', 'basic-arithmetic', '--json'],
      'The agent reads the exact normalized intent and its digest without recording a decision.');
    expect(snapshot.json().snapshot.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(snapshot.json().snapshot.files[0].text).toContain('People need quick sums at the counter');
    step('approve-intent-agent', 'gates', 'agent', ['approve', 'intent', '--change', 'basic-arithmetic'], 'The agent cannot approve.', { expect: 1 });
    step('approve-intent-bob', 'gates', 'bob', ['approve', 'intent', '--change', 'basic-arithmetic'], 'Bob is not the product owner.', { expect: 1 });
    // 0.11.4 (B62): the intent has an open question; Alice answers it herself before she approves.
    step('answer', 'gates', 'alice', ['answer', '1', '--change', 'basic-arithmetic', '--text', 'No: the receipt shows the total only'], 'Alice answers the open question of the intent herself: the agent cannot.');
    step('approve-intent', 'gates', 'alice', ['approve', 'intent', '--change', 'basic-arithmetic'], 'Alice approves the intent.');
  });

  it('6.2 spec, validated and approved by the product owner', () => {
    for (const [f, text] of [['proposal.md', PROPOSAL], ['specs/calculator/spec.md', SPEC_WITHOUT_SCENARIO], ['design.md', DESIGN]]) write(path.join(change('basic-arithmetic'), f), text);
    const bad = step('validate-bad', 'openspec', 'agent', ['validate', '--change', 'basic-arithmetic'], 'The first draft has a requirement without a scenario: strict validation refuses it.', { expect: 1 });
    expect(bad.stdout + bad.stderr).toMatch(/scenario/i);
    write(path.join(change('basic-arithmetic'), 'specs/calculator/spec.md'), SPEC);
    step('validate', 'openspec', 'agent', ['validate', '--change', 'basic-arithmetic'], 'With the scenarios added, OpenSpec strict validation and the delta target checks pass.');
    step('os-schema', 'openspec', 'bob', ['openspec', 'schema', 'validate', 'sdlc'], 'The sdlc schema is a standard OpenSpec schema.');
    step('approve-spec', 'gates', 'alice', ['approve', 'spec', '--change', 'basic-arithmetic'], 'Alice approves the spec.');
    commit('alice', 'Intent and spec for basic arithmetic');
  });

  it('6.3 plan, approved by the engineer', () => {
    write(path.join(change('basic-arithmetic'), 'plan.md'), PLAN);
    write(path.join(change('basic-arithmetic'), 'tasks.md'), TASKS);
    step('approve-plan', 'gates', 'bob', ['approve', 'plan', '--change', 'basic-arithmetic'], 'Bob, the engineer, approves the plan.');
    commit('bob', 'Plan for basic arithmetic'); // each approver commits their own approval
  });

  it('6.4 rework, judged spec and renewed plan approvals', () => {
    step('rework', 'gates', 'alice', ['rework', 'spec', '--change', 'basic-arithmetic', '--reason', 'missing-requirement', '--note', 'Say what 10 / 0 shows on the till'], 'Alice sends the change back to the spec with a reason; the plan approval stops counting.');
    // 0.11.2 (B56): the rework is answered by a change; re-approving the same spec would need a note.
    const division = '\n## Division by zero\n\nThe till shows "Error" for 10 / 0.\n';
    write(path.join(change('basic-arithmetic'), 'design.md'), `${DESIGN}${division}`);
    step('explain', 'gates', 'bob', ['explain', '--change', 'basic-arithmetic'], 'Bob asks why the change is back at the spec: the rework, its note and what unblocks it.');
    // 0.20.0 (B19): after the rework the team turns on a judge for the spec; the agent runs it before Alice decides.
    const judge = path.join(tempDir('sdlc-demo-judge-'), 'judge.mjs');
    write(judge, [
      'let text = "";',
      'process.stdin.on("data", (chunk) => { text += chunk; });',
      'process.stdin.on("end", () => {',
      '  const ok = JSON.parse(text).artifacts.some((a) => a.content.includes("Division by zero"));',
      '  process.stdout.write(JSON.stringify({ pass: ok, route: ok ? "human" : "author", rework: ok ? "" : "Cover 10 / 0." }));',
      '});', '',
    ].join('\n'));
    write(path.join(root, 'docs/rubrics/spec.md'), '# Spec rubric\n\n- Every edge case of the till has an answer.\n');
    const judged = parseDocument(read(path.join(root, 'openspec/sdlc.yaml')));
    judged.setIn(['gates', 'spec', 'judge'], {
      run: `node "${judge.replace(/\\/g, '/')}"`, rubric: 'docs/rubrics/spec.md',
    });
    write(path.join(root, 'openspec/sdlc.yaml'), judged.toString());
    step('judge', 'gates', 'agent', ['judge', '--gate', 'spec', '--change', 'basic-arithmetic'],
      'An independent judge checks the reworked spec by the team rubric; it passes, and only a person can approve.');
    step('approve-spec-again', 'gates', 'alice', ['approve', 'spec', '--change', 'basic-arithmetic'], 'The design now says what 10 / 0 shows; the spec is approved again.');
    step('approve-plan-again', 'gates', 'bob', ['approve', 'plan', '--change', 'basic-arithmetic'], 'The plan needs its own new approval.');
    commit('alice', 'Rework of the spec, approvals renewed');
  });

  it('6b. OpenSpec underneath: the sdlc change is a plain OpenSpec change', () => {
    const list = step('os-list', 'openspec', 'bob', ['openspec', 'list'], 'OpenSpec lists the change like any of its own.');
    expect(list.stdout).toContain('basic-arithmetic');
    step('os-status', 'openspec', 'agent', ['openspec', 'status', '--change', 'basic-arithmetic'], 'Artifact completion by the sdlc schema, computed by OpenSpec.');
    const show = step('os-show', 'openspec', 'bob', ['openspec', 'show', 'basic-arithmetic', '--json', '--deltas-only'], 'The change as OpenSpec sees it: the ADDED requirement and its scenarios.');
    expect(show.stdout).toMatch(/"operation": "ADDED"/);
    expect(show.stdout).toMatch(/SHALL add, subtract, multiply and divide/);
  });

  it('7. build and verify with evidence (Bob writes the code on a branch)', () => {
    git(root, ['checkout', '-q', '-b', 'basic-arithmetic']);
    // 0.20.x (B116): Alice lists the executors work may go to; the registry is a state file only a person edits.
    write(path.join(root, 'openspec/executors.yaml'), 'executors:\n  calc-swarm:\n    type: board\n    max_risk: high\n');
    commit('alice', 'Executor registry for the calculator');
    step('task-executors', 'build', 'agent', ['task', 'executors', '--json'],
      'The executors work may go to: id, type, max risk and kinds.');
    // 0.20.x (B118): Alice, a person, issues the executor its token for `sdlc mcp serve --http`; only its SHA-256
    // is kept in the registry. The token is shown once and is masked in the transcript.
    const issued = step('executor-token', 'build', 'alice', ['task', 'executors', 'token', 'calc-swarm', '--json'],
      'Alice issues the executor its token for the HTTP server: shown once, only its SHA-256 is kept.');
    const secret = issued.json<{ token: string }>().token;
    steps[steps.length - 1].output = steps[steps.length - 1].output.replace(secret, '<token>');
    // 0.19.0 (B115): the plan is approved, so the open tasks go to an executor as sdlc.task/1 work items.
    step('task-export', 'build', 'agent', ['task', 'export', '--change', 'basic-arithmetic', '--executor', 'calc-swarm', '--json'],
      'The open tasks as work items for the executor calc-swarm: checks, forbidden paths, the result branch and trailers.');
    // 0.21.0 (B118a): the board hands the open tasks to the swarm's agents, each under a lease.
    step('board-list', 'build', 'agent', ['board', 'list', '--json'],
      'The board: the open tasks of every change whose plan is approved.');
    step('board-dispatch', 'build', 'alice',
      ['board', 'dispatch', '--change', 'basic-arithmetic', '--task', '1.1', '--executor', 'calc-swarm', '--json'],
      'Alice reserves task 1.1 for the swarm representative under a lease.');
    const claimed = step('board-claim', 'build', 'agent',
      ['board', 'claim', '--change', 'basic-arithmetic', '--task', '1.1', '--executor', 'calc-swarm', '--agent', 'coder-1', '--json'],
      'The agent claims task 1.1 for the executor calc-swarm: a lease and the work item.');
    const claimId = JSON.parse(claimed.stdout).claim.id as string;
    step('board-heartbeat', 'build', 'agent', ['board', 'heartbeat', '--claim', claimId, '--json'],
      'A heartbeat pushes the lease end out; it writes no log entry.');
    const second = step('board-claim-2', 'build', 'agent',
      ['board', 'claim', '--change', 'basic-arithmetic', '--task', '1.2', '--executor', 'calc-swarm', '--agent', 'coder-2', '--json'],
      'A second agent of the swarm claims task 1.2.');
    step('board-release', 'build', 'agent',
      ['board', 'release', '--claim', JSON.parse(second.stdout).claim.id, '--note', 'coder-2 took a different task', '--json'],
      'The claim is released with a note for the log: task 1.2 is open again.');
    step('board-auction', 'build', 'alice',
      ['board', 'auction', '--change', 'basic-arithmetic', '--task', '1.2', '--json'],
      'Alice opens a timed auction for task 1.2.');
    step('board-bid', 'build', 'agent',
      ['board', 'bid', '--change', 'basic-arithmetic', '--task', '1.2', '--executor', 'calc-swarm',
        '--agent', 'coder-2', '--minutes', '30', '--json'],
      'The swarm bids with an estimated completion time.');
    step('board-award', 'build', 'alice',
      ['board', 'award', '--change', 'basic-arithmetic', '--task', '1.2', '--executor', 'calc-swarm', '--json'],
      'Alice awards the auction to calc-swarm before the window closes.');
    write(path.join(root, 'test/calc.test.js'), TEST);
    write(path.join(root, 'src/calc.js'), CODE);
    write(path.join(change('basic-arithmetic'), 'tasks.md'), TASKS.replace(/- \[ \]/g, '- [x]'));
    step('verify', 'build', 'agent', ['verify', '--change', 'basic-arithmetic'], 'Real checks, recorded evidence.');
    const evidence = read(path.join(change('basic-arithmetic'), 'verification.md'));
    fs.writeFileSync(path.join(change('basic-arithmetic'), 'verification.md'), evidence.replace(/(## Behavioral verification[\s\S]*?\|---\|---\|---\|---\|\n)/, '$1| Add | node --test | 5 | PASS |\n| Divide | node --test | 2.5 | PASS |\n'));
    step('verify-check', 'build', 'agent', ['verify', '--check', '--change', 'basic-arithmetic'], 'Every scenario has evidence.');
    commit('bob', 'Basic arithmetic');
    // The executor returns a branch for task 1.1; the trailers say which work item the commit is.
    git(root, ['checkout', '-q', '-b', 'sdlc/basic-arithmetic/1.1']);
    write(path.join(root, 'src/calc.js'), `${CODE}export const pow = (a, b) => a ** b;\n`);
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'Add pow\n\nSDLC-Change: basic-arithmetic\nSDLC-Task: 1.1\nSDLC-Agent: calc-swarm/coder-1']);
    git(root, ['checkout', '-q', 'basic-arithmetic']);
    step('task-check-result', 'build', 'agent',
      ['task', 'check-result', '--change', 'basic-arithmetic', '--branch', 'sdlc/basic-arithmetic/1.1', '--json'],
      'The returned branch checked: the commit trailers carry the change and the task, no forbidden path touched.');
    step('board-submit', 'build', 'agent',
      ['board', 'submit', '--claim', claimId, '--branch', 'sdlc/basic-arithmetic/1.1', '--json'],
      'The agent returns the branch its claim named: the result check passes and the claim is submitted.');
    step('board-reopen', 'build', 'alice',
      ['board', 'reopen', '--change', 'basic-arithmetic', '--task', '1.1', '--reason',
        'The returned result does not cover the empty-input case.', '--json'],
      'Alice rejects the submitted result with a reason; its claim is reopened without changing the task checkbox.');
  });

  it('7b. an A2A agent is registered and a person accepts its card by digest', async () => {
    // 0.39.0 (E30 wave 1, B355): an agent reached over A2A is an executor of type a2a. Anyone may check its card;
    // only a person accepts the digest it serves. The entry is removed again so later steps keep the board registry.
    const agent = await startCardServer(reckonLikeCard());
    try {
      const file = path.join(root, 'openspec/executors.yaml');
      const before = read(file);
      const entry = ['  calc-a2a:', '    type: a2a', `    card: ${agent.cardUrl}`, '    token_env: CALC_A2A_TOKEN',
        '    workspace: ../calc-a2a', '    max_risk: medium', ''].join('\n');
      write(file, `${before}${entry}`);
      commit('alice', 'An A2A agent in the executor registry');
      const checked = step('executor-check', 'build', 'agent', ['task', 'executors', 'check', 'calc-a2a', '--json'],
        'The agent card as served: version, skills and the digest of its exact bytes; not accepted yet.');
      const digest = checked.json<{ digest: string }>().digest;
      step('executor-accept', 'build', 'alice',
        ['task', 'executors', 'accept', 'calc-a2a', '--expect-digest', digest, '--json'],
        'Alice accepts the card digest she saw; a changed card waits for a person again.');
      // 0.39.0 (E30 wave 2, B357): sending needs the token in the sender's own environment; without it nothing is
      // claimed or sent. Sync follows the A2A tasks bound to claims; here there are none.
      step('board-send', 'build', 'agent',
        ['board', 'send', '--change', 'basic-arithmetic', '--task', '1.2', '--executor', 'calc-a2a', '--json'],
        'No CALC_A2A_TOKEN in this shell: refused before any claim, nothing sent.', { expect: 1 });
      step('board-sync', 'build', 'agent', ['board', 'sync', '--json'],
        'Sync asks every claim bound to an A2A task for its state; no claim is bound yet.');
      // 0.39.0 (E30 B359): an agent's question waits in the inbox for a person, who answers it on the same task.
      step('task-answer', 'build', 'alice',
        ['task', 'answer', '--change', 'basic-arithmetic', '--task', '1.2', '--text', 'round half up', '--json'],
        'Only a person answers an A2A question; no claim waits for one here, so nothing is sent.', { expect: 1 });
      write(file, before);
      commit('alice', 'The A2A agent leaves the demo registry');
    } finally {
      await agent.stop();
    }
  });

  it('8. review with lenses; a finding is deferred; the author cannot approve his own review', () => {
    step('review-context', 'review', 'agent', ['review', 'context', '--change', 'basic-arithmetic'], 'Passes, lenses and plan drift.');
    step('defer', 'review', 'agent', ['defer', 'add', 'Division by zero shows an error', '--why', 'Till app handles it for now', '--change', 'basic-arithmetic', '--finding', 'F2', '--revisit', 'before the kiosk release'], 'The deferred finding goes to the registry.');
    write(path.join(change('basic-arithmetic'), 'review.md'), REVIEW);
    step('review-check', 'review', 'agent', ['review', 'check', '--change', 'basic-arithmetic'], 'Coverage of every pass and lens, deferred link valid.');
    step('defer-list', 'review', 'bob', ['defer', 'list'], 'The registry.');
    commit('carol', 'Review of basic arithmetic');
    step('roles-who', 'review', 'bob', ['roles', 'who', 'review', '--change', 'basic-arithmetic', '--base', 'main'], 'Who may approve the review: not Bob, he wrote the code.');
    step('approve-review-bob', 'review', 'bob', ['approve', 'review', '--change', 'basic-arithmetic'], 'Bob is the author: refused.', { expect: 1 });
    step('approve-review', 'review', 'carol', ['approve', 'review', '--change', 'basic-arithmetic'], 'Carol approves the review.');
    commit('carol', 'Approve the review of basic arithmetic');
  });

  it('9. release, signatures, archive; the backlog moves on', () => {
    // 0.12.0 (B22): the changelog of the release comes from the change's delta specs.
    step('changelog', 'release', 'agent', ['changelog', '--change', 'basic-arithmetic'], 'The agent puts the changelog from the delta specs into release.md.');
    step('release-check', 'release', 'bob', ['release', 'check', '--change', 'basic-arithmetic'], 'Before Alice decides, Bob runs the release checks; none are configured here.');
    step('approve-release', 'release', 'alice', ['approve', 'release', '--change', 'basic-arithmetic'], 'Alice authorizes the release.');
    commit('alice', 'Release approvals for basic arithmetic');
    step('approvals-verify', 'release', 'bob', ['approvals', 'verify'], "Signed approvals check (warn mode): Alice and Carol sign; Bob's plan approval is unsigned, reported but not blocking.");
    step('archive', 'release', 'alice', ['archive', 'basic-arithmetic', '--yes'], 'The delta merges into the living spec; B1 closes.');
    step('trace', 'release', 'bob', ['trace', 'basic-arithmetic'], 'From intent to evidence: requirements, scenarios, tasks, commits, findings, and the gaps.');
    step('timeline', 'release', 'bob', ['timeline', 'basic-arithmetic'], 'The same change over time: stages, waits for people, verify runs and review rounds.');
    commit('alice', 'Archive basic arithmetic');
    git(root, ['checkout', '-q', 'main']);
    git(root, ['merge', '-q', '--no-ff', '--no-edit', 'basic-arithmetic']);
    step('openspec', 'openspec', 'bob', ['openspec', 'list', '--specs'], 'The calculator capability is now a living spec.');
    const spec = step('os-spec-show', 'openspec', 'bob', ['openspec', 'show', 'calculator', '--type', 'spec'], 'The living spec holds the requirement the change added.');
    expect(spec.stdout).toMatch(/Basic operations/);
    step('list-after', 'release', 'bob', ['backlog', 'list'], 'B3 and B2 are ready now.');
  });

  it('10. the safety nets: bug-fix protocol, reject, waive', () => {
    step('new-fix', 'safety', 'agent', ['new', 'fix-rounding', '--kind', 'bugfix', '--risk', 'low'], 'A bug fix: the CLI suggests lite; a person decides.');
    step('track', 'safety', 'bob', ['track', 'set', 'lite', '--change', 'fix-rounding', '--note', 'one-line fix'], 'Bob confirms the lite track.');
    step('tests-lock', 'safety', 'agent', ['tests', 'lock', '--change', 'fix-rounding'], 'Tests are locked: the failing test is the proof.');
    step('tests-unlock-agent', 'safety', 'agent', ['tests', 'unlock', '--change', 'fix-rounding'], 'Unlocking is a person\'s decision.', { expect: 1 });
    step('tests-unlock', 'safety', 'bob', ['tests', 'unlock', '--change', 'fix-rounding'], 'Bob unlocks.');
    step('new-idea', 'safety', 'agent', ['new', 'voice-input', '--kind', 'feature'], 'An agent proposes voice input.');
    write(path.join(change('voice-input'), 'intent.md'), INTENT.replace('basic arithmetic', 'voice input'));
    step('reject', 'safety', 'alice', ['reject', 'intent', '--change', 'voice-input', '--note', 'Tills are in noisy shops'], 'Alice rejects it with a reason.');
    step('waive', 'safety', 'alice', ['waive', 'release', '--change', 'fix-rounding', '--note', 'Internal library, no release step'], 'A recorded waiver.');
    step('defer-close', 'safety', 'bob', ['defer', 'close', 'D1', '--status', 'done', '--note', 'Division by zero shows "Error" since fix-rounding'], 'The deferred finding is closed when it is handled.');
    step('backlog-done', 'safety', 'alice', ['backlog', 'done', 'B3', '--note', 'The till app already has memory keys; nothing to build'], 'An item can be closed without a change.');
  });

  it('11. BMAD planning comes in as backlog items', () => {
    write(path.join(root, '_bmad-output/epic-scientific/epic-scientific.md'), EPIC);
    write(path.join(root, '_bmad-output/epic-scientific/tickets.toml'), TICKETS);
    step('import', 'bmad', 'agent', ['import', 'bmad', '_bmad-output/epic-scientific', '--to-backlog'], 'Epic and tickets from BMAD become backlog items.');
  });

  it('12. see the whole picture', () => {
    step('status-all', 'visibility', 'bob', ['status'], 'Every active change.');
    step('status-md', 'visibility', 'bob', ['status', '--markdown'], 'A report for the pull request.');
    step('report', 'visibility', 'alice', ['report', '--format', 'md'], 'The progress report with Mermaid diagrams.');
    step('dashboard', 'visibility', 'alice', ['dashboard', '--out', 'reports/dashboard.html'], 'The dashboard, one offline HTML page.');
    step('audit', 'visibility', 'alice', ['audit'], 'Lead times and first-pass rate.');
    step('log', 'visibility', 'alice', ['log', '--limit', '15'], 'Who did what, with the sdlc version and license.');
    // The team's MCP registry: a CI server (the test fixture) for the build and test stages, a check on it,
    // and a knowledge server whose glossary becomes a context pack (B101).
    const ci = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-server.mjs').replace(/\\/g, '/');
    const kb = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-knowledge.mjs').replace(/\\/g, '/');
    const config = parseDocument(read(path.join(root, 'openspec/sdlc.yaml')));
    config.setIn(['mcp', 'servers', 'ci'], { type: 'stdio', command: ['node', ci], stages: ['build', 'test'] });
    config.setIn(['mcp', 'servers', 'kb'], { type: 'stdio', command: ['node', kb], stages: [] });
    const green = { status: 'success' };
    config.setIn(['verify', 'mcp'], [{ name: 'ci-green', server: 'ci', tool: 'pipeline_status', args: { ref: '${HEAD}' }, expect: green }]);
    config.setIn(['context', 'sources'], [
      { name: 'glossary', server: 'kb', resource: 'kb://glossary', stages: ['design'], owner: 'docs-team', fresh_days: 30 },
    ]);
    write(path.join(root, 'openspec/sdlc.yaml'), config.toString());
    step('mcp-check', 'visibility', 'bob', ['mcp', 'check'], 'The team\'s MCP servers: reachable, tools listed, file writers flagged.');
    step('context-pull', 'visibility', 'bob', ['context', 'pull'], 'Bob pulls the glossary pack from the knowledge server into docs/context/: the pack stays in git, under review.');
    // 0.17.0 (B111): a ${HEAD} check asks about the commit, so the work is committed before verify.
    commit('bob', 'Wire the CI server into the checks');
    step('verify-mcp', 'visibility', 'bob', ['verify', '--change', 'fix-rounding'], 'Bob verifies himself: the CLI calls the CI server over MCP and keeps the result for the agent.');
    const inbox = step('inbox-list', 'visibility', 'agent', ['inbox', 'list', '--json'], 'The agent finds the result in its inbox.');
    step('statusline', 'visibility', 'bob', ['statusline'], 'Claude Code status line.', { input: JSON.stringify({ cwd: root }) });
    step('hook', 'visibility', 'agent', ['hook', 'session-start'], 'What the agent learns when a session starts.', { input: JSON.stringify({ cwd: root, source: 'startup' }) });
    step('inbox-done', 'visibility', 'agent', ['inbox', 'done', JSON.parse(inbox.stdout).items[0].id], 'Read: the agent marks the item done.');
    step('events-list', 'visibility', 'agent', ['events', 'list'], 'Process events waiting for the team\'s servers; no receivers are configured here.');
    step('events-flush', 'visibility', 'bob', ['events', 'flush'], 'Bob sends the waiting events now; nothing waits.');
    step('events-summary', 'visibility', 'bob', ['events', 'summary'],
      'Bob records the daily summary event: done, active, waiting and blocked changes, once a day.');
    step('triage-intake', 'visibility', 'agent', ['triage', 'intake'],
      'An alert from monitoring becomes a backlog item; the same alert again adds nothing.',
      { input: JSON.stringify({ id: 'MON-1', title: 'Percent key answers twice', severity: 'low' }) });
    step('mcp', 'visibility', 'agent', ['mcp', 'serve'], 'Other AI systems read the process over MCP.', { input: MCP_LIST });
    // The agent team (0.11.0): the built-in roles as drafts, a person accepts one, the subagent knows this project.
    step('team-sync', 'visibility', 'agent', ['team', 'sync'], 'The agent brings the built-in roles as drafts: analyst, architect, developer, tester, reviewer.');
    step('team-accept-agent', 'visibility', 'agent', ['team', 'accept', 'tester'], 'What a role says is a person\'s decision: refused for the agent.', { expect: 1 });
    // 0.18.0 (B108): accepting a role of the agent team needs a maintainer (Alice).
    step('team-accept', 'visibility', 'alice', ['team', 'accept', 'tester'], 'Alice, the maintainer, accepts the tester: the subagent sdlc-tester gets this project\'s checks and takes over from sdlc-verifier.');
    step('team-list', 'visibility', 'bob', ['team', 'list'], 'The team: the tester is accepted, the other roles are still drafts.');
    step('team-check', 'visibility', 'bob', ['team', 'check'], 'The skills of the accepted roles, checked: checksums, scripts and tool grants; the built-in tester lists none.');
    // 0.32.1 (B319): what the stage commands of Claude Code and OpenCode print at their start; read-only.
    step('team-skills', 'visibility', 'agent', ['team', 'skills', '--stage', 'test'], 'The texts of the test stage\'s skills, as /sdlc-verify prints them; this stage lists none yet.');
    // 0.20.0 (B18): the company's pack brings a review lens; nothing of it counts before a person accepts the pack.
    const pack = tempDir('sdlc-demo-pack-');
    initGitRepo(pack);
    write(path.join(pack, 'lenses/money.md'), '# Money\n\nLook for rounding of amounts and for floats used for money.\n');
    git(pack, ['add', '-A']);
    git(pack, ['commit', '-q', '-m', 'tillkit lens']);
    const packCommit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: pack, encoding: 'utf-8' }).stdout.trim();
    const withPack = parseDocument(read(path.join(root, 'openspec/sdlc.yaml')));
    const packUrl = `file:///${pack.replace(/\\/g, '/').replace(/^\//, '')}`;
    withPack.setIn(['packs'], [{ name: 'tillkit', git: packUrl, ref: packCommit }]);
    write(path.join(root, 'openspec/sdlc.yaml'), withPack.toString());
    step('team-sync-pack', 'visibility', 'agent', ['team', 'sync'],
      'The company pack tillkit brings a review lens about money; it is not in effect yet.');
    step('team-accept-pack', 'visibility', 'alice', ['team', 'accept', '--pack', 'tillkit'],
      'Alice, the maintainer, accepts the pack: from now on every review must cover the lens tillkit-money.');
    step('plugin', 'visibility', 'bob', ['plugin', 'build', path.join(tempDir('sdlc-demo-plugin-'), 'plugin')], 'The same workflows as a Claude Code plugin.');
    step('ci-init', 'visibility', 'alice', ['ci', 'init', '--provider', 'github'],
      'Alice adds the sdlc checks to CI: a workflow on a full clone that validates and verifies approvals.');
    const mistaken = step('add-mistake', 'visibility', 'agent', ['backlog', 'add', 'Export prototype',
      '--outcome', 'Export sums', '--accept', 'Exported sums are readable', '--json'],
      'The agent adds a ready item before trying an existing change.');
    const item = JSON.parse(mistaken.stdout).item.id as string;
    step('new-mistake', 'visibility', 'agent', ['new', 'accidental-export'], 'An existing change needs a backlog source.');
    step('backlog-link', 'visibility', 'agent', ['backlog', 'link', item, '--change', 'accidental-export'],
      'The agent links the existing change to the ready item.');
    step('drop-mistake', 'visibility', 'alice', ['drop', 'accidental-export', '--note', 'Created by mistake'],
      'Alice drops the change without merging its deltas, returning the item to open.');
    step('uninstall', 'visibility', 'alice', ['uninstall', '--dry-run'], 'Uninstall keeps every planning file.');
  });

  it('12b. Alice reviews a real runtime plugin, recovers its recorded operation and revokes trust', () => {
    const source = 'packages/economy';
    fs.cpSync(path.join(REPO_ROOT, 'examples/plugins/economy'), path.join(root, source), { recursive: true });
    const snapshot = capturePackage(root, source);
    const setting = { package: source, digest: snapshot.digest, enabled: true, config: { limit: 3 } };
    const proposal = step('plugins-config-propose', 'plugins', 'agent', ['config', 'propose', '--set',
      `plugins.economy=${JSON.stringify(setting)}`, '--reason', 'Demonstrate declared calculator resource units', '--json'],
    'The agent proposes the complete local economy package pin and its demo limit.').json<{ id: string }>();
    step('plugins-config-apply', 'plugins', 'alice', ['config', 'apply', proposal.id, '--json'],
      'Alice, the maintainer, applies the reviewed settings proposal; execution still requires package acceptance.');
    const listed = step('plugins-list', 'plugins', 'bob', ['plugins', 'list', '--json'],
      'Bob lists the configured package: its digest is pinned, but it is not accepted or active yet.').json();
    expect(listed.plugins).toMatchObject([{ name: 'economy', enabled: true, accepted: false, active: false }]);
    const inspected = step('plugins-inspect', 'plugins', 'alice', ['plugins', 'inspect', 'economy', '--json'],
      'Alice inspects the actual manifest, local schemas, no-WASI module and complete package digest.').json();
    expect(inspected).toMatchObject({ name: 'economy', digest: snapshot.digest, accepted: false, active: false });
    expect(inspected.problems).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'plugin_unaccepted' })]));
    const accepted = step('plugins-accept', 'plugins', 'alice', ['plugins', 'accept', 'economy',
      '--expect-digest', inspected.digest, '--json'],
    'Alice accepts exactly the inspected package digest and initializes its own state.').json();
    expect(accepted).toMatchObject({ name: 'economy', digest: inspected.digest, status: 'accepted' });
    const initial = step('economy-read', 'plugins', 'agent', ['economy', 'read', '--input-json', '{}', '--json'],
      'The real Wasm guest reports zero used demo units and three remaining; this is not a financial ledger.').json();
    expect(initial.output).toEqual({ used: 0, remaining: 3 });
    const request = `p1.${Date.now()}.${randomUUID().replaceAll('-', '')}`;
    const recorded = step('economy-record', 'plugins', 'agent', ['economy', 'record', '--input-json', '{"units":1}',
      '--executor', 'calc-swarm', '--request', request, '--json'],
    'The registered calculator executor records one declared demo unit with a stable retry identifier.').json();
    expect(recorded.output).toEqual({ used: 1, remaining: 2 });
    expect(recorded.request).toBe(request);
    const recovered = step('plugins-recover', 'plugins', 'alice', ['plugins', 'recover', 'economy',
      '--request', request, '--json'],
    'Alice reconciles the retained request: its operation is already committed and must not execute again.').json();
    expect(recovered).toMatchObject({ name: 'economy', revision: 1, status: 'reconciled',
      outcome: { request, status: 'committed', transaction: recorded.transaction } });
    const store = path.join(root, 'openspec/.sdlc/plugins/state/economy/store.json');
    const retained = fs.readFileSync(store);
    const revoked = step('plugins-revoke', 'plugins', 'alice', ['plugins', 'revoke', 'economy', '--json'],
      'Alice revokes execution trust while preserving the package state, receipts and history.').json();
    expect(revoked).toMatchObject({ name: 'economy', digest: snapshot.digest, status: 'revoked' });
    expect(fs.readFileSync(store)).toEqual(retained);
    const inactive = step('plugins-list-revoked', 'plugins', 'bob', ['plugins', 'list', '--json'],
      'The package stays configured and visible after revocation, with no authority to run.').json();
    expect(inactive.plugins).toMatchObject([{ name: 'economy', accepted: false, active: false }]);
    const refused = step('economy-read-revoked', 'plugins', 'agent', ['economy', 'read', '--input-json', '{}', '--json'],
      'A later guest invocation is refused until a person accepts the package again.', { expect: 1 }).json();
    expect(refused.status[0].code).toBe('plugin_unaccepted');
    expect(fs.readFileSync(store)).toEqual(retained);
  });

  it('13. every CLI command appears in the demo', () => {
    const commands = cliCommands();
    const used = new Set(steps.map((s) => commandName(s.command, commands)));
    const missing = commands.filter((name) => !used.has(name));
    expect(missing).toEqual([]);
    expect(fs.existsSync(BIN)).toBe(true);
  });
});
