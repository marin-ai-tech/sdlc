import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CHANGE_KINDS, RISK_LEVELS, type ChangeKind, type RiskLevel } from './change-state.js';
import { SdlcError } from './errors.js';
import { isWithin, readText, writeTextAtomic } from './fs-utils.js';
import { parse, parseDocument } from 'yaml';

/**
 * The executor registry `openspec/executors.yaml` (B116, epic E16): a person lists the executors - swarms of any
 * type - and the highest risk and kinds of change each may take. `sdlc task export` hands work only to an executor
 * allowed for the change; `sdlc task check-result` wants every commit's `SDLC-Agent` trailer to name one.
 * The registry is a state file: agents cannot edit it. This module only parses it at the boundary; the swarm
 * logic (boards, leases, markets) stays outside sdlc.
 */
export const EXECUTORS_PATH = 'openspec/executors.yaml';

export const EXECUTOR_TYPES = ['representative', 'board', 'market', 'mesh', 'harness', 'a2a'] as const;
export type ExecutorType = (typeof EXECUTOR_TYPES)[number];

const EXECUTOR_ID_PATTERN = '[a-z0-9][a-z0-9._-]{0,63}';
const AGENT_NAME_PATTERN = '[A-Za-z0-9._-]{1,64}';
/** `id` of an executor; also the `<executor>` half of the `SDLC-Agent` trailer. */
export const EXECUTOR_ID = new RegExp(`^${EXECUTOR_ID_PATTERN}$`);
/** The `<agent>` half of the `SDLC-Agent` trailer an executor writes on its commits. */
export const AGENT_NAME = new RegExp(`^${AGENT_NAME_PATTERN}$`);
/** The value a commit's first `SDLC-Agent` trailer must carry: `<executor>/<agent>`, both groups captured. */
/** `<executor>/<agent>`; an A2A result commit writes `a2a:<executor>/<skill>` (E30 wave 2). */
export const AGENT_TRAILER = new RegExp(`^(?:a2a:)?(${EXECUTOR_ID_PATTERN})/(${AGENT_NAME_PATTERN})$`);

const KNOWN_FIELDS = new Set(['type', 'name', 'max_risk', 'kinds', 'capabilities', 'token_sha256']);
const A2A_FIELDS = new Set(['type', 'name', 'max_risk', 'kinds', 'capabilities',
  'card', 'registry', 'token_env', 'workspace', 'card_sha256', 'skill', 'review_skill', 'dialect', 'scratch']);
export const A2A_DIALECTS = ['plain', 'reckon'] as const;
export type A2aDialect = (typeof A2A_DIALECTS)[number];
/** A scratch folder: a relative path inside the workspace, never `.git`, `..` or absolute. */
const SCRATCH_PATH = /^(?!\.git(?:\/|$))(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._-][A-Za-z0-9._/-]{0,127}$/;
const CARD_DIGEST = /^sha256:[0-9a-f]{64}$/;
/** An A2A agent id in the team registry (B361): a kebab-case artifact name. */
const REGISTRY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** `token_sha256`: the SHA-256 of the executor's token, 64 lowercase hex characters; the token itself is never kept. */
const TOKEN_SHA256 = /^[0-9a-f]{64}$/;

export interface Executor {
  id: string;
  type: ExecutorType;
  name?: string;
  maxRisk: RiskLevel;
  kinds?: ChangeKind[];
  capabilities: string[];
  /** The SHA-256 of the executor's token (`token_sha256` in the file); `sdlc mcp serve --http` accepts it. */
  tokenSha256?: string;
  card?: string;
  /** The team registry's A2A agent id, instead of `card` (E30 B361). */
  registry?: string;
  tokenEnv?: string;
  workspace?: string;
  cardSha256?: string;
  skill?: string;
  reviewSkill?: string;
  /** What the message metadata carries besides `sdlc` (E30 wave 2); `plain` when not set. */
  dialect?: A2aDialect;
  /** Workspace folders the agent may leave behind; they never land in a result commit. */
  scratch?: string[];
}

function invalid(file: string, field: string, detail: string): never {
  throw new SdlcError('executors_invalid', { key: 'error.x_x_x_2', params: { file, field, detail } });
}

function strings(value: unknown, file: string, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item.trim() === '')) {
    invalid(file, field, 'must be a list of nonempty strings');
  }
  return value as string[];
}

