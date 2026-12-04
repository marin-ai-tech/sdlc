import { SdlcError } from '../errors.js';

/**
 * Health thresholds (0.11.3, B65, B68): `health.*` in the protected `openspec/sdlc.yaml`, snake_case, each with a
 * default. An unknown key or a value of the wrong type is `invalid_config`; only values that differ from the
 * defaults are written back.
 */
export interface HealthThresholds {
  /** How far back the project log and the change histories count. */
  windowDays: number;
  waitHours: number;
  stalledDays: number;
  deferredDays: number;
  /** A share from 0 to 1. */
  firstPassRate: number;
  reworkShare: number;
  waiverShare: number;
  reapprovals: number;
  rejections: number;
  denials: number;
  lockDays: number;
  unstableDays: number;
  releaseGapDays: number;
  releaseGapFactor: number;
  blockedDays: number;
  convergeRounds: number;
  convergeFindings: number;
  featureGapDays: number;
}

type Kind = 'positive' | 'share' | 'count';

interface Field {
  name: keyof HealthThresholds;
  kind: Kind;
}

/** On-disk key -> field and the kind of value it takes. */
const FIELDS: Record<string, Field> = {
  window_days: { name: 'windowDays', kind: 'positive' },
  wait_hours: { name: 'waitHours', kind: 'positive' },
  stalled_days: { name: 'stalledDays', kind: 'positive' },
  deferred_days: { name: 'deferredDays', kind: 'positive' },
  first_pass_rate: { name: 'firstPassRate', kind: 'share' },
  rework_share: { name: 'reworkShare', kind: 'share' },
  waiver_share: { name: 'waiverShare', kind: 'share' },
  reapprovals: { name: 'reapprovals', kind: 'count' },
  rejections: { name: 'rejections', kind: 'count' },
  denials: { name: 'denials', kind: 'count' },
  lock_days: { name: 'lockDays', kind: 'positive' },
  unstable_days: { name: 'unstableDays', kind: 'positive' },
  release_gap_days: { name: 'releaseGapDays', kind: 'positive' },
  release_gap_factor: { name: 'releaseGapFactor', kind: 'positive' },
  blocked_days: { name: 'blockedDays', kind: 'positive' },
  converge_rounds: { name: 'convergeRounds', kind: 'count' },
  converge_findings: { name: 'convergeFindings', kind: 'count' },
  feature_gap_days: { name: 'featureGapDays', kind: 'positive' },
};

export const HEALTH_KEYS = Object.keys(FIELDS);

export const DEFAULT_HEALTH: Readonly<HealthThresholds> = Object.freeze({
  windowDays: 90,
  waitHours: 48,
  stalledDays: 14,
  deferredDays: 30,
  firstPassRate: 0.5,
  reworkShare: 0.5,
  waiverShare: 0.3,
  reapprovals: 3,
  rejections: 2,
  denials: 5,
  lockDays: 7,
  unstableDays: 14,
  releaseGapDays: 3,
  releaseGapFactor: 2,
  blockedDays: 2,
  convergeRounds: 3,
  convergeFindings: 3,
  featureGapDays: 5,
});

function fits(value: unknown, kind: Kind): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (kind === 'share') return value >= 0 && value <= 1;
  if (kind === 'count') return Number.isInteger(value) && value >= 1;
  return value > 0;
}

function invalidValue(where: string, key: string, kind: Kind): SdlcError {
  const params = { where: `${where}.${key}` };
  return new SdlcError('invalid_config', { key: `error.health_${kind}`, params });
}

function unknownKey(where: string, key: string): SdlcError {
  const params = { where: `${where}.${key}`, keys: HEALTH_KEYS.join(', ') };
  return new SdlcError('invalid_config', { key: 'error.health_unknown_key', params });
}

/** `health` of sdlc.yaml: every threshold with its default filled in; undefined when the block is absent. */
export function parseHealth(value: unknown, where: string): HealthThresholds | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new SdlcError('invalid_config', { key: 'error.x_must_be_a_mapping', params: { where } });
  }
  const out: HealthThresholds = { ...DEFAULT_HEALTH };
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const field = FIELDS[key];
    if (!field) throw unknownKey(where, key);
    if (!fits(raw, field.kind)) throw invalidValue(where, key, field.kind);
    out[field.name] = raw as number;
  }
  return out;
}

/** The thresholds in effect: the configured ones, or the defaults. */
export function healthThresholds(config: { health?: HealthThresholds }): HealthThresholds {
  return { ...DEFAULT_HEALTH, ...(config.health ?? {}) };
}

/** `{ health: { ... } }` with the values that differ from the defaults; `{}` when none does. */
export function serializeHealth(health: HealthThresholds | undefined): Record<string, unknown> {
  if (!health) return {};
  const out: Record<string, number> = {};
  for (const [key, field] of Object.entries(FIELDS)) {
    const value = health[field.name];
    if (value !== DEFAULT_HEALTH[field.name]) out[key] = value;
  }
  return Object.keys(out).length > 0 ? { health: out } : {};
}
