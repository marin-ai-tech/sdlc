import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTasks } from '../src/core/tasks.js';
import { parseFindings, summarizeFindings } from '../src/core/review.js';
import { withoutCheckboxState } from '../src/core/digest.js';
import { computePlanDrift } from '../src/core/plan-drift.js';
import { git as readGit } from '../src/core/git.js';
import { git, initGitRepo, tempDir, write } from './helpers.js';

describe('parseTasks (OpenSpec-compatible semantics)', () => {
  it('counts only x/X as done and every other marker as open', () => {
    const p = parseTasks(['- [x] a', '- [X] b', '- [ ] c', '- [~] d', '- [] e', '* [ x] f', '1. [ ] g', '  - [x] nested'].join('\n'));
    expect(p.total).toBe(8);
    expect(p.complete).toBe(4);
    expect(p.remaining).toBe(4);
  });
  it('does not treat markdown link bullets as tasks', () => {
    expect(parseTasks('- [Docs](./docs.md)\n- [A](https://x)\n- [ ] real').total).toBe(1);
  });
});

describe('parseFindings', () => {
  const review = [
    '# Review',
    '### F1 [important][security] PII in logs',
    '- **Where**: src/a.ts:3',
    '- **Status**: open',
    '### F2 [nit][compliance] naming',
    '- **Status**: accepted (style)',
    '### F3 [important][bugs] off by one',
    '- **Status**: fixed (abc123)',
    '```',
    '### F9 [important][bugs] inside a fence is not a finding',
    '```',
  ].join('\n');
  it('parses severity, pass, status and location', () => {
    const findings = parseFindings(review);
    expect(findings.map((f) => [f.id, f.severity, f.pass, f.status])).toEqual([
      ['F1', 'important', 'security', 'open'],
      ['F2', 'nit', 'compliance', 'accepted'],
      ['F3', 'important', 'bugs', 'fixed'],
    ]);
    expect(findings[0].where).toBe('src/a.ts:3');
  });
  it('blocks only on open findings of blocking severities', () => {
    const s = summarizeFindings(parseFindings(review), ['important']);
    expect(s.blocking.map((f) => f.id)).toEqual(['F1']);
    expect(s.bySeverity.important).toEqual({ total: 2, open: 1 });
  });
});

describe('withoutCheckboxState', () => {
  it('neutralizes progress but keeps task text', () => {
    expect(withoutCheckboxState('- [x] 1.1 do it\n  * [X] sub\n1. [~] other')).toBe('- [ ] 1.1 do it\n  * [ ] sub\n1. [ ] other');
  });
  it('leaves links alone', () => {
    expect(withoutCheckboxState('- [Link](x)')).toBe('- [Link](x)');
  });
});

describe('computePlanDrift', () => {
  it('does not treat a path named only in prose as planned', () => {
    const root = tempDir('sdlc-prose-plan-');
    initGitRepo(root);
    write(path.join(root, 'src/a.ts'), 'a\n');
    write(path.join(root, 'src/c.ts'), 'c\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'start']);
    const base = readGit(root, ['rev-parse', 'HEAD']).stdout;
    const dir = path.join(root, 'openspec/changes/demo');
    const plan = [
      '# Plan',
      '',
      'A helper in `src/c.ts` may need a touch.',
      '',
      '## Files that change',
      '',
      '- `src/a.ts` (modified): the feature.',
      '',
    ].join('\n');
    write(path.join(dir, 'plan.md'), plan);
    write(path.join(root, 'src/a.ts'), 'a2\n');
    write(path.join(root, 'src/c.ts'), 'c2\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'work']);
    const drift = computePlanDrift(root, dir, base);
    expect(drift.plannedPaths).toEqual(['src/a.ts']);
    expect(drift.plannedPaths).not.toContain('src/c.ts');
    expect(drift.unplanned).toEqual(['src/c.ts']);
  });
});
