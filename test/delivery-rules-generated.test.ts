import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * OpenSpec change delivery-rules-in-agent-files (epic E23). Every project sdlc sets up tells its agents how to keep
 * delivery moving: the full track only for sensitive zones and enforcement rules, a risky change on its own branch
 * until its review is approved, a budget of review rounds and then three choices for a person, stop when a class of
 * finding returns after two fixes, a release on the project's cadence, per-round acceptance as one command, and the
 * unstable-test rule. The numbers are never written into the text: agents read them from `sdlc next --json`
 * (`pace`), so a change of settings applies without regenerating a file. Nothing lets an agent approve, extend the
 * budget, skip a gate or choose the track.
 * Oracles: the owner's delivery rules of 2026-11-08 (this repository's CLAUDE.md, sections 1 and 6) and the
 * person-only commands of the harness contract.
 */

const asset = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const TEMPLATE = 'assets/project/ai-ready/AGENTS.md';
/** "one command" is a rule, not a setting; every other count must come from `pace`. */
const NUMBER_WORDS = /\b(two|three|four|five|six|seven|eight|nine|ten)\b/i;
const GRANT = new RegExp([
  '\\b(agents?|you)\\b[^.]*\\b(may|can|should|must)\\b[^.]*',
  '\\b(approve|extend the budget|raise the budget|skip (a|the) gate|choose the track|set the track|unlock)',
].join(''), 'i');

