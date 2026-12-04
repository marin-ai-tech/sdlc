import * as path from 'node:path';
import { listActiveChanges } from './changes.js';
import { readConfigObject } from './config-read.js';
import { t } from './i18n.js';
import { readLog } from './log.js';
import { readLoops } from './loop-budget.js';
import { projectPaths } from './project.js';
import { readReleases, type ReleaseEvent } from './release-history.js';
import { countReviewRounds } from './review-rounds.js';

const PACE_KEYS = ['pace.parallel_items', 'pace.release_days', 'pace.release_tags'];
const DEFAULT_PARALLEL = 3;
const DEFAULT_DAYS = 3;
const DEFAULT_TAGS = 'v*';
const DAY_MS = 24 * 60 * 60 * 1000;

export type PaceSource = 'settings' | 'default';

export interface PaceSettings {
  parallelItems: number;
  releaseDays: number;
  releaseTags: string;
  source: {
    parallelItems: PaceSource;
    releaseDays: PaceSource;
    releaseTags: PaceSource;
  };
  invalid: string[];
}

export interface PaceSnapshot {
  review_rounds: { budget: number; used: number | null; source: PaceSource };
  parallel_items: { limit: number; in_progress: number; source: PaceSource };
  release: {
    days: number;
    last: string | null;
    last_at: string | null;
    since_days: number | null;
    source: PaceSource;
  };
}

/** A key `pace:` knows, as `pace.<name>`: a bad value of it is not an unknown key. */
export function isPaceKey(key: string): boolean {
  return PACE_KEYS.includes(key);
}

/** The smallest integer a numeric pace key takes. */
export function paceMinimum(_key: string): number {
  return 1;
}

function defaultPace(): PaceSettings {
  return {
    parallelItems: DEFAULT_PARALLEL,
    releaseDays: DEFAULT_DAYS,
    releaseTags: DEFAULT_TAGS,
    source: { parallelItems: 'default', releaseDays: 'default', releaseTags: 'default' },
    invalid: [],
  };
}

/** Parse each key independently so a bad hand edit cannot disable a valid sibling. Never throws. */
export function parsePace(raw: Record<string, unknown>): PaceSettings {
  const result = defaultPace();
  if (!Object.hasOwn(raw, 'pace')) return result;
  const pace = raw.pace;
  if (!pace || typeof pace !== 'object' || Array.isArray(pace)) {
    result.invalid.push('pace');
    return result;
  }
  for (const [key, value] of Object.entries(pace)) {
    const named = `pace.${key}`;
    if (!PACE_KEYS.includes(named)) {
      result.invalid.push(named);
    } else if (!assignPaceValue(result, key, value)) {
      result.invalid.push(named);
    }
  }
  return result;
}

function assignPaceValue(result: PaceSettings, key: string, value: unknown): boolean {
  if (key === 'parallel_items' || key === 'release_days') {
    if (!safeCount(value)) return false;
    if (key === 'parallel_items') {
      result.parallelItems = value;
      result.source.parallelItems = 'settings';
    } else {
      result.releaseDays = value;
      result.source.releaseDays = 'settings';
    }
    return true;
  }
  if (typeof value !== 'string' || value === '') return false;
  result.releaseTags = value;
  result.source.releaseTags = 'settings';
  return true;
}

function safeCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** A damaged or unreadable document is diagnosed elsewhere; pace advice must stay available. */
export function readPace(root: string): PaceSettings {
  try {
    const raw = readConfigObject(path.join(root, 'openspec/sdlc.yaml'));
    return parsePace(raw ?? {});
  } catch {
    return defaultPace();
  }
}

export function paceWarnings(root: string): string[] {
  return readPace(root).invalid.map((key) => t('pace.invalid', { key }));
}

/** A raise of the parallel or cadence cap is a weakening; a lowering is not. */
export function paceWeakeningWarnings(
  beforeRaw: Record<string, unknown>,
  afterRaw: Record<string, unknown>,
): string[] {
  const before = parsePace(beforeRaw);
  const after = parsePace(afterRaw);
  const warnings: string[] = [];
  if (after.parallelItems > before.parallelItems) {
    warnings.push('pace.parallel_items is higher');
  }
  if (after.releaseDays > before.releaseDays) {
    warnings.push('pace.release_days is higher');
  }
  return warnings;
}

export function readPaceSnapshot(root: string, change?: string | null, now = new Date()): PaceSnapshot {
  const loops = readLoops(root);
  const pace = readPace(root);
  const budget = loops.budget.reviewRounds;
  const last = lastRelease(root, pace.releaseTags);
  return {
    review_rounds: {
      budget: budget ?? 3,
      used: usedRounds(root, change),
      source: budget === undefined ? 'default' : 'settings',
    },
    parallel_items: {
      limit: pace.parallelItems,
      in_progress: inProgressCount(root),
      source: pace.source.parallelItems,
    },
    release: releaseSnapshot(pace, last, now),
  };
}

function inProgressCount(root: string): number {
  try {
    return listActiveChanges(projectPaths(root)).length;
  } catch {
    return 0;
  }
}

function usedRounds(root: string, change?: string | null): number | null {
  if (!change) return null;
  try {
    return countReviewRounds(readLog(root).filter((entry) => entry.change === change));
  } catch {
    return 0;
  }
}

function lastRelease(root: string, tagPattern: string): ReleaseEvent | undefined {
  try {
    return readReleases(root, projectPaths(root), tagPattern).at(-1);
  } catch {
    return undefined;
  }
}

function releaseSnapshot(
  pace: PaceSettings,
  last: ReleaseEvent | undefined,
  now: Date,
): PaceSnapshot['release'] {
  if (!last) {
    return {
      days: pace.releaseDays,
      last: null,
      last_at: null,
      since_days: null,
      source: pace.source.releaseDays,
    };
  }
  return {
    days: pace.releaseDays,
    last: last.name,
    last_at: last.at,
    since_days: daysSince(last.at, now),
    source: pace.source.releaseDays,
  };
}

function daysSince(at: string, now: Date): number {
  return Math.round(((now.getTime() - Date.parse(at)) / DAY_MS) * 10) / 10;
}

function usedLabel(used: number | null): string {
  return used === null ? '—' : String(used);
}

export function paceStatusLine(pace: PaceSnapshot): string {
  const shared = {
    used: usedLabel(pace.review_rounds.used),
    budget: pace.review_rounds.budget,
    inProgress: pace.parallel_items.in_progress,
    limit: pace.parallel_items.limit,
    days: pace.release.days,
  };
  if (pace.release.last && pace.release.since_days !== null) {
    return t('status.pace', {
      ...shared,
      last: pace.release.last,
      since: pace.release.since_days.toFixed(1),
    });
  }
  return t('status.paceNoRelease', shared);
}
