import { describe, expect, it } from 'vitest';
import { deliveryFindings, type DeliveryHistory } from '../src/core/health/delivery.js';
import { renderFinding, type FindingDraft } from '../src/core/health/model.js';
import { DEFAULT_HEALTH, parseHealth } from '../src/core/health/thresholds.js';

/**
 * OpenSpec change delivery-health-findings (epic E23): four health findings about delivery, computed as a pure
 * function of a delivery history at a time `now`. Each finding only signals and names the person's decision.
 * Oracles: the acceptance criteria of the epic's items (the owner's numbers: a median gap under a day and a last
 * release four days old; three days of commits on master; the eight rounds 16, 10, 8, 6, 5, 3, 5, 4; eight days of
 * security and process work), written here as hand-made histories.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

function empty(): DeliveryHistory {
  return { releases: [], changes: [], ready: [] };
}

function find(history: DeliveryHistory, id: string, now = NOW, thresholds = DEFAULT_HEALTH): FindingDraft {
  const all = deliveryFindings(history, thresholds, now);
  const found = all.find((draft) => draft.id === id);
  expect(found, `${id} missing from ${all.map((d) => d.id).join(', ')}`).toBeDefined();
  expect(found!.area).toBe('delivery');
  return found!;
}

const raised = (draft: FindingDraft) => draft.facts.length > 0;
const english = (draft: FindingDraft) => renderFinding(draft, 'en');
const text = (draft: FindingDraft) => {
  const f = english(draft);
  return [f.title, ...f.facts, f.recommendation].join('\n');
};

/** Releases every six hours from `fromDays` to `toDays` ago. */
function frequentReleases(fromDays: number, toDays: number): DeliveryHistory['releases'] {
  const out: DeliveryHistory['releases'] = [];
  let n = 0;
  for (let d = fromDays; d >= toDays; d -= 0.25) out.push({ name: `v0.1.${n++}`, at: ago(d) });
  return out;
}

describe('the four findings exist in the delivery area', () => {
  it('Z1 an empty history gives the four findings, none raised', () => {
    const all = deliveryFindings(empty(), DEFAULT_HEALTH, NOW);
    expect(all.map((d) => d.id).sort()).toEqual([
      'delivery.features', 'delivery.release_blocked', 'delivery.release_cadence', 'delivery.review_converge',
    ]);
    for (const draft of all) {
      expect(draft.area).toBe('delivery');
      expect(draft.facts).toEqual([]);
    }
  });

  it('Z2 the defaults of the six thresholds', () => {
    expect(DEFAULT_HEALTH).toMatchObject({
      releaseGapDays: 3, releaseGapFactor: 2, blockedDays: 2, convergeRounds: 3, convergeFindings: 3,
      featureGapDays: 5,
    });
  });

  it('Z3 the thresholds are health.* keys; a bad value is refused', () => {
    const parsed = parseHealth({ release_gap_days: 5, converge_rounds: 4, feature_gap_days: 7 }, 'health');
    expect(parsed).toMatchObject({ releaseGapDays: 5, convergeRounds: 4, featureGapDays: 7 });
    expect(() => parseHealth({ converge_rounds: 0 }, 'health')).toThrow();
    expect(() => parseHealth({ release_gap_factor: -1 }, 'health')).toThrow();
    expect(() => parseHealth({ blocked_days: 'two' }, 'health')).toThrow();
  });
});

