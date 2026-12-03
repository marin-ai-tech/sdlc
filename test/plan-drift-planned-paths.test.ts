import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computePlanDrift } from '../src/core/plan-drift.js';
import { git as readGit } from '../src/core/git.js';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B342 (OpenCode stand, calc-memory, 2026-11-25): `sdlc review context` and `sdlc health` reported the change's own
 * `openspec/changes/<id>/plan.md` and `tasks.md` as untouched, and counted backticked words of the plan's prose
 * (`.display`, `51/51`, `memory: state.memory`) as planned paths. Both lists now read "Files that change", as the
 * plan gate does, and the change's own `openspec/` files are never untouched (`openspec/` is never a changed file).
 * A planned file the branch did not touch is still untouched, and a file named only in prose is unplanned.
 */

const ID = 'drift';
const OWN = [`openspec/changes/${ID}/plan.md`, `openspec/changes/${ID}/tasks.md`];
const PLAN = [
  '# Plan', '',
  'The calculator shows `.display` and passes `51/51`; the store keeps `memory: state.memory`.',
  'A helper in `src/c.ts` may need a touch.', '',
  '## Files that change', '',
  '- `src/a.ts` (modified): the feature.',
  '- `src/b.ts` (modified): planned but not done.',
  `- \`${OWN[0]}\` (modified): this plan.`,
  `- \`${OWN[1]}\` (modified): its tasks.`, '',
  '## Proof', '', 'Tests: `51/51`, `memory: state.memory`, `.display`.', '',
].join('\n');
const TASKS = '# Tasks\n\n## 1. Work\n\n- [ ] 1.1 Change src/a.ts and src/b.ts\n';

function project() {
  const root = tempDir('sdlc-plan-drift-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  const must = (args: string[]) => {
    const r = runCli(args, root, env);
    expect(r.code, `${args.join(' ')}\n${r.stdout}${r.stderr}`).toBe(0);
    return r;
  };
  const commit = (message: string) => {
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', message]);
  };
  write(path.join(root, 'README.md'), 'start\n');
  commit('start');
  must(['init', '--tools', 'claude', '--json']);
  commit('sdlc');
  git(root, ['switch', '-q', '-c', 'work']);
  must(['new', ID, '--track', 'lite', '--json']);
  write(path.join(root, `openspec/changes/${ID}/plan.md`), PLAN);
  write(path.join(root, `openspec/changes/${ID}/tasks.md`), TASKS);
  must(['approve', 'plan', '--change', ID, '--json']);
  commit(`change: ${ID}`);
  write(path.join(root, 'src/a.ts'), 'export const a = 1;\n');
  write(path.join(root, 'src/c.ts'), 'export const c = 1;\n');
  commit('work: a and c');
  return { root, must };
}

interface Drift {
  changedFiles: string[];
  planDrift: { unplanned: string[]; untouched: string[]; plannedPaths: string[] };
}

describe('B342: plan drift reads only the planned paths', () => {
  it('B342.3 negative: glob, brace and folder entries are never untouched; a plain planned path still is', () => {
    const root = tempDir('sdlc-plan-drift-globs-');
    initGitRepo(root);
    write(path.join(root, 'README.md'), 'start\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'start']);
    const base = readGit(root, ['rev-parse', 'HEAD']).stdout;
    const dir = path.join(root, `openspec/changes/${ID}`);
    const entries = ['src/{a,b}.ts', 'src/lib/**', 'src/legacy/', 'src/[ab].ts', 'src/plain.ts'];
    write(path.join(dir, 'plan.md'), ['# Plan', '', '## Files that change', '',
      ...entries.map((entry) => `- \`${entry}\` (modified)`), ''].join('\n'));
    expect(computePlanDrift(root, dir, base).untouched).toEqual(['src/plain.ts']);
  });

  it('B342.1 review context: planned paths are the Files that change entries; own openspec files are not untouched',
    () => {
      const p = project();
      const ctx = p.must(['review', 'context', '--change', ID, '--json']).json<Drift>();
      expect([...ctx.changedFiles].sort()).toEqual(['src/a.ts', 'src/c.ts']);
      expect([...ctx.planDrift.plannedPaths].sort()).toEqual([...OWN, 'src/a.ts', 'src/b.ts'].sort());
      for (const word of ['.display', '51/51', 'memory: state.memory', 'src/c.ts']) {
        expect(ctx.planDrift.plannedPaths, word).not.toContain(word);
      }
      expect(ctx.planDrift.untouched).toEqual(['src/b.ts']);
      expect(ctx.planDrift.unplanned).toEqual(['src/c.ts']);
    }, 240000);

  it('B342.2 health: the plan-drift finding counts one unplanned and one untouched file, not the plan\'s own', () => {
    const p = project();
    const health = p.must(['health', '--json']).json<{ findings: Array<{ id: string; facts: string[] }> }>();
    const finding = health.findings.find((f) => f.id === 'quality.plan_drift');
    expect(finding, JSON.stringify(health.findings.map((f) => f.id))).toBeDefined();
    expect(finding!.facts).toEqual([`${ID}: 1 changed files are not in the plan, 1 planned files are untouched`]);
  }, 240000);
});
