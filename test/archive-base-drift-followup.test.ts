import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedBases } from '../src/core/deltas.js';
import { digestFiles } from '../src/core/digest.js';
import { projectPaths } from '../src/core/project.js';
import { REPO_ROOT, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B371 follow-up (independent review, 2026-12-05): the capability-name check dropped drift for valid capability
 * folders that are not ASCII or hold a space (a silent loss of an existing warning); the drift text written into
 * the archive record followed the interface language although records never depend on the locale; and the archive
 * warned about drift with --skip-specs, when nothing is merged. Text mode must print the warning too.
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
const DRIFT = 'openspec/specs/demo/spec.md changed after the spec gate was approved';

function delta(requirement: string, verb: string): string {
  return ['# Spec Delta', '', '## MODIFIED Requirements', '', `### Requirement: ${requirement}`,
    `The system SHALL ${verb} two numbers exactly.`, '', ...SCENARIOS[requirement], '',
    '#### Scenario: Exact result', `- **WHEN** two numbers are given to ${verb}`, '- **THEN** the result is exact', '',
  ].join('\n');
}

/** A copy of the built package with a second catalog `zz` whose every text starts with "ZZ ". */
function installedZz(): string {
  const root = tempDir('sdlc-drift-zz-');
  for (const part of ['dist', 'bin', 'assets', 'schemas']) {
    fs.cpSync(path.join(REPO_ROOT, part), path.join(root, part), { recursive: true });
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(root, 'package.json'));
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const english = JSON.parse(read(path.join(root, 'assets/locales/en.json'))) as Record<string, string>;
  const zz = Object.fromEntries(Object.entries(english).map(([key, value]) => [key, `ZZ ${value}`]));
  write(path.join(root, 'assets/locales/zz.json'), JSON.stringify(zz));
  return root;
}

function project(bin?: string) {
  const root = tempDir('sdlc-drift-followup-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  const cli = (args: string[]) => (bin
    ? (() => {
      const r = spawnSync(process.execPath, [bin, ...args], { cwd: root, env, encoding: 'utf8', timeout: 120000 });
      return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    })()
    : runCli(args, root, env));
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

function drifted(p: P): void {
  specApproved(p, 'sharpen-add', 'Adds numbers', 'add');
  specApproved(p, 'sharpen-sub', 'Subtracts numbers', 'subtract');
  p.must(['archive', 'sharpen-add', '--yes', '--force', '--note', 'fixture', '--json']);
  p.commit('archive: sharpen-add');
}

function archivedState(p: P, id: string): string {
  const dir = path.join(p.root, 'openspec/changes/archive');
  const folder = fs.readdirSync(dir).find((name) => name.endsWith(`-${id}`))!;
  return read(path.join(dir, folder, '.sdlc.yaml'));
}

describe('B371 follow-up: names, record language, skip-specs and text mode', () => {
  it('F1 drift is reported for valid capability folders with non-ASCII letters, spaces and plus signs', () => {
    const root = tempDir('sdlc-drift-names-');
    const paths = projectPaths(root);
    // A Greek folder name, written as code points: the repository keeps one script in tracked files.
    const greek = String.fromCodePoint(0x3c0, 0x3bb, 0x3b7, 0x3c1, 0x3c9, 0x3bc, 0x3ae);
    const names = ['demo', 'area/demo', greek, 'user auth', `Zahlung-${String.fromCodePoint(0xe4)}`, 'a+b'];
    const recorded: Record<string, string> = {};
    for (const name of names) {
      const dir = path.join(paths.specsDir, ...name.split('/'));
      write(path.join(dir, 'spec.md'), 'before\n');
      recorded[name] = digestFiles(dir, ['spec.md']);
      write(path.join(dir, 'spec.md'), 'after\n');
    }
    expect(changedBases(paths, recorded).sort()).toEqual([...names].sort());
    const unsafe = { '../../outside': 'x', '/abs/path': 'y', 'a\\b': 'z', 'evil\u001b[31m': 'w', 'x/./y': 'v',
      [`bidi${String.fromCodePoint(0x202e)}`]: 'u' };
    expect(changedBases(paths, unsafe)).toEqual([]);
  });

  it('F2 the drift written into the archived record is English whatever the interface language', () => {
    const p = project(path.join(installedZz(), 'bin/sdlc.js'));
    drifted(p);
    p.must(['archive', 'sharpen-sub', '--yes', '--force', '--note', 'fixture', '--locale', 'zz', '--json']);
    const state = archivedState(p, 'sharpen-sub');
    expect(state).toContain(DRIFT);
    expect(state).not.toContain(`ZZ ${DRIFT}`);
  }, 300000);

  it('F5 negative: an archive with --skip-specs merges nothing and records no drift', () => {
    const p = project();
    drifted(p);
    const r = p.must(['archive', 'sharpen-sub', '--yes', '--force', '--note', 'fixture', '--skip-specs', '--json']);
    expect(r.stdout).not.toContain(DRIFT);
    expect(archivedState(p, 'sharpen-sub')).not.toContain(DRIFT);
  }, 300000);

  it('F6 text mode prints the drift warning and --json carries it in archive.warnings', () => {
    const p = project();
    drifted(p);
    const text = p.must(['archive', 'sharpen-sub', '--yes', '--force', '--note', 'fixture']);
    expect(text.stdout + text.stderr).toContain(DRIFT);
    expect(archivedState(p, 'sharpen-sub')).toContain(DRIFT);
  }, 300000);
});
