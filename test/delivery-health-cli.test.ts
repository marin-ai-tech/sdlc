import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { git, humanEnv, initGitRepo, runCli, tempDir, write } from './helpers.js';

/**
 * OpenSpec change delivery-health-findings (epic E23): `sdlc health --json` reads the delivery history of a real
 * project (release tags, archived changes and their archive time, commits on the base branch that name a change,
 * review rounds in the log, ready backlog items) and reports the delivery findings in the `delivery` area.
 * Oracles: tags and commits made here with known dates, log entries written by hand in the shape `review check`
 * writes them, an archived change written by hand with its `change.archived` history entry.
 */

const SLOW = 240000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Json = Record<string, any>;

function project() {
  const root = tempDir('sdlc-delivery-');
  const env = humanEnv(tempDir('sdlc-home-'));
  initGitRepo(root);
  write(path.join(root, 'src/a.js'), 'export const a = 1;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  const cli = (args: string[]) => runCli(args, root, env);
  const ok = (args: string[]) => {
    const r = cli(args);
    expect(r.code, `${args.join(' ')}: ${r.stdout}${r.stderr}`).toBe(0);
    return r;
  };
  ok(['init', '--tools', 'none', '--json']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'sdlc init']);
  const dated = (args: string[], daysAgo: number) => {
    const when = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
    const r = spawnSync('git', args, {
      cwd: root, encoding: 'utf-8', env: { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when },
    });
    expect(r.status, r.stderr).toBe(0);
  };
  const tag = (name: string, daysAgo: number) => dated(['tag', '-a', name, '-m', name], daysAgo);
  const commit = (file: string, change: string, daysAgo: number) => {
    write(path.join(root, file), `// ${change} ${daysAgo}\n`);
    git(root, ['add', '--', file]);
    dated(['commit', '-q', '-m', `work on ${change}`, '-m', `SDLC-Change: ${change}`], daysAgo);
  };
  const logFile = path.join(root, 'openspec/.sdlc/log.jsonl');
  let serial = 0;
  /** Review rounds whose finding totals are `totals`, in the shape `sdlc review check` logs them. */
  const rounds = (change: string, totals: number[]) => {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    totals.forEach((total, i) => {
      serial += 1;
      const ts = new Date(Date.now() - (totals.length - i) * 0.2 * DAY_MS).toISOString();
      const round = { n: i + 1, fingerprint: `git-tree:r${serial}`, review: serial.toString(16).padStart(64, '0'),
        counts: { total, open: total, blocking: 1, open_by_severity: { important: total } } };
      const entry = { ts, event: 'review.round', change, round, sdlc: '0.36.0', license: 'community' };
      fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    });
  };
  const archived = (id: string, kind: string, daysAgo: number) => {
    const at = new Date(Date.now() - daysAgo * DAY_MS).toISOString();
    const dir = path.join(root, `openspec/changes/archive/${at.slice(0, 10)}-${id}`);
    const state = [
      'version: 1', `kind: ${kind}`, 'risk: low', 'track: lite', `created: ${at}`, 'gates: {}', 'history:',
      `  - at: ${at}`, '    event: change.archived', '    by: Pat Owner <pat@example.com>', '',
    ].join('\n');
    write(path.join(dir, '.sdlc.yaml'), state);
    write(path.join(dir, 'proposal.md'), '# x\n');
  };
  const readyFeature = (title: string) => {
    const r = ok(['backlog', 'add', title, '--kind', 'feature', '--outcome', 'It works', '--accept', 'Tested',
      '--json']);
    return JSON.parse(r.stdout).id ?? JSON.parse(r.stdout).item?.id;
  };
  const health = () => ok(['health', '--json']).json<Json>();
  const finding = (report: Json, id: string) => (report.findings as Json[]).find((f) => f.id === id);
  return { root, ok, tag, commit, rounds, archived, readyFeature, health, finding };
}

