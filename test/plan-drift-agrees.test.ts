import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computePlanDrift } from '../src/core/plan-drift.js';
import { git as readGit } from '../src/core/git.js';
import { REPO_ROOT, git, initGitRepo, tempDir, write } from './helpers.js';

/**
 * B370 (review of B342, 2026-12-05): `unplanned` matched a plan entry without regard to letter case while
 * `untouched` compared exactly, so `src/Foo.ts` in the plan and a changed `src/foo.ts` was planned for one list and
 * untouched for the other. The shipped words still said unplanned means "not in plan.md", although since B342 a file
 * named only in the plan's prose is unplanned: it must be listed under "Files that change".
 */

function repoWithChange(file: string): { root: string; base: string } {
  const root = tempDir('sdlc-plan-drift-agrees-');
  initGitRepo(root);
  write(path.join(root, 'README.md'), 'start\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'start']);
  const base = readGit(root, ['rev-parse', 'HEAD']).stdout;
  write(path.join(root, file), 'export const x = 1;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'work']);
  return { root, base };
}

function plan(root: string, entries: string[]): string {
  const dir = path.join(root, 'openspec/changes/agree');
  const lines = ['# Plan', '', '## Files that change', '', ...entries.map((entry) => `- \`${entry}\``), ''];
  write(path.join(dir, 'plan.md'), lines.join('\n'));
  return dir;
}

const shipped = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('B370: plan drift agrees with itself and says what unplanned means', () => {
  it('B370.1 a planned path that differs only in letter case is neither unplanned nor untouched', () => {
    const { root, base } = repoWithChange('src/foo.ts');
    const drift = computePlanDrift(root, plan(root, ['src/Foo.ts']), base);
    expect(drift.unplanned).toEqual([]);
    expect(drift.untouched).toEqual([]);
  });

  it('B370.2 negative: a planned path the change did not touch is still untouched', () => {
    const { root, base } = repoWithChange('src/foo.ts');
    const drift = computePlanDrift(root, plan(root, ['src/foo.ts', 'src/Bar.ts']), base);
    expect(drift.unplanned).toEqual([]);
    expect(drift.untouched).toEqual(['src/Bar.ts']);
  });

  it('B370.3 the shipped words say unplanned means not listed under Files that change', () => {
    const label = (JSON.parse(shipped('assets/locales/en.json')) as Record<string, string>)['review.notInPlan'];
    expect(label).not.toContain('not in plan.md');
    expect(label).toContain('Files that change');
    const workflow = shipped('assets/workflows/review.md');
    expect(workflow).not.toContain('files changed but not named in plan.md');
    expect(workflow).toContain('Files that change');
    expect(shipped('src/core/plan-drift.ts')).not.toContain('plan.md never mentions them');
  });
});
