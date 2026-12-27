import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/core/config.js';
import { evaluateToolCall, normalizeToolCall } from '../src/core/policy.js';
import { projectPaths } from '../src/core/project.js';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B382 (change a-person-grants-a-bureaucrat-a-mandate), spec backlog-mandates: the hook guards the mandate store
 * like `openspec/executors.yaml`, in warn and block modes; `mandate grant` and `mandate revoke` are a person's
 * commands; `mandate move` and `mandate drop` reach the CLI, which checks the name and the token. `backlog move`
 * and `backlog drop` stay denied to agents.
 */

const STORE = 'openspec/mandates.yaml';
const LOCK = 'openspec/.sdlc/mandates.lock';

function stand(): string {
  const root = tempDir('sdlc-mandate-guard-');
  write(path.join(root, STORE), 'version: 1\nmandates: []\n');
  write(path.join(root, 'openspec/sdlc.yaml'), 'version: 1\n');
  write(path.join(root, 'src/app.ts'), 'export {};\n');
  return root;
}

function decider(root: string, mode: 'warn' | 'block') {
  const config = defaultConfig();
  config.enforcement.mode = mode;
  const ctx = { paths: projectPaths(root), config };
  const shell = (command: string) => {
    const result = evaluateToolCall(normalizeToolCall('Bash', { command }, root), ctx);
    return { decision: result.decision, rule: result.decision === 'allow' ? undefined : result.rule };
  };
  const edit = (file: string) => {
    const call = normalizeToolCall('Write', { file_path: path.join(root, file), content: 'mandates: []\n' }, root);
    const result = evaluateToolCall(call, ctx);
    return { decision: result.decision, rule: result.decision === 'allow' ? undefined : result.rule };
  };
  return { shell, edit };
}

describe('B382 the hook guards the mandate store', () => {
  for (const mode of ['warn', 'block'] as const) {
    it(`an agent edit, shell write, move, copy over, delete or link of the store is refused (${mode})`, () => {
      const root = stand();
      const { shell, edit } = decider(root, mode);
      const denied = { decision: 'deny', rule: 'state-integrity' };
      expect(edit(STORE)).toEqual(denied);
      expect(edit(LOCK)).toEqual(denied);
      for (const command of [
        `echo "mandates: []" > ${STORE}`,
        `printf x >> ${STORE}`,
        `mv src/app.ts ${STORE}`,
        `cp src/app.ts ${STORE}`,
        `rm ${STORE}`,
        `ln -sf src/app.ts ${STORE}`,
        `sed -i s/a/b/ ${STORE}`,
        `rm ${LOCK}`,
      ]) {
        expect(shell(command), command).toEqual(denied);
      }
    });
  }

  it('negative: reading the store is allowed', () => {
    const { shell } = decider(stand(), 'block');
    expect(shell(`cat ${STORE}`)).toEqual({ decision: 'allow', rule: undefined });
  });
});

describe('B382 which mandate commands the hook lets through', () => {
  it('mandate grant and mandate revoke are a person\'s commands: denied by separation of duties', () => {
    const { shell } = decider(stand(), 'block');
    const denied = { decision: 'deny', rule: 'separation-of-duties' };
    expect(shell('sdlc mandate grant --agent a1 --decision move --epic E1 --count 1 --expires 1d')).toEqual(denied);
    expect(shell('sdlc mandate revoke M1 --note x')).toEqual(denied);
    expect(shell('npx sdlc mandate grant --agent a1 --decision drop --epic E1 --count 1 --expires 1d'))
      .toEqual(denied);
  });

  it('mandate move, mandate drop and mandate list reach the CLI', () => {
    const { shell } = decider(stand(), 'block');
    const allowed = { decision: 'allow', rule: undefined };
    expect(shell('sdlc mandate move B1 --epic E2')).toEqual(allowed);
    expect(shell('sdlc mandate drop B1 --note moot')).toEqual(allowed);
    expect(shell('sdlc mandate list --json')).toEqual(allowed);
  });

  it('negative: backlog move and backlog drop stay denied to an agent', () => {
    const { shell } = decider(stand(), 'block');
    const denied = { decision: 'deny', rule: 'separation-of-duties' };
    expect(shell('sdlc backlog move B1 --top')).toEqual(denied);
    expect(shell('sdlc backlog drop B1 --note x')).toEqual(denied);
  });
});

/** A project after `sdlc init` in the given mode, and the real hook as Claude Code calls it. */
function hookProject(mode: 'warn' | 'block') {
  const root = tempDir('sdlc-mandate-hook-log-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const init = runCli(['init', '--tools', 'none', '--mode', mode, '--json'], root, env);
  expect(init.code, init.stdout + init.stderr).toBe(0);
  const hook = (command: string) => {
    const payload = { session_id: 's1', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash',
      tool_input: { command } };
    return runCli(['hook', 'pre-tool'], root, { ...env, CLAUDECODE: '1' }, JSON.stringify(payload));
  };
  return { root, hook };
}

describe('B382 R1 F7: the hook\'s own records never hold the token', () => {
  for (const mode of ['warn', 'block'] as const) {
    it(`a refused command line that carries the token leaves no token in hook-log.jsonl (${mode})`, () => {
      const p = hookProject(mode);
      const token = 'Q'.repeat(43);
      for (const command of [
        `SDLC_MANDATE_TOKEN=${token} sdlc backlog drop B1 --note x`,
        `SDLC_MANDATE_TOKEN=${token} sdlc mandate grant --agent a1 --decision move --epic E1 --count 1 --expires 1d`,
        `echo ${token} > ${STORE}`,
        `SDLC_MANDATE_TOKEN=${token} sdlc mandate drop B1 --note x`,
      ]) {
        expect(p.hook(command).code, command).toBe(0);
      }
      const file = path.join(p.root, 'openspec/.sdlc/hook-log.jsonl');
      expect(fs.existsSync(file), 'the refusals are logged').toBe(true);
      const text = read(file);
      const lines = text.split(/\r?\n/).filter(Boolean);
      expect(lines, 'one record per refused command, none for the allowed mandate drop').toHaveLength(3);
      expect(lines.some((line) => line.includes(STORE)), 'the store write names its target').toBe(true);
      expect(text).not.toContain(token);
    }, 120000);
  }
});