describe('release cadence', () => {
  function slowed(): DeliveryHistory {
    const h = empty();
    h.releases = frequentReleases(14, 4);
    h.changes = [
      { id: 'add-export', kind: 'feature', created: ago(6), archived: ago(3) },
      { id: 'fix-login', kind: 'bugfix', created: ago(5), archived: ago(1) },
      { id: 'old-work', kind: 'feature', created: ago(9), archived: ago(8) },
    ];
    return h;
  }

  it('C1 a last release four days old against a median under a day, with changes waiting', () => {
    const draft = find(slowed(), 'delivery.release_cadence');
    expect(raised(draft)).toBe(true);
    expect(draft.level).toBe('warn');
    expect(draft.params).toMatchObject({ last: 'v0.1.40', waiting: 2 });
    expect(Number(draft.params!.days)).toBeGreaterThanOrEqual(3.9);
    expect(Number(draft.params!.median)).toBeLessThan(1);
    const all = text(draft);
    expect(all).toContain('add-export');
    expect(all).toContain('fix-login');
    expect(all).not.toContain('old-work');
    expect(english(draft).recommendation).toMatch(/sdlc /);
  });

  it('C2 negative: no release yet', () => {
    const h = slowed();
    h.releases = [];
    expect(raised(find(h, 'delivery.release_cadence'))).toBe(false);
  });

  it('C3 negative: no accepted change waits for a release', () => {
    const h = slowed();
    h.changes = h.changes.filter((c) => c.id === 'old-work');
    expect(raised(find(h, 'delivery.release_cadence'))).toBe(false);
  });

  it('C4 negative: a weekly project two days after its release is on pace', () => {
    const h = empty();
    h.releases = [23, 16, 9, 2].map((d, i) => ({ name: `v${i}`, at: ago(d) }));
    h.changes = [{ id: 'small', kind: 'bugfix', created: ago(2), archived: ago(1) }];
    expect(raised(find(h, 'delivery.release_cadence'))).toBe(false);
  });

  it('C5 a weekly project is judged by its own median: 16 days since the release is slow, 11 is not', () => {
    const h = empty();
    h.releases = [27, 20, 13, 6].map((d, i) => ({ name: `w${i}`, at: ago(d) }));
    h.changes = [{ id: 'waiting', kind: 'feature', created: ago(12), archived: ago(5) }];
    expect(raised(find(h, 'delivery.release_cadence'))).toBe(false);
    expect(raised(find(h, 'delivery.release_cadence', NOW + 5 * DAY))).toBe(false);
    expect(raised(find(h, 'delivery.release_cadence', NOW + 10 * DAY))).toBe(true);
  });

  it('C6 events after now are ignored', () => {
    const h = slowed();
    h.releases.push({ name: 'v9.9.9', at: ago(-1) });
    expect(raised(find(h, 'delivery.release_cadence'))).toBe(true);
  });
});

describe('release blocked by an unfinished change', () => {
  function blocked(): DeliveryHistory {
    const h = empty();
    h.releases = [{ name: 'v1.0.0', at: ago(5) }];
    h.changes = [{
      id: 'risky-guard', kind: 'bugfix', risk: 'high', created: ago(4),
      baseCommits: [ago(3), ago(2), ago(0.5)],
      rounds: [{ at: ago(2.5), found: 9 }, { at: ago(1), found: 6 }],
    }];
    h.ready = [{ id: 'B900', title: 'Export to CSV', kind: 'feature', since: ago(10) }];
    return h;
  }

  it('B1 three days of commits on the base branch, no release since: named with age and rounds', () => {
    const draft = find(blocked(), 'delivery.release_blocked');
    expect(raised(draft)).toBe(true);
    const all = text(draft);
    expect(all).toContain('risky-guard');
    const fact = JSON.stringify(draft.facts);
    expect(fact).toMatch(/"rounds":2/);
    expect(fact).toMatch(/"days":3\b/);
    const rec = english(draft).recommendation;
    expect(rec).toMatch(/branch/i);
    expect(rec).toMatch(/ship with named limits/i);
    expect(rec).toMatch(/revert/i);
  });

  it('B2 negative: a change that lives on its own branch', () => {
    const h = blocked();
    delete h.changes[0].baseCommits;
    expect(raised(find(h, 'delivery.release_blocked'))).toBe(false);
  });

  it('B3 negative: an archived change', () => {
    const h = blocked();
    h.changes[0].archived = ago(0.2);
    expect(raised(find(h, 'delivery.release_blocked'))).toBe(false);
  });

  it('B4 negative: a release after its first commit on the base branch', () => {
    const h = blocked();
    h.releases.push({ name: 'v1.1.0', at: ago(1) });
    expect(raised(find(h, 'delivery.release_blocked'))).toBe(false);
  });

  it('B5 negative: one day on the base branch is under the threshold', () => {
    const h = blocked();
    h.changes[0].baseCommits = [ago(1)];
    expect(raised(find(h, 'delivery.release_blocked'))).toBe(false);
  });

  it('B6 negative: nothing waits (no archived change, no ready item)', () => {
    const h = blocked();
    h.ready = [];
    expect(raised(find(h, 'delivery.release_blocked'))).toBe(false);
  });
});