describe('sdlc health reads the delivery history', () => {
  it('I1 a slowed release cadence and process work crowding out a ready feature', () => {
    const p = project();
    for (let i = 0; i < 8; i += 1) p.tag(`v0.1.${i}`, 9 - i * 0.25);
    p.tag('v0.2.0', 4.5);
    p.archived('harden-input', 'security', 2);
    p.archived('server-runs', 'chore', 1);
    const item = p.readyFeature('Export to CSV');
    const report = p.health();
    const cadence = p.finding(report, 'delivery.release_cadence');
    expect(cadence, JSON.stringify(report.findings.map((f: Json) => f.id))).toBeDefined();
    expect(cadence.area).toBe('delivery');
    expect(cadence.params).toMatchObject({ last: 'v0.2.0', waiting: 2 });
    expect(cadence.facts.join('\n')).toContain('harden-input');
    const features = p.finding(report, 'delivery.features');
    expect(features).toBeDefined();
    expect(features.params).toMatchObject({ item });
    expect(features.facts.join('\n') + features.title).toMatch(/security|chore/);
  }, SLOW);

  it('I2 a risky change three days on the base branch with rounds that do not converge', () => {
    const p = project();
    p.tag('v1.0.0', 6);
    p.ok(['new', 'risky', '--kind', 'bugfix', '--risk', 'high', '--json']);
    p.commit('src/b.js', 'risky', 3);
    p.commit('src/c.js', 'risky', 1);
    p.rounds('risky', [6, 12, 17]);
    p.readyFeature('Export to CSV');
    const report = p.health();
    const blocked = p.finding(report, 'delivery.release_blocked');
    expect(blocked, JSON.stringify(report.findings.map((f: Json) => f.id))).toBeDefined();
    expect(blocked.facts.join('\n')).toContain('risky');
    expect(blocked.recommendation).toMatch(/revert/i);
    const converge = p.finding(report, 'delivery.review_converge');
    expect(converge).toBeDefined();
    expect(converge.facts.join('\n')).toMatch(/6, 6, 5/);
  }, SLOW);

  it('I3 negative: the same change on its own branch is not blocking the release', () => {
    const p = project();
    p.tag('v1.0.0', 6);
    p.ok(['new', 'risky', '--kind', 'bugfix', '--risk', 'high', '--json']);
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'change folder']);
    const base = spawnSync('git', ['branch', '--show-current'], { cwd: p.root, encoding: 'utf-8' }).stdout.trim();
    git(p.root, ['switch', '-q', '-c', 'change/risky']);
    p.commit('src/b.js', 'risky', 3);
    git(p.root, ['switch', '-q', base]);
    p.readyFeature('Export to CSV');
    const report = p.health();
    expect(p.finding(report, 'delivery.release_blocked')).toBeUndefined();
  }, SLOW);

  it('I4 negative: a project releasing on pace with nothing waiting has no delivery finding', () => {
    const p = project();
    for (let i = 0; i < 5; i += 1) p.tag(`v0.1.${i}`, 4 - i * 0.9);
    p.archived('small-fix', 'bugfix', 1);
    p.tag('v0.2.0', 0.5);
    const report = p.health();
    const ids = (report.findings as Json[]).map((f) => f.id);
    expect(ids.filter((id) => id.startsWith('delivery.'))).toEqual([]);
  }, SLOW);

  it('I5 the delivery thresholds are health settings', () => {
    const p = project();
    const r = p.ok(['config', 'propose', '--set', 'health.feature_gap_days=7', '--reason', 'slower', '--json']);
    expect(r.code).toBe(0);
    const bad = runCli(['config', 'propose', '--set', 'health.converge_rounds=0', '--reason', 'x', '--json'], p.root,
      humanEnv(tempDir('sdlc-home-')));
    expect(bad.code).not.toBe(0);
    expect(bad.stdout).toContain('converge_rounds');
  }, SLOW);
});
