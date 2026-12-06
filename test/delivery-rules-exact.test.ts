import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B367 (review of delivery-rules-in-agent-files after 0.37.0, F1-F7, D94-D100): the delivery rules agents get must
 * be exact. The guard against granting a person's decision missed hedged and imperative grants ("Use the lite track
 * for the rest."); the section wrote `sdlc` where the template uses `{{cli}}`; the budget command lacked the required
 * `--reason`; `next --json` without `--change` often carries no `pace`; a default budget is advice, not a stop; a
 * person sets the track and merges; and adopt asked agents to offer a section they had no copy of.
 */

const asset = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const TEMPLATE = 'assets/project/ai-ready/AGENTS.md';
const WORKFLOWS = ['review', 'build', 'plan', 'release', '_contract', 'adopt'].map((n) => `assets/workflows/${n}.md`);

/** The text of a `## <title>` section, up to the next second-level heading. */
function section(text: string, title: string): string {
  const start = text.indexOf(`## ${title}`);
  if (start < 0) return '';
  const rest = text.slice(start + title.length + 3);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

const DECISION = String.raw`(approve|apply|run \S*\s*config apply|run \S*\s*approve|extend the budget|raise the budget|` +
  String.raw`skip (a|the) gate|choose the track|set the track|use the lite track|start another round|unlock|merge)`;
/** An imperative or a may/can/should sentence that hands one of a person's decisions to the reader or agent. */
const IMPERATIVE = new RegExp(String.raw`^\s*(\W*\s*)?(at the budget,?\s*)?${DECISION}\b`, 'i');
const PERMISSION = new RegExp(String.raw`\b(agents?|you)\b[^.;]*\b(may|can|should|must)\b\s+${DECISION}\b`, 'i');
/** A negation or a person as the subject governs the grant only when it comes before the decision verb. */
const GOVERNED = new RegExp(String.raw`\b(never|not|cannot|no agent|only a person|a person|the person)\b[^.;]*${DECISION}\b`,
  'i');

function grants(text: string): string[] {
  const sentences = text.replace(/`[^`]*`/g, 'CODE').split(/(?<=[.!?])\s+|\n\s*[-*\d.]+\s+/);
  return sentences.filter((s) => (IMPERATIVE.test(s) || PERMISSION.test(s)) && !GOVERNED.test(s));
}

describe('B367: the delivery rules agents get are exact', () => {
  it('B367.1 the grant check flags hedged and imperative grants and passes person-owned wording', () => {
    for (const bad of [
      "Agents may approve the gate when the person's budget is spent.",
      'At the budget, run sdlc config apply yourself.',
      'Use the lite track for the rest.',
    ]) expect(grants(bad), bad).toEqual([bad]);
    for (const good of [
      'A person sets the lite track; the full track is the default.',
      'Agents never approve a gate.',
      'A person merges it after the review gate.',
    ]) expect(grants(good), good).toEqual([]);
  });

  it('B367.2 the section and the workflows grant no person-only decision', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).not.toBe('');
    expect(grants(body), 'AGENTS.md How we deliver').toEqual([]);
    for (const rel of WORKFLOWS) expect(grants(asset(rel)), rel).toEqual([]);
  });

  it('B367.3 the section names commands with the {{cli}} prefix and full options', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).toContain('{{cli}}');
    expect(body).not.toMatch(/`sdlc /);
    for (const text of [body, asset('assets/workflows/review.md')]) {
      const propose = text.split('\n').filter((line) => line.includes('config propose --set loops.review_rounds'));
      expect(propose.length).toBeGreaterThan(0);
      for (const line of propose) expect(line).toContain('--reason');
    }
  });

  it('B367.4 the section says where pace is read for one change, that a default budget is advice, who merges', () => {
    const body = section(asset(TEMPLATE), 'How we deliver');
    expect(body).toMatch(/next --change <id> --json/);
    expect(body).toMatch(/status --json/);
    expect(body).toMatch(/source[^.]*`?default`?[^.]*advice|advice[^.]*`?default`?/i);
    expect(body).toMatch(/person (sets|chooses) the (lite )?track/i);
    expect(body).toMatch(/person merges/i);
  });

  it('B367.5 adopt gives the exact section text for an AGENTS.md without it, with the project cli prefix', () => {
    const root = tempDir('sdlc-delivery-adopt-');
    const env = humanEnv(tempDir('sdlc-home-'));
    initGitRepo(root);
    git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
    const init = runCli(['init', '--tools', 'claude', '--json'], root, env);
    expect(init.code, init.stdout + init.stderr).toBe(0);
    const agents = path.join(root, 'AGENTS.md');
    if (fs.existsSync(agents)) write(agents, section(read(agents), '__none__') || '# Agents\n\nProject notes.\n');
    const r = runCli(['adopt', '--json'], root, env);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('## How we deliver');
    expect(r.stdout).not.toContain('{{cli}}');
  }, 240000);
});
