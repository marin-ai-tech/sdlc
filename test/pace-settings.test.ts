import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * OpenSpec change pace-settings-agents-read (epic E23). An optional top-level `pace:` block of sdlc.yaml holds the
 * numbers behind the delivery rules (items in progress at once, release cadence in days, which tags are releases);
 * the review round budget stays `loops.review_rounds`. `next --json` and `status --json` show each value with what
 * the change at hand used; without settings the defaults are advice only (owner, 2026-12-03).
 * Oracles: the owner's delivery rules of 2026-11-08 (two follow-up rounds = 3 rounds, three items, three days), the
 * loop-budget contract (soft parse, doctor per key, an agent cannot apply), tags made here with known dates.
 */

const SLOW = 240000;
const AGENT = { QWEN_CODE: '1' };
const DAY_MS = 24 * 60 * 60 * 1000;

type Json = Record<string, any>;

function project(changes: string[] = ['demo']) {
  const root = tempDir('sdlc-pace-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  write(path.join(root, 'src/a.js'), 'export const a = 1;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}, input?: string) =>
    runCli(args, root, { ...env, ...extra }, input);
  const ok = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = cli(args, extra);
    expect(r.code, `${args.join(' ')}: ${r.stdout}${r.stderr}`).toBe(0);
    return r;
  };
  ok(['init', '--tools', 'none', '--json']);
  for (const change of changes) ok(['new', change, '--json']);
  const configFile = path.join(root, 'openspec/sdlc.yaml');
  const setBlock = (name: string, value: unknown) => {
    const config = parse(read(configFile));
    if (value === undefined) delete config[name];
    else config[name] = value;
    write(configFile, stringify(config));
  };
  const logFile = path.join(root, 'openspec/.sdlc/log.jsonl');
  let serial = 0;
  const rounds = (change: string, count: number) => {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    for (let i = 0; i < count; i += 1) {
      serial += 1;
      const round = { n: i + 1, fingerprint: `git-tree:r${serial}`, review: serial.toString(16).padStart(64, '0'),
        counts: { total: 1, open: 1, blocking: 1, open_by_severity: { important: 1 } } };
      // A log entry without `license` is not read as one (the loop-budget reader skips it).
      const entry = { ts: new Date().toISOString(), event: 'review.round', change, round, sdlc: '0.36.0',
        license: 'community' };
      fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    }
  };
  /** An annotated tag whose creator date is `daysAgo` days back. */
  const tag = (name: string, daysAgo: number) => {
    const when = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
    const r = spawnSync('git', ['tag', '-a', name, '-m', name], {
      cwd: root, encoding: 'utf-8', env: { ...process.env, GIT_COMMITTER_DATE: when },
    });
    expect(r.status, r.stderr).toBe(0);
  };
  const nextJson = (change?: string) =>
    ok(['next', ...(change ? ['--change', change] : []), '--json']).json<Json>();
  return { root, cli, ok, setBlock, rounds, tag, nextJson, configFile };
}

/** A hand-written archived change; `releaseAt` adds an approval of its release gate. */
function archived(root: string, name: string, releaseAt?: string): void {
  const gates = releaseAt
    ? ['gates:', '  release:', '    approvals:', '      - role: release-manager',
      '        by: Pat Owner <pat@example.com>', `        at: ${releaseAt}`]
    : ['gates: {}'];
  const state = ['version: 1', 'kind: feature', 'risk: low', 'track: lite', 'created: 2026-11-01T00:00:00.000Z',
    ...gates, 'history: []', ''].join('\n');
  write(path.join(root, `openspec/changes/archive/2026-11-30-${name}/.sdlc.yaml`), state);
  write(path.join(root, `openspec/changes/archive/2026-11-30-${name}/proposal.md`), '# x\n');
}