function executorOf(id: string, value: unknown, file: string): Executor {
  if (!EXECUTOR_ID.test(id)) invalid(file, `executors.${id}`, `id ${id} must match ${EXECUTOR_ID}`);
  const field = (name: string) => `executors.${id}.${name}`;
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(file, `executors.${id}`, 'must be a mapping');
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!(raw.type === 'a2a' ? A2A_FIELDS : KNOWN_FIELDS).has(key)) {
      invalid(file, field(key), `unknown field ${key}`);
    }
  }
  if (!EXECUTOR_TYPES.includes(raw.type as ExecutorType)) {
    invalid(file, field('type'), `must be ${EXECUTOR_TYPES.join(' | ')}`);
  }
  if (!RISK_LEVELS.includes(raw.max_risk as RiskLevel)) {
    invalid(file, field('max_risk'), `required: ${RISK_LEVELS.join(' | ')}`);
  }
  if (raw.name !== undefined && typeof raw.name !== 'string') invalid(file, field('name'), 'must be a string');
  const kinds = raw.kinds === undefined ? undefined : strings(raw.kinds, file, field('kinds'));
  for (const kind of kinds ?? []) {
    if (!CHANGE_KINDS.includes(kind as ChangeKind)) invalid(file, field('kinds'), `unknown change kind ${kind}`);
  }
  if (raw.token_sha256 !== undefined && (typeof raw.token_sha256 !== 'string' || !TOKEN_SHA256.test(raw.token_sha256))) {
    invalid(file, field('token_sha256'), 'must be the SHA-256 of the token: 64 lowercase hex characters');
  }
  const a2a = raw.type === 'a2a' ? a2aFields(raw, file, field) : {};
  return {
    id,
    type: raw.type as ExecutorType,
    ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    maxRisk: raw.max_risk as RiskLevel,
    ...(kinds ? { kinds: kinds as ChangeKind[] } : {}),
    capabilities: raw.capabilities === undefined ? [] : strings(raw.capabilities, file, field('capabilities')),
    ...(typeof raw.token_sha256 === 'string' ? { tokenSha256: raw.token_sha256 } : {}),
    ...a2a,
  };
}

/** Exactly one of `card` (an address) and `registry` (a team registry A2A agent id, B361). */
function cardSource(raw: Record<string, unknown>, file: string, field: (key: string) => string): void {
  if ((raw.card === undefined) === (raw.registry === undefined)) {
    invalid(file, field('card'), 'set exactly one of card and registry');
  }
  if (raw.card !== undefined && (typeof raw.card !== 'string' || raw.card.trim() === '')) {
    invalid(file, field('card'), 'required URL');
  }
  if (raw.registry !== undefined && (typeof raw.registry !== 'string' || !REGISTRY_ID.test(raw.registry))) {
    invalid(file, field('registry'), 'must be a kebab-case A2A agent id');
  }
}

/** The fields of an `a2a` executor (E30), parsed at the boundary; a bad one is `executors_invalid` naming it. */
function a2aFields(raw: Record<string, unknown>, file: string, field: (key: string) => string): Partial<Executor> {
  cardSource(raw, file, field);
  if (typeof raw.token_env !== 'string' || !ENV_NAME.test(raw.token_env)) {
    invalid(file, field('token_env'), 'required environment variable name');
  }
  if (typeof raw.workspace !== 'string' || raw.workspace.trim() === '') {
    invalid(file, field('workspace'), 'required nonempty path');
  }
  if (raw.card_sha256 !== undefined &&
    (typeof raw.card_sha256 !== 'string' || !CARD_DIGEST.test(raw.card_sha256))) {
    invalid(file, field('card_sha256'), 'must be sha256: followed by 64 lowercase hex characters');
  }
  for (const name of ['skill', 'review_skill'] as const) {
    if (raw[name] !== undefined && (typeof raw[name] !== 'string' || !SKILL_NAME.test(raw[name]))) {
      invalid(file, field(name), 'must be a nonempty skill id of at most 64 characters');
    }
  }
  if (raw.dialect !== undefined && !A2A_DIALECTS.includes(raw.dialect as A2aDialect)) {
    invalid(file, field('dialect'), `must be ${A2A_DIALECTS.join(' | ')}`);
  }
  const scratch = raw.scratch === undefined ? undefined : strings(raw.scratch, file, field('scratch'));
  for (const entry of scratch ?? []) {
    if (!SCRATCH_PATH.test(entry)) invalid(file, field('scratch'), `unsafe workspace folder ${entry}`);
  }
  return {
    ...(raw.card !== undefined ? { card: raw.card as string } : { registry: raw.registry as string }),
    tokenEnv: raw.token_env as string,
    workspace: raw.workspace as string,
    ...(typeof raw.card_sha256 === 'string' ? { cardSha256: raw.card_sha256 } : {}),
    ...(typeof raw.skill === 'string' ? { skill: raw.skill } : {}),
    ...(typeof raw.review_skill === 'string' ? { reviewSkill: raw.review_skill } : {}),
    ...(raw.dialect !== undefined ? { dialect: raw.dialect as A2aDialect } : {}),
    ...(scratch ? { scratch: scratch.map((entry) => entry.replace(/\/+$/, '')) } : {}),
  };
}

