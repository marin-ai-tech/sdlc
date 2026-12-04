import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deliveryFindings, type DeliveryHistory } from '../src/core/health/delivery.js';
import { DEFAULT_HEALTH } from '../src/core/health/thresholds.js';
import { REPO_ROOT } from './helpers.js';

/**
 * OpenSpec change delivery-health-findings (epic E23): the backtest the epic's acceptance asks for. The fixture is
 * this repository's own delivery history (v* tags, archived changes with kind and archive time, commits on master
 * that name a change, the review rounds of the eight-round change of 2026-11) built from git and the project log.
 * Every finding must be raised on 2026-11-07, when releases had stopped, and stay silent on every day from
 * 2026-10-06 to 2026-10-18, when the project released several times a day.
 * Oracle: the dates in the fixture, read from git and the log, not from the code under test.
 */

const FIXTURE = path.join(REPO_ROOT, 'test/fixtures/delivery-history-2026.json');
const history = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as DeliveryHistory;
const IDS = ['delivery.release_cadence', 'delivery.release_blocked', 'delivery.review_converge', 'delivery.features'];

/** The ids raised at the end of a UTC day. */
function raisedOn(day: string): string[] {
  const now = Date.parse(`${day}T23:59:59.000Z`);
  return deliveryFindings(history, DEFAULT_HEALTH, now)
    .filter((draft) => draft.facts.length > 0)
    .map((draft) => draft.id)
    .sort();
}

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

describe('backtest on this repository', () => {
  it('H0 the fixture is the real history: releases, archived changes and the eight-round change', () => {
    expect(history.releases.length).toBeGreaterThan(60);
    expect(history.releases.some((r) => r.name === 'v0.30.1')).toBe(true);
    const b248 = history.changes.find((c) => c.id === 'a-write-through-a-literal-variable-meets-the-same-guards');
    expect(b248?.baseCommits?.length).toBeGreaterThan(30);
    expect(b248?.rounds?.map((r) => r.found)).toEqual([16, 10, 8, 6, 5, 3, 5, 4]);
  });

  it('H1 every finding is raised on 2026-11-07', () => {
    expect(raisedOn('2026-11-07')).toEqual([...IDS].sort());
  });

  it.each(days('2026-10-06', '2026-10-18'))('H2 negative: nothing is raised on %s', (day) => {
    expect(raisedOn(day)).toEqual([]);
  });

  it('H3 negative: after the 0.31.0 release cadence, blocked and converge are silent on 2026-11-10', () => {
    const raised = raisedOn('2026-11-10');
    for (const id of ['delivery.release_cadence', 'delivery.release_blocked', 'delivery.review_converge']) {
      expect(raised, id).not.toContain(id);
    }
  });

  it('H4 the cadence finding on 2026-11-07 names 0.30.1 and the change that waited for a release', () => {
    const now = Date.parse('2026-11-07T23:59:59.000Z');
    const draft = deliveryFindings(history, DEFAULT_HEALTH, now).find((d) => d.id === 'delivery.release_cadence')!;
    expect(draft.params).toMatchObject({ last: 'v0.30.1' });
    expect(JSON.stringify(draft.facts)).toContain('development-on-the-server-git-tests-and-release-builds');
  });
});