describe('review that does not converge', () => {
  const SHAPE = [16, 10, 8, 6, 5, 3, 5, 4];
  function review(found: number[]): DeliveryHistory {
    const h = empty();
    h.changes = [{
      id: 'many-rounds', kind: 'bugfix', risk: 'high', created: ago(6),
      rounds: found.map((n, i) => ({ at: ago(5 - i * 0.5), found: n })),
    }];
    return h;
  }

  it('R1 the eight-round shape is raised from round 3, not at round 2', () => {
    expect(raised(find(review(SHAPE.slice(0, 2)), 'delivery.review_converge'))).toBe(false);
    for (let n = 3; n <= SHAPE.length; n += 1) {
      const draft = find(review(SHAPE.slice(0, n)), 'delivery.review_converge');
      expect(raised(draft), `round ${n}`).toBe(true);
    }
    const draft = find(review(SHAPE.slice(0, 3)), 'delivery.review_converge');
    const all = text(draft);
    expect(all).toContain('many-rounds');
    expect(all).toMatch(/16, 10, 8/);
    const rec = english(draft).recommendation;
    expect(rec).toMatch(/ship with named limits/i);
    expect(rec).toMatch(/revert/i);
    expect(rec).toMatch(/split the root cause/i);
  });

  it('R2 negative: two rounds with falling findings', () => {
    expect(raised(find(review([7, 2]), 'delivery.review_converge'))).toBe(false);
  });

  it('R3 negative: three rounds that converge (10, 3, 1)', () => {
    expect(raised(find(review([10, 3, 1]), 'delivery.review_converge'))).toBe(false);
  });

  it('R4 negative: an archived change is not reported', () => {
    const h = review(SHAPE);
    h.changes[0].archived = ago(0.1);
    expect(raised(find(h, 'delivery.review_converge'))).toBe(false);
  });

  it('R5 rounds after now are not counted', () => {
    const h = review(SHAPE);
    const third = Date.parse(h.changes[0].rounds![2].at);
    expect(raised(find(h, 'delivery.review_converge', third - 1000))).toBe(false);
    expect(raised(find(h, 'delivery.review_converge', third + 1000))).toBe(true);
  });
});

describe('process work crowding out features', () => {
  function crowded(): DeliveryHistory {
    const h = empty();
    h.changes = [
      { id: 'guard-1', kind: 'security', created: ago(9), archived: ago(7.5) },
      { id: 'guard-2', kind: 'security', created: ago(6), archived: ago(4) },
      { id: 'server-runs', kind: 'chore', created: ago(4), archived: ago(2) },
      { id: 'old-feature', kind: 'feature', created: ago(12), archived: ago(8.5) },
    ];
    h.ready = [
      { id: 'B901', title: 'Search by tag', kind: 'feature', since: ago(3) },
      { id: 'B900', title: 'Export to CSV', kind: 'feature', since: ago(6) },
      { id: 'B902', title: 'Fix a typo', kind: 'bugfix', since: ago(10) },
    ];
    return h;
  }

  it('F1 eight days of security and process work with two ready features: the older one is named', () => {
    const draft = find(crowded(), 'delivery.features');
    expect(raised(draft)).toBe(true);
    expect(draft.params).toMatchObject({ item: 'B900' });
    const all = text(draft);
    expect(all).toContain('B900');
    expect(all).toMatch(/security/);
    expect(all).toMatch(/chore/);
    expect(all).not.toContain('B902');
    expect(english(draft).recommendation).toMatch(/sdlc backlog/);
  });

  it('F2 negative: a feature delivered inside the window', () => {
    const h = crowded();
    h.changes.push({ id: 'new-feature', kind: 'feature', created: ago(3), archived: ago(1) });
    expect(raised(find(h, 'delivery.features'))).toBe(false);
  });

  it('F3 negative: no ready feature item', () => {
    const h = crowded();
    h.ready = h.ready.filter((item) => item.kind !== 'feature');
    expect(raised(find(h, 'delivery.features'))).toBe(false);
  });

  it('F4 negative: nothing delivered at all in the window is not this finding', () => {
    const h = crowded();
    h.changes = h.changes.filter((c) => c.id === 'old-feature');
    expect(raised(find(h, 'delivery.features'))).toBe(false);
  });
});
