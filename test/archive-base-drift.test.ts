import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { REPO_ROOT, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B371 (review of B352, 2026-12-05): since B352 an archived change never shows base drift, but `sdlc archive` itself
 * never checked it, so a change could merge over a living spec that another archive changed after its spec gate and
 * nothing said so, then or later. The archive now warns and records it. Recorded base keys are used as spec paths:
 * a key that is not a capability name is never read as a path nor printed. The overlap warning comes from the
 * catalog with the same English text.
 */

const LIVING = [
  '# demo Specification', '', '## Purpose', '', 'Demo capability used to check the base-drift warning.', '',
  '## Requirements', '',
  '### Requirement: Adds numbers', 'The system SHALL add two numbers.', '',
  '#### Scenario: Two and two', '- **WHEN** 2 and 2 are added', '- **THEN** the result is 4', '',
  '### Requirement: Subtracts numbers', 'The system SHALL subtract two numbers.', '',
  '#### Scenario: Five minus two', '- **WHEN** 2 is taken from 5', '- **THEN** the result is 3', '',
].join('\n');

const INTENT = [
  '# Intent: demo', '', 'Author: Pat (web). Status: draft. Source: idea', '', '## Problem', 'A demo problem.', '',
  '## Proposed outcome', 'A demo outcome.', '', '## Affected users and systems', 'All users.', '',
  '## Constraints', 'None', '', '## Success measures', 'Shown.', '', '## Out of scope', 'None', '',
  '## Open questions', 'None', '',
].join('\n');

const DESIGN = [
  '# Design', '', '## Context', 'src/demo.js', '', '## Decisions', 'Change the requirement.', '',
  '## Policy compliance', 'None apply.', '', '## Areas of concern', 'None identified', '',
].join('\n');

const PROPOSAL = [
  '# Proposal', '', '## Why', '',
  'The demo capability needs a sharper requirement so that users get exact results every time.', '',
  '## What Changes', '', '- Sharpen one requirement of demo.', '', '## Capabilities', '',
  '### Modified Capabilities', '- `demo`: one requirement is sharper', '', '## Impact', '', 'src/demo.js', '',
].join('\n');

const SCENARIOS: Record<string, string[]> = {
  'Adds numbers': ['#### Scenario: Two and two', '- **WHEN** 2 and 2 are added', '- **THEN** the result is 4'],
  'Subtracts numbers': ['#### Scenario: Five minus two', '- **WHEN** 2 is taken from 5', '- **THEN** the result is 3'],
};

function delta(requirement: string, verb: string): string {
  return [
    '# Spec Delta', '', '## MODIFIED Requirements', '',
    `### Requirement: ${requirement}`, `The system SHALL ${verb} two numbers exactly.`, '',
    ...SCENARIOS[requirement], '',
    '#### Scenario: Exact result', `- **WHEN** two numbers are given to ${verb}`, '- **THEN** the result is exact', '',
  ].join('\n');
}

const DRIFT = 'openspec/specs/demo/spec.md changed after the spec gate was approved';

function project() {
  const root = tempDir('sdlc-archive-drift-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  const cli = (args: string[]) => runCli(args, root, env);
  const must = (args: string[]) => {
    const r = cli(args);
    expect(r.code, `${args.join(' ')}\n${r.stdout}${r.stderr}`).toBe(0);
    return r;
  };
  const commit = (message: string) => {
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', message]);
  };
  must(['init', '--tools', 'claude', '--json']);
  write(path.join(root, 'openspec/specs/demo/spec.md'), LIVING);
  commit('init');
  return { root, cli, must, commit };
}

type P = ReturnType<typeof project>;

function specApproved(p: P, id: string, requirement: string, verb: string): void {
  p.must(['new', id, '--risk', 'low', '--json']);
  const dir = path.join(p.root, 'openspec/changes', id);
  write(path.join(dir, 'intent.md'), INTENT);
  p.must(['approve', 'intent', '--change', id, '--json']);
  write(path.join(dir, 'proposal.md'), PROPOSAL);
  write(path.join(dir, 'specs/demo/spec.md'), delta(requirement, verb));
  write(path.join(dir, 'design.md'), DESIGN);
  p.must(['approve', 'spec', '--change', id, '--json']);
  p.commit(`change: ${id}`);
}

function archive(p: P, id: string): { json: Record<string, unknown>; text: string } {
  const r = p.must(['archive', id, '--yes', '--force', '--note', 'fixture', '--json']);
  p.commit(`archive: ${id}`);
  return { json: r.json<Record<string, unknown>>(), text: r.stdout };
}

function archivedState(p: P, id: string): string {
  const dir = path.join(p.root, 'openspec/changes/archive');
  const folder = fs.readdirSync(dir).find((name) => name.endsWith(`-${id}`));
  expect(folder, fs.readdirSync(dir).join(',')).toBeTruthy();
  return read(path.join(dir, folder!, '.sdlc.yaml'));
}

describe('B371: base drift is checked when the archive can still act on it', () => {
  it('B371.1 archiving over a spec another archive changed after the spec gate warns and records it', () => {
    const p = project();
    specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
    specApproved(p, 'sharpen-sub', 'Subtracts numbers', 'subtract');
    archive(p, 'sharpen-add');
    const second = archive(p, 'sharpen-sub');
    expect(second.text, second.text).toContain(DRIFT);
    expect(archivedState(p, 'sharpen-sub')).toContain(DRIFT);
  }, 300000);

  it('B371.2 negative: an archive over an unchanged base neither warns nor records drift', () => {
    const p = project();
    specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
    const first = archive(p, 'sharpen-add');
    expect(first.text).not.toContain(DRIFT);
    expect(archivedState(p, 'sharpen-add')).not.toContain(DRIFT);
  }, 240000);

  it('B371.3 a recorded base key that is not a capability name is neither read as a path nor printed', () => {
    const p = project();
    specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
    write(path.join(p.root, 'outside/spec.md'), 'outside\n');
    const file = path.join(p.root, 'openspec/changes/sharpen-add/.sdlc.yaml');
    const state = parse(read(file)) as { gates: { spec: { approvals: Array<{ base?: Record<string, string> }> } } };
    const approval = state.gates.spec.approvals.at(-1)!;
    approval.base = { ...(approval.base ?? {}), '../../outside': 'x', 'evil\u001b[31m': 'y', '/abs/path': 'z' };
    write(file, stringify(state));
    const r = p.must(['status', '--change', 'sharpen-add', '--json']);
    const list = r.json<{ change: { warnings: string[] } }>().change.warnings;
    expect(list.filter((w) => w.includes('outside') || w.includes('\u001b') || w.includes('/abs/path')),
      JSON.stringify(list)).toEqual([]);
    const text = p.must(['status', '--change', 'sharpen-add']).stdout;
    expect(text).not.toContain('\u001b[31m');
    expect(text).not.toContain('../../outside');
  }, 240000);

  it('B371.4 the overlap warning comes from the catalog with the same English text', () => {
    const english = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'assets/locales/en.json'), 'utf8')) as
      Record<string, string>;
    expect(Object.values(english).some((value) => value.includes('whichever archives second must reconcile.')))
      .toBe(true);
    const source = fs.readFileSync(path.join(REPO_ROOT, 'src/commands/changes.ts'), 'utf8');
    expect(source).not.toContain('whichever archives second must reconcile');
  });
});
