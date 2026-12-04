import type { MessageRef } from '../i18n.js';
import type { FindingDraft } from './model.js';
import type { HealthThresholds } from './thresholds.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export interface DeliveryRelease {
  name: string;
  at: string;
}

export interface DeliveryRound {
  at: string;
  found: number;
}

export interface DeliveryChange {
  id: string;
  kind?: string;
  risk?: string;
  created?: string;
  archived?: string;
  baseCommits?: string[];
  rounds?: DeliveryRound[];
}

export interface DeliveryItem {
  id: string;
  title: string;
  kind?: string;
  since?: string;
}

export interface DeliveryHistory {
  releases: DeliveryRelease[];
  changes: DeliveryChange[];
  ready: DeliveryItem[];
}

/** Instant of `value` when it is a date at or before `now`; later and invalid dates are ignored. */
function timeAt(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > now) return undefined;
  return ms;
}

function displayDays(days: number): number {
  return Math.round(days * 10) / 10;
}

function silentDraft(id: string): FindingDraft {
  return { id, area: 'delivery', level: 'warn', facts: [] };
}

/** Active at `now`: created by then (or no created), and not archived by then. */
function isActive(change: DeliveryChange, now: number): boolean {
  if (change.created !== undefined && timeAt(change.created, now) === undefined) return false;
  return timeAt(change.archived, now) === undefined;
}

function releasesUpTo(history: DeliveryHistory, now: number): DeliveryRelease[] {
  return history.releases
    .filter((release) => timeAt(release.at, now) !== undefined)
    .slice()
    .sort((a, b) => timeAt(a.at, now)! - timeAt(b.at, now)!);
}

function waitingChanges(history: DeliveryHistory, lastAt: number, now: number): DeliveryChange[] {
  return history.changes.filter((change) => {
    const archived = timeAt(change.archived, now);
    return archived !== undefined && archived > lastAt;
  });
}

function readyNow(history: DeliveryHistory, now: number): DeliveryItem[] {
  return history.ready.filter((item) => item.since === undefined || timeAt(item.since, now) !== undefined);
}