/** The resolved workspace folder of an a2a executor: its real path when it exists, else the absolute path. */
function workspaceKey(root: string, workspace: string): string {
  const resolved = path.resolve(root, workspace);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/**
 * 0.39.1: two a2a executors on one workspace folder, or with one workspace inside the other, are
 * `executors_invalid`, naming both ids.
 */
function assertDistinctWorkspaces(root: string, registry: Map<string, Executor>): void {
  const owners: Array<{ key: string; id: string }> = [];
  for (const executor of registry.values()) {
    if (executor.type !== 'a2a' || executor.workspace === undefined) continue;
    const key = workspaceKey(root, executor.workspace);
    for (const other of owners) {
      const field = `executors.${executor.id}.workspace`;
      if (other.key === key) {
        const detail = `${other.id} and ${executor.id} declare the same workspace ${executor.workspace}`;
        invalid(EXECUTORS_PATH, field, detail);
      }
      if (isWithin(other.key, key) || isWithin(key, other.key)) {
        const detail = `${other.id} and ${executor.id} declare workspaces where one is inside the other: `
          + `${other.key} and ${key}`;
        invalid(EXECUTORS_PATH, field, detail);
      }
    }
    owners.push({ key, id: executor.id });
  }
}

/** Record a person's exact card acceptance while retaining registry comments and ordering. */
export function acceptExecutorCard(root: string, id: string, digest: string): void {
  const file = path.join(root, EXECUTORS_PATH);
  const text = readText(file);
  if (text === undefined) throw new SdlcError('no_executor_registry', { key: 'error.no_executor_registry' });
  const doc = parseDocument(text);
  doc.setIn(['executors', id, 'card_sha256'], digest);
  writeTextAtomic(file, doc.toString({ lineWidth: 0 }));
}

/**
 * Reads `openspec/executors.yaml` into typed records; `undefined` when the file does not exist (everything works
 * as without the feature). Any structural problem is `executors_invalid`, naming the executor id and the field.
 */
export function readExecutors(root: string): Map<string, Executor> | undefined {
  const file = path.join(root, EXECUTORS_PATH);
  const text = readText(file);
  if (text === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch (error) {
    invalid(EXECUTORS_PATH, 'yaml', error instanceof Error ? error.message : String(error));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    invalid(EXECUTORS_PATH, 'root', 'must be a mapping');
  }
  const table = (parsed as Record<string, unknown>).executors;
  if (!table || typeof table !== 'object' || Array.isArray(table)) {
    invalid(EXECUTORS_PATH, 'executors', 'must be a mapping of executor id to its definition');
  }
  const registry = new Map<string, Executor>();
  for (const [id, value] of Object.entries(table as Record<string, unknown>)) {
    registry.set(id, executorOf(id, value, EXECUTORS_PATH));
  }
  assertDistinctWorkspaces(root, registry);
  return registry;
}

/**
 * `sdlc task executors token <id>` (B118, epic E16): a person issues the executor a new token. 256 random bits as
 * base64url (43 characters) are returned once; only the SHA-256 goes into `token_sha256` of that executor, through
 * the yaml Document API so comments, the order and the other executors stay as they were. A new token replaces the
 * old hash, so the old token stops working at once. The token never lands in the file, the log or an error.
 */
export function issueExecutorToken(root: string, id: string): { executor: Executor; token: string } {
  const file = path.join(root, EXECUTORS_PATH);
  const text = readText(file);
  if (text === undefined) throw new SdlcError('no_executor_registry', { key: 'error.no_executor_registry' });
  const registry = readExecutors(root);
  const executor = registry?.get(id);
  if (!executor) {
    throw new SdlcError(
      'unknown_executor',
      { key: 'error.x_is_not_an_executor_of_x', params: { executor: id, file: EXECUTORS_PATH } },
    );
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const digest = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  const doc = parseDocument(text);
  doc.setIn(['executors', id, 'token_sha256'], digest);
  writeTextAtomic(file, doc.toString({ lineWidth: 0 }));
  return { executor, token };
}

/**
 * May `executor` take a change of this risk and kind? `undefined` when yes, else a one-line reason naming the
 * executor's limit and the change's risk or kind. One rule for export and check-result: risk order
 * low < medium < high, the change's risk at most `maxRisk`, and no `kinds` or the kind is in them.
 */
export function executorRefusal(executor: Executor, risk: string, kind: string): string | undefined {
  if (RISK_LEVELS.indexOf(risk as RiskLevel) > RISK_LEVELS.indexOf(executor.maxRisk)) {
    return `risk ${risk} exceeds max_risk ${executor.maxRisk} of ${executor.id}`;
  }
  if (executor.kinds && !executor.kinds.includes(kind as ChangeKind)) {
    return `kind ${kind} is not in kinds ${executor.kinds.join(', ')} of ${executor.id}`;
  }
  return undefined;
}
