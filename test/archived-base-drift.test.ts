import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * B352 (OpenCode stand, calc-memory, 2026-11-27): `sdlc status` of an archived change warned that the living spec
 * changed after its spec gate, although the change's own archive made that change. The base-drift warning is for
 * active changes only; an active change whose base another archive changed still gets it.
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

function proposal(): string {
  return [
    '# Proposal', '', '## Why', '',
    'The demo capability needs a sharper requirement so that users get exact results every time.', '',
    '## What Changes', '', '- Sharpen one requirement of demo.', '', '## Capabilities', '',
    '### Modified Capabilities', '- `demo`: one requirement is sharper', '', '## Impact', '', 'src/demo.js', '',
  ].join('\n');
}

/** The living requirement's own scenario, which a MODIFIED block must keep. */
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

function project() {
  const root = tempDir('sdlc-archived-drift-');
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

/** A change that modifies one requirement of `demo`, with intent and spec approved by a person. */
function specApproved(p: P, id: string, requirement: string, verb: string): void {
  p.must(['new', id, '--risk', 'low', '--json']);
  const dir = path.join(p.root, 'openspec/changes', id);
  write(path.join(dir, 'intent.md'), INTENT);
  p.must(['approve', 'intent', '--change', id, '--json']);
  write(path.join(dir, 'proposal.md'), proposal());
  write(path.join(dir, 'specs/demo/spec.md'), delta(requirement, verb));
  write(path.join(dir, 'design.md'), DESIGN);
  p.must(['approve', 'spec', '--change', id, '--json']);
  p.commit(`change: ${id}`);
}

function archive(p: P, id: string): void {
  const r = p.must(['archive', id, '--yes', '--force', '--note', 'fixture', '--json']);
  expect(r.json().archive.totals).toMatchObject({ modified: 1 });
  p.commit(`archive: ${id}`);
}

function warnings(p: P, id: string): string[] {
  return p.must(['status', '--change', id, '--json']).json().change.warnings as string[];
}

const DRIFT = 'openspec/specs/demo/spec.md changed after the spec gate was approved';

describe('B352: the base-drift warning is for active changes only', () => {
  it('B352.1 an archived change gets no base-drift warning for the spec its own archive changed', () => {
    const p = project();
    specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
    archive(p, 'sharpen-add');
    const list = warnings(p, 'sharpen-add');
    expect(list.filter((w) => w.includes(DRIFT)), JSON.stringify(list)).toEqual([]);
  }, 240000);

  it('B352.2 negative: an active change whose base spec another archive changed still gets the warning', () => {
    const p = project();
    specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
    specApproved(p, 'sharpen-sub', 'Subtracts numbers', 'subtract');
    archive(p, 'sharpen-add');
    const list = warnings(p, 'sharpen-sub');
    expect(list.filter((w) => w.includes(DRIFT)), JSON.stringify(list)).toHaveLength(1);
    expect(list.find((w) => w.includes(DRIFT))).toMatch(/re-check this change's MODIFIED\/REMOVED requirements\.$/);
  }, 240000);
});