describe('pace in next and status', () => {
  it('N1 defaults without settings: 3 rounds, 3 items, 3 days, no release yet', () => {
    const p = project();
    p.rounds('demo', 1);
    const next = p.nextJson('demo');
    expect(next.pace, JSON.stringify(next)).toBeDefined();
    expect(next.pace.review_rounds).toEqual({ budget: 3, used: 1, source: 'default' });
    expect(next.pace.parallel_items).toEqual({ limit: 3, in_progress: 1, source: 'default' });
    expect(next.pace.release).toMatchObject({ days: 3, last: null, last_at: null, since_days: null, source: 'default' });
  }, SLOW);

  it('N2 values from settings, the last matching tag and the days since it', () => {
    const p = project(['demo', 'other']);
    p.setBlock('loops', { review_rounds: 5 });
    p.setBlock('pace', { parallel_items: 2, release_days: 7 });
    p.tag('v0.9.0', 6);
    p.tag('v1.0.0', 2);
    p.tag('nightly-5', 1);
    p.rounds('demo', 2);
    const pace = p.nextJson('demo').pace;
    expect(pace.review_rounds).toEqual({ budget: 5, used: 2, source: 'settings' });
    expect(pace.parallel_items).toEqual({ limit: 2, in_progress: 2, source: 'settings' });
    expect(pace.release).toMatchObject({ days: 7, last: 'v1.0.0', source: 'settings' });
    expect(pace.release.since_days).toBeGreaterThan(1.9);
    expect(pace.release.since_days).toBeLessThan(2.1);
    expect(Date.parse(pace.release.last_at)).toBeGreaterThan(Date.now() - 2.1 * DAY_MS);
  }, SLOW);

  it('N3 release_tags chooses which tags are releases', () => {
    const p = project();
    p.setBlock('pace', { release_tags: 'release-*' });
    p.tag('v2.0.0', 1);
    p.tag('release-7', 3);
    const release = p.nextJson('demo').pace.release;
    expect(release.last).toBe('release-7');
    expect(release.days).toBe(3);
    expect(release.source).toBe('default');
  }, SLOW);

  it('N4 status --json carries the same pace, and status text shows it on one line', () => {
    const p = project();
    p.rounds('demo', 2);
    p.tag('v1.0.0', 1);
    const next = p.nextJson('demo');
    const status = p.ok(['status', '--change', 'demo', '--json']).json<Json>();
    expect(status.pace).toEqual(next.pace);
    const text = p.ok(['status', '--change', 'demo']).stdout;
    const line = text.split('\n').find((l) => /pace/i.test(l));
    expect(line, text).toBeDefined();
    expect(line).toMatch(/2\s*\/\s*3/);
    expect(line).toContain('v1.0.0');
  }, SLOW);

  it('N5 next without a change at hand (a ready backlog item): pace with used null', () => {
    const p = project([]);
    p.ok(['backlog', 'add', 'A small feature', '--outcome', 'It works', '--accept', 'It is tested', '--json']);
    const next = p.nextJson();
    expect(next.change).toBeNull();
    expect(next.pace.review_rounds).toEqual({ budget: 3, used: null, source: 'default' });
    expect(next.pace.parallel_items.in_progress).toBe(0);
  }, SLOW);
});

describe('advisory defaults', () => {
  it('A1 negative: three rounds without loops.review_rounds keep the agent step', () => {
    const p = project();
    p.rounds('demo', 3);
    const next = p.nextJson('demo');
    expect(next.next.actor).toBe('agent');
    expect(next.next.action).not.toBe('loop-budget');
    expect(next.pace.review_rounds).toEqual({ budget: 3, used: 3, source: 'default' });
  }, SLOW);

  it('A2 the loop-budget step still fires when a person set the budget', () => {
    const p = project();
    p.setBlock('loops', { review_rounds: 3 });
    p.rounds('demo', 3);
    const next = p.nextJson('demo');
    expect(next.next).toMatchObject({ actor: 'human', action: 'loop-budget' });
    expect(next.pace.review_rounds).toEqual({ budget: 3, used: 3, source: 'settings' });
  }, SLOW);
});

describe('releases from approved release gates', () => {
  it('R1 an archived change with an approved release gate is a release when there is no tag', () => {
    const p = project();
    archived(p.root, 'shipped', new Date(Date.now() - 1.5 * DAY_MS).toISOString());
    const release = p.nextJson('demo').pace.release;
    expect(release.last).toBe('shipped');
    expect(release.since_days).toBeGreaterThan(1.4);
    expect(release.since_days).toBeLessThan(1.6);
  }, SLOW);

  it('R2 negative: an archived change without a release approval is not a release', () => {
    const p = project();
    archived(p.root, 'unreleased');
    expect(p.nextJson('demo').pace.release.last).toBeNull();
  }, SLOW);

  it('R3 the newer of a tag and a release approval is the last release', () => {
    const p = project();
    p.tag('v1.0.0', 4);
    archived(p.root, 'shipped', new Date(Date.now() - 1 * DAY_MS).toISOString());
    expect(p.nextJson('demo').pace.release.last).toBe('shipped');
  }, SLOW);
});