function somethingWaits(history: DeliveryHistory, lastAt: number | undefined, now: number): boolean {
  if (readyNow(history, now).length > 0) return true;
  if (lastAt === undefined) return false;
  return waitingChanges(history, lastAt, now).length > 0;
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function releaseGaps(releases: DeliveryRelease[], now: number, windowDays: number): number[] {
  const start = now - windowDays * DAY_MS;
  const inWindow = releases.filter((release) => timeAt(release.at, now)! >= start);
  const gaps: number[] = [];
  for (let i = 1; i < inWindow.length; i += 1) {
    const prev = timeAt(inWindow[i - 1].at, now)!;
    const next = timeAt(inWindow[i].at, now)!;
    gaps.push((next - prev) / DAY_MS);
  }
  return gaps;
}

function cadenceLimit(thresholds: HealthThresholds, gaps: number[]): number {
  const mid = median(gaps);
  if (mid === undefined) return thresholds.releaseGapDays;
  return Math.max(thresholds.releaseGapDays, thresholds.releaseGapFactor * mid);
}

function cadenceFinding(history: DeliveryHistory, thresholds: HealthThresholds, now: number): FindingDraft {
  const id = 'delivery.release_cadence';
  const releases = releasesUpTo(history, now);
  const last = releases.at(-1);
  if (!last) return silentDraft(id);
  const lastAt = timeAt(last.at, now)!;
  const waiting = waitingChanges(history, lastAt, now);
  if (waiting.length === 0) return silentDraft(id);
  const sinceDays = (now - lastAt) / DAY_MS;
  const gaps = releaseGaps(releases, now, thresholds.windowDays);
  const limit = cadenceLimit(thresholds, gaps);
  if (sinceDays < limit) return silentDraft(id);
  const week = releases.filter((release) => now - timeAt(release.at, now)! <= WEEK_MS).length;
  const facts: MessageRef[] = waiting.map((change) => ({
    key: 'health.fact.deliveryWaiting',
    params: { change: change.id, kind: change.kind ?? '' },
  }));
  return {
    id,
    area: 'delivery',
    level: 'warn',
    params: {
      last: last.name,
      days: displayDays(sinceDays),
      median: displayDays(median(gaps) ?? 0),
      limit: displayDays(limit),
      week,
      waiting: waiting.length,
    },
    facts,
  };
}

function commitsUntil(change: DeliveryChange, now: number): number[] {
  return (change.baseCommits ?? [])
    .map((at) => timeAt(at, now))
    .filter((ms): ms is number => ms !== undefined)
    .sort((a, b) => a - b);
}

function roundsUntil(change: DeliveryChange, now: number): DeliveryRound[] {
  return (change.rounds ?? []).filter((round) => timeAt(round.at, now) !== undefined);
}

function releaseAfter(releases: DeliveryRelease[], first: number, now: number): boolean {
  return releases.some((release) => {
    const at = timeAt(release.at, now);
    return at !== undefined && at > first && at <= now;
  });
}

function blockedFinding(history: DeliveryHistory, thresholds: HealthThresholds, now: number): FindingDraft {
  const id = 'delivery.release_blocked';
  const releases = releasesUpTo(history, now);
  const last = releases.at(-1);
  const lastAt = last ? timeAt(last.at, now) : undefined;
  if (!somethingWaits(history, lastAt, now)) return silentDraft(id);
  const facts: MessageRef[] = [];
  for (const change of history.changes) {
    if (!isActive(change, now)) continue;
    const first = commitsUntil(change, now)[0];
    if (first === undefined) continue;
    const days = (now - first) / DAY_MS;
    if (days < thresholds.blockedDays) continue;
    if (releaseAfter(releases, first, now)) continue;
    facts.push({
      key: 'health.fact.deliveryBlocked',
      params: {
        change: change.id,
        days: displayDays(days),
        risk: change.risk ?? '',
        rounds: roundsUntil(change, now).length,
      },
    });
  }
  if (facts.length === 0) return silentDraft(id);
  return { id, area: 'delivery', level: 'warn', facts };
}

function convergeFinding(history: DeliveryHistory, thresholds: HealthThresholds, now: number): FindingDraft {
  const id = 'delivery.review_converge';
  const facts: MessageRef[] = [];
  for (const change of history.changes) {
    if (!isActive(change, now)) continue;
    const rounds = roundsUntil(change, now);
    if (rounds.length < thresholds.convergeRounds) continue;
    const latest = rounds[rounds.length - 1];
    if (latest.found < thresholds.convergeFindings) continue;
    facts.push({
      key: 'health.fact.deliveryConverge',
      params: {
        change: change.id,
        rounds: rounds.length,
        trend: rounds.map((round) => round.found).join(', '),
      },
    });
  }
  if (facts.length === 0) return silentDraft(id);
  return { id, area: 'delivery', level: 'warn', facts };
}

function deliveredInWindow(history: DeliveryHistory, start: number, now: number): DeliveryChange[] {
  const delivered = history.changes.filter((change) => {
    const archived = timeAt(change.archived, now);
    return archived !== undefined && archived > start && archived <= now;
  });
  return delivered.sort((a, b) => timeAt(a.archived, now)! - timeAt(b.archived, now)!);
}

function kindCounts(changes: DeliveryChange[]): string {
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const change of changes) {
    const kind = change.kind ?? 'unknown';
    if (!counts.has(kind)) order.push(kind);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return order.map((kind) => `${kind} ${counts.get(kind)}`).join(', ');
}

function oldestFeature(items: DeliveryItem[]): DeliveryItem {
  const dated = items.filter((item) => item.since !== undefined && Number.isFinite(Date.parse(item.since)));
  if (dated.length === 0) return items[0];
  return dated.reduce((oldest, item) => {
    return Date.parse(item.since!) < Date.parse(oldest.since!) ? item : oldest;
  });
}

function featuresFinding(history: DeliveryHistory, thresholds: HealthThresholds, now: number): FindingDraft {
  const id = 'delivery.features';
  const start = now - thresholds.featureGapDays * DAY_MS;
  const delivered = deliveredInWindow(history, start, now);
  if (delivered.length === 0) return silentDraft(id);
  if (delivered.some((change) => change.kind === 'feature')) return silentDraft(id);
  const features = readyNow(history, now).filter((item) => item.kind === 'feature');
  if (features.length === 0) return silentDraft(id);
  const item = oldestFeature(features);
  return {
    id,
    area: 'delivery',
    level: 'warn',
    params: {
      item: item.id,
      title: item.title,
      days: thresholds.featureGapDays,
      delivered: delivered.length,
    },
    facts: [
      { key: 'health.fact.deliveryKinds', params: { kinds: kindCounts(delivered) } },
      { key: 'health.fact.deliveryFeatureItem', params: { item: item.id, title: item.title } },
    ],
  };
}

/** The four delivery drafts at `now`. A draft without facts is not raised. */
export function deliveryFindings(
  history: DeliveryHistory,
  thresholds: HealthThresholds,
  now: number,
): FindingDraft[] {
  return [
    cadenceFinding(history, thresholds, now),
    blockedFinding(history, thresholds, now),
    convergeFinding(history, thresholds, now),
    featuresFinding(history, thresholds, now),
  ];
}