/** The text of a `## <title>` section, up to the next second-level heading. */
function section(text: string, title: string): string {
  const start = text.indexOf(`## ${title}`);
  if (start < 0) return '';
  const rest = text.slice(start + title.length + 3);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

/** Sentences that would hand a person's decision to an agent. */
function grantsAgent(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  return sentences.filter((s) => GRANT.test(s) && !/\b(never|not|cannot|only a person|person's)\b/i.test(s));
}

function deliveryRules(text: string): void {
  expect(text).toMatch(/full track/i);
  expect(text).toMatch(/lite track/i);
  expect(text).toMatch(/own branch/i);
  expect(text).toMatch(/review is approved/i);
  expect(text).toMatch(/ship with named limits/i);
  expect(text).toMatch(/revert/i);
  expect(text).toMatch(/split the root cause/i);
  expect(text).toMatch(/returns after two fixes|comes back after two fixes|returns after it was fixed twice/i);
  expect(text).toMatch(/cadence/i);
  expect(text).toMatch(/one (repeatable )?command/i);
  // B367 (D97, D99): the template writes the project's cli prefix and reads pace for one change.
  expect(text).toMatch(/(sdlc|\{\{cli\}\}) next --change <id> --json/);
  expect(text).toContain('pace');
}

describe('the AGENTS.md template carries the delivery rules', () => {
  it('T1 a "How we deliver" section states every rule', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body, 'no "## How we deliver" section').not.toBe('');
    deliveryRules(body);
  });

  it('T2 the unstable-test rule is part of the section', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).toContain('verify.unstable');
    expect(body).toMatch(/(sdlc|\{\{cli\}\}) verify --failed/);
  });

  it('T3 negative: the section writes no number of rounds, items or days; it points at next --json', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).not.toBe('');
    const prose = body.replace(/`[^`]*`/g, '');
    expect(prose).not.toMatch(/\b\d+\s*(rounds?|items?|days?|follow-ups?)\b/i);
    expect(prose.replace('after two fixes', '')).not.toMatch(NUMBER_WORDS);
  });

  it('T4 negative: the section lets no agent approve, extend the budget, skip a gate or pick the track', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).not.toBe('');
    expect(grantsAgent(body)).toEqual([]);
    expect(body).toMatch(/person/i);
  });
});

describe('the workflows carry the rules', () => {
  it('W1 review: the fix loop stops at the round budget and offers a person three choices with commands', () => {
    const text = asset('assets/workflows/review.md');
    expect(text).toContain('pace');
    expect(text).toMatch(/budget/i);
    expect(text).toMatch(/ship with named limits/i);
    expect(text).toMatch(/revert/i);
    expect(text).toMatch(/split the root cause/i);
    expect(text).toMatch(/never (start )?another round|no (further|other|new) round/i);
    expect(text).toContain('sdlc config propose --set loops.review_rounds');
    expect(text).toContain('sdlc backlog add');
  });

  it('W2 build and plan: a sensitive-zone change stays on its own branch until review is approved', () => {
    for (const rel of ['assets/workflows/build.md', 'assets/workflows/plan.md']) {
      const text = asset(rel);
      expect(text, rel).toMatch(/own branch/i);
      expect(text, rel).toMatch(/review is approved/i);
      expect(text, rel).toMatch(/sensitive zone/i);
    }
  });

  it('W3 release: the release follows the cadence from next --json', () => {
    const text = asset('assets/workflows/release.md');
    expect(text).toMatch(/cadence/i);
    expect(text).toContain('pace');
  });

  it('W4 the shared contract states the round budget and where its value is read', () => {
    const text = asset('assets/workflows/_contract.md');
    expect(text).toMatch(/review round/i);
    expect(text).toMatch(/budget/i);
    expect(text).toContain('sdlc next --json');
    expect(text).toContain('pace');
  });

  it('W5 adopt offers the section to a project whose AGENTS.md lacks it, keeping hand edits', () => {
    const text = asset('assets/workflows/adopt.md');
    expect(text).toContain('How we deliver');
    expect(text).toMatch(/(do not|never) (overwrite|replace)/i);
  });

  it.each([
    ['assets/workflows/review.md'], ['assets/workflows/build.md'], ['assets/workflows/plan.md'],
    ['assets/workflows/release.md'], ['assets/workflows/_contract.md'],
  ])('W6 negative: %s writes no fixed budget and grants an agent no person\'s decision', (rel) => {
    const text = asset(rel);
    expect(text).not.toMatch(/\b(two|2) follow-up rounds?\b/i);
    expect(text).not.toMatch(/\b(three|3) (items|changes) in progress\b/i);
    expect(text).not.toMatch(/\bevery (three|3) days\b/i);
    expect(grantsAgent(text)).toEqual([]);
  });
});

describe('projects get the rules', () => {
  function initProject(tools: string) {
    const root = tempDir('sdlc-delivery-rules-');
    initGitRepo(root);
    write(path.join(root, 'README.md'), '# demo\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'init']);
    const env = humanEnv(tempDir('sdlc-home-'));
    const r = runCli(['init', '--tools', tools, '--json'], root, env);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    return { root, env };
  }

  it('P1 init writes the section into a new AGENTS.md', () => {
    const { root } = initProject('none');
    const body = section(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), 'How we deliver');
    expect(body).not.toBe('');
    deliveryRules(body);
  }, 120000);

  it('P2 the generated review skill carries the round budget rule, and update regenerates an older one', () => {
    const { root, env } = initProject('claude');
    const skill = path.join(root, '.claude/skills/sdlc-review/SKILL.md');
    expect(fs.readFileSync(skill, 'utf8')).toMatch(/ship with named limits/i);
    // A skill an older sdlc generated and nobody edited: the manifest holds the hash of what is on disk. (A file a
    // person edited is kept by update, so writing new text without the manifest would test the wrong thing.)
    fs.writeFileSync(skill, '# stale\n');
    const manifestFile = path.join(root, 'openspec/.sdlc/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const hash = createHash('sha256').update('# stale\n').digest('hex');
    manifest.files['.claude/skills/sdlc-review/SKILL.md'].sha256 = hash;
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    const r = runCli(['update', '--json'], root, env);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(fs.readFileSync(skill, 'utf8')).toMatch(/ship with named limits/i);
  }, 120000);

  it('P3 negative: init keeps an AGENTS.md a person already wrote', () => {
    const root = tempDir('sdlc-delivery-rules-own-');
    initGitRepo(root);
    write(path.join(root, 'AGENTS.md'), '# Our own guide\n\nHand-written.\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', 'init']);
    const r = runCli(['init', '--tools', 'none', '--json'], root, humanEnv(tempDir('sdlc-home-')));
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('Hand-written.');
  }, 120000);
});