describe('pace changes only through a person', () => {
  it('C1 an invalid value never fails a command: defaults, a warning, doctor names every bad key', () => {
    const p = project();
    p.setBlock('pace', { parallel_items: 0, release_days: 'soon', speed: 2 });
    const next = p.nextJson('demo');
    expect(next.pace.parallel_items).toMatchObject({ limit: 3, source: 'default' });
    expect(next.pace.release).toMatchObject({ days: 3, source: 'default' });
    expect(JSON.stringify(next.warnings)).toContain('pace.parallel_items');
    const doctor = p.cli(['doctor', '--json']);
    const checks = (doctor.json<Json>().checks ?? []) as Json[];
    for (const key of ['pace.parallel_items', 'pace.release_days', 'pace.speed']) {
      const found = checks.filter((c) => JSON.stringify(c).includes(key));
      expect(found.length, `${key}: ${doctor.stdout}`).toBeGreaterThan(0);
      expect(found.every((c) => c.status === 'error')).toBe(true);
    }
    expect(p.cli(['status', '--change', 'demo']).code).toBe(0);
  }, SLOW);

  it('C2 negative: a valid pace block gives no doctor error and no warning', () => {
    const p = project();
    p.setBlock('pace', { parallel_items: 2, release_days: 5, release_tags: 'v*' });
    const next = p.nextJson('demo');
    expect(JSON.stringify(next.warnings ?? [])).not.toContain('pace.');
    const checks = (p.cli(['doctor', '--json']).json<Json>().checks ?? []) as Json[];
    expect(JSON.stringify(checks.filter((c) => c.status === 'error'))).not.toContain('pace.');
  }, SLOW);

  it('C3 a proposal sets pace; raising it weakens; an agent cannot apply', () => {
    const p = project();
    const propose = (set: string) => {
      const r = p.cli(['config', 'propose', '--set', set, '--reason', 'pace', '--json'], AGENT);
      expect(r.code, r.stdout + r.stderr).toBe(0);
      return r.json<{ id: string }>().id;
    };
    const first = propose('pace.parallel_items=2');
    p.ok(['config', 'apply', first, '--json']);
    expect(parse(read(p.configFile)).pace).toEqual({ parallel_items: 2 });
    for (const set of ['pace.parallel_items=4', 'pace.release_days=9']) {
      const raise = propose(set);
      const shown = p.ok(['config', 'show', raise, '--json']).json<{ warnings: string[]; weakens: boolean }>();
      expect(shown.weakens, set).toBe(true);
      expect(shown.warnings.join('\n')).toContain(set.split('=')[0]);
      expect(p.cli(['config', 'apply', raise], AGENT).code).not.toBe(0);
    }
    expect(parse(read(p.configFile)).pace).toEqual({ parallel_items: 2 });
  }, SLOW);

  it('C4 negative: lowering a value is not a weakening', () => {
    const p = project();
    const r = p.cli(['config', 'propose', '--set', 'pace.release_days=2', '--reason', 'faster', '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    const shown = p.ok(['config', 'show', r.json<{ id: string }>().id, '--json']).json<{ weakens: boolean }>();
    expect(shown.weakens).toBe(false);
  }, SLOW);

  it.each([
    ['pace.parallel_items=0', 'pace.parallel_items'],
    ['pace.release_days=soon', 'pace.release_days'],
    ['pace.speed=2', 'pace.speed'],
  ])('C5 negative: a proposal with %s is refused naming %s', (set, key) => {
    const p = project();
    const r = p.cli(['config', 'propose', '--set', set, '--reason', 'x', '--json'], AGENT);
    expect(r.code).not.toBe(0);
    expect(r.json<{ status: Json[] }>().status[0].code).toBe('invalid_config');
    expect(r.stdout).toContain(key);
  }, SLOW);
});
