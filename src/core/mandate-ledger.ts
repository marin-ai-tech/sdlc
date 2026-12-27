import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SdlcError } from './errors.js';
import { ensureDir } from './fs-utils.js';
import { git } from './git.js';
import type { Mandate } from './mandates.js';

/**
 * The mandate ledger (B391, owner decision 2026-12-22): an append-only file in the repository's common git
 * directory, `<git common dir>/sdlc/mandates.jsonl`, outside git history and shared by the repository's worktrees.
 * Each CLI write of `openspec/mandates.yaml` first appends what it records (a grant, a revocation, a spent or returned
 * use) with the SHA-256 of the store it writes; a grant or start record also holds the digest of the mandate's fixed
 * fields. The ledger wins over the store: a revocation stays, a spent use stays spent, whatever git does to the
 * store. A store whose digest is not one the CLI wrote was changed outside sdlc. The ledger is per machine. A project
 * that cannot find its git directory has no mandates (review round 1, F2).
 */
export const LEDGER_FILE = 'mandates.jsonl';

export type LedgerKind = 'start' | 'grant' | 'revoke' | 'use' | 'refund';

/**
 * One ledger line. `left` is the budget a start or grant record sets and `fields` the digest of the mandate's fixed
 * fields then; `by` names who revoked.
 */
export interface LedgerRecord {
  at: string;
  kind: LedgerKind;
  id: string;
  sha256: string;
  left?: number;
  fields?: string;
  by?: string;
}

/** What a write records; the time, the store digest and a grant's fields digest are added when it is appended. */
export type LedgerEntry = Omit<LedgerRecord, 'at' | 'sha256' | 'fields'>;

const KINDS = new Set<string>(['start', 'grant', 'revoke', 'use', 'refund']);
const MANDATE_ID = /^M[1-9]\d*$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** Variables that would point git at another repository than the project's own (review F2). */
const REPOSITORY_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM', 'GIT_NAMESPACE'];
const paths = new Map<string, string>();

function unavailable(): never {
  throw new SdlcError(
    'mandates_ledger_unavailable',
    { key: 'error.mandates_ledger_unavailable' },
    { key: 'fix.mandates_ledger_unavailable' },
  );
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A ledger file name: the project at the top of its repository, or one in a subfolder (review F5). */
const LEDGER_NAME = /^mandates(-[0-9a-f]{16})?\.jsonl$/;

/** The folder as the disk names it: links, Windows 8.3 short names and subst drives resolved. Refuses when it cannot. */
function physical(dir: string): string {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return unavailable();
  }
}

/**
 * The project's ledger file in the common git directory, found without the agent's git variables; one per project
 * folder, so two projects in one repository keep their own (review F5). The project and git's top are compared as the
 * disk names them, so a link to the project or a short name finds the same file. Refuses when git cannot say.
 */
export function ledgerPath(root: string): string {
  const known = paths.get(root);
  if (known) return known;
  const env = { ...process.env };
  for (const name of REPOSITORY_VARS) delete env[name];
  const result = git(root, ['rev-parse', '--git-common-dir', '--show-toplevel'], { env });
  const [common, top] = result.ok ? result.stdout.split(/\r?\n/) : [];
  if (!common || !top) unavailable();
  const relative = path.relative(physical(top), physical(root)).split(path.sep).join('/');
  const name = relative === '' ? LEDGER_FILE : `mandates-${sha256(relative).slice(0, 16)}.jsonl`;
  const file = path.join(physical(path.resolve(root, common)), 'sdlc', name);
  paths.set(root, file);
  return file;
}

/**
 * The other ledgers in the folder of this project's ledger. A project without a ledger of its own while the folder
 * holds one is not a fresh clone: git may name another top for it (core.worktree in .git/config, which an agent can
 * write), so its store is not taken as it is. An unreadable folder refuses (fail closed).
 */
function otherLedgers(file: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(path.dirname(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    return invalidLedger(path.dirname(file), (error as NodeJS.ErrnoException).code ?? 'unreadable');
  }
  return names.filter((name) => LEDGER_NAME.test(name) && name !== path.basename(file));
}

/** The digest of store text; line endings do not count, so a checkout with CRLF is the same store. */
export function storeDigest(text: string): string {
  return sha256(text.replace(/\r\n/g, '\n'));
}

/** The digest of what a grant fixes: who, the token, the decisions, the epics, the count and the expiry (F4). */
export function fieldsDigest(mandate: Mandate): string {
  return sha256(JSON.stringify([mandate.id, mandate.agent, mandate.tokenSha256, [...mandate.decisions].sort(),
    [...mandate.epics].sort(), mandate.count, mandate.expires, mandate.grantedBy, mandate.grantedAt]));
}

function invalidLedger(file: string, detail: string): never {
  throw new SdlcError(
    'mandates_invalid',
    { key: 'error.mandates_ledger_invalid', params: { file, detail } },
    { key: 'fix.mandates_ledger_invalid', params: { file } },
  );
}

function recordOf(value: unknown): LedgerRecord | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) return undefined;
  if (typeof raw.id !== 'string' || !MANDATE_ID.test(raw.id)) return undefined;
  if (typeof raw.sha256 !== 'string' || !SHA256.test(raw.sha256)) return undefined;
  if (typeof raw.at !== 'string') return undefined;
  const budget = raw.kind === 'start' || raw.kind === 'grant';
  if (budget !== (Number.isInteger(raw.left) && (raw.left as number) >= 0)) return undefined;
  if (budget !== (typeof raw.fields === 'string' && SHA256.test(raw.fields))) return undefined;
  if (raw.by !== undefined && typeof raw.by !== 'string') return undefined;
  return raw as unknown as LedgerRecord;
}

/**
 * The ledger's records; empty when none is written yet. A line that is not a record refuses (fail closed), except a
 * last line without its newline: an append cut short, which recorded nothing.
 */
export function readLedger(root: string): LedgerRecord[] {
  const file = ledgerPath(root);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    invalidLedger(file, (error as NodeJS.ErrnoException).code ?? 'unreadable');
  }
  // A record is whole with its newline; the part after the last newline is an append cut short.
  const lines = text.split('\n').slice(0, -1);
  return lines.map((line, index) => parsedLine(line) ?? invalidLedger(file, `line ${index + 1} is not a record`));
}

function parsedLine(line: string): LedgerRecord | undefined {
  try {
    return recordOf(JSON.parse(line));
  } catch {
    return undefined;
  }
}

interface LedgerState {
  budget: Map<string, number>;
  fields: Map<string, string>;
  spent: Map<string, number>;
  revoked: Map<string, LedgerRecord>;
  digests: Set<string>;
}

function stateOf(records: LedgerRecord[]): LedgerState {
  const state: LedgerState = {
    budget: new Map(), fields: new Map(), spent: new Map(), revoked: new Map(), digests: new Set(),
  };
  for (const record of records) {
    state.digests.add(record.sha256);
    if (record.left !== undefined && record.fields !== undefined) {
      state.budget.set(record.id, record.left);
      state.fields.set(record.id, record.fields);
      state.spent.set(record.id, 0);
    }
    const spent = state.spent.get(record.id) ?? 0;
    if (record.kind === 'use') state.spent.set(record.id, spent + 1);
    if (record.kind === 'refund') state.spent.set(record.id, Math.max(0, spent - 1));
    if (record.kind === 'revoke' && !state.revoked.has(record.id)) state.revoked.set(record.id, record);
  }
  return state;
}

/** A mandate with the ledger applied: a recorded revocation, and no more left than the ledger allows. */
function applied(mandate: Mandate, state: LedgerState): Mandate {
  const result = { ...mandate, decisions: [...mandate.decisions], epics: [...mandate.epics] };
  const budget = state.budget.get(mandate.id);
  if (budget !== undefined) result.left = Math.min(result.left, Math.max(0, budget - (state.spent.get(mandate.id) ?? 0)));
  const revoked = state.revoked.get(mandate.id);
  if (revoked && result.revokedAt === undefined) {
    result.revokedAt = revoked.at;
    result.revokedBy = revoked.by ?? 'unknown';
  }
  return result;
}

/**
 * What the store holds once the ledger wins. `changed`: the store is not one the CLI wrote. `unknown`: ids the
 * ledger has no grant for; `altered`: ids whose fixed fields differ from the grant; `missing`: ids the ledger holds,
 * not revoked, that the store lacks (an older store, or one hidden from a revoke, F1). `orphaned`: the project has no
 * ledger of its own while its git directory holds another; accepting the store starts a new ledger without that one's
 * revocations. `text`: the store as read.
 */
export interface LedgerView {
  mandates: Mandate[];
  changed: boolean;
  orphaned: boolean;
  unknown: string[];
  altered: string[];
  missing: string[];
  usedIds: string[];
  text?: string;
}

/**
 * The store's mandates with the ledger applied. A ledger not written yet takes the store as it is (a fresh clone),
 * unless the store holds mandates and the git directory holds another project's ledger: then the store is changed,
 * every mandate in it not granted here, and only a person accepts it.
 */
export function viewWithLedger(root: string, mandates: Mandate[], text: string | undefined): LedgerView {
  const records = readLedger(root);
  const ids = mandates.map((mandate) => mandate.id);
  if (records.length === 0) {
    const orphaned = mandates.length > 0 && otherLedgers(ledgerPath(root)).length > 0;
    const unknown = orphaned ? ids : [];
    return { mandates, changed: orphaned, orphaned, unknown, altered: [], missing: [], usedIds: ids, text };
  }
  const state = stateOf(records);
  const changed = text !== undefined && !state.digests.has(storeDigest(text));
  const unknown = mandates.filter((mandate) => !state.fields.has(mandate.id)).map((mandate) => mandate.id);
  const altered = mandates
    .filter((mandate) => state.fields.has(mandate.id) && state.fields.get(mandate.id) !== fieldsDigest(mandate))
    .map((mandate) => mandate.id);
  const missing = [...state.fields.keys()].filter((id) => !ids.includes(id) && !state.revoked.has(id));
  const usedIds = [...new Set([...ids, ...records.map((record) => record.id)])];
  return {
    mandates: mandates.map((mandate) => applied(mandate, state)), changed, orphaned: false, unknown, altered, missing,
    usedIds, text,
  };
}

/**
 * Appends what a write records, before the store is written: a start record for each mandate whose fixed fields the
 * ledger does not hold (a store from before the ledger, or one a person accepted), then `entries`, each with the
 * digest of `text`. A crash after the append leaves the store as it was, refused as changed until a person accepts.
 */
export function appendLedger(root: string, mandates: Mandate[], entries: LedgerEntry[], text: string): void {
  const file = ledgerPath(root);
  const state = stateOf(readLedger(root));
  const named = new Set(entries.filter((entry) => entry.kind === 'grant').map((entry) => entry.id));
  const byId = new Map(mandates.map((mandate) => [mandate.id, mandate]));
  const starts = mandates
    .filter((mandate) => state.fields.get(mandate.id) !== fieldsDigest(mandate) && !named.has(mandate.id))
    .flatMap((mandate) => startEntries(mandate, entries));
  const at = new Date().toISOString();
  const digest = storeDigest(text);
  const withFields = (entry: LedgerRecord) => {
    const mandate = entry.kind === 'grant' ? byId.get(entry.id) : undefined;
    return mandate && entry.fields === undefined ? { ...entry, fields: fieldsDigest(mandate) } : entry;
  };
  const lines = [...starts, ...entries]
    .map((entry) => withFields({ at, ...entry, sha256: digest } as LedgerRecord))
    .map((record) => JSON.stringify(record));
  if (lines.length === 0) return;
  ensureDir(path.dirname(file));
  dropCutTail(file);
  fs.appendFileSync(file, lines.map((line) => `${line}\n`).join(''));
}

/** An append cut short left a last line without its newline: it recorded nothing, so it goes before the next one. */
function dropCutTail(file: string): void {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return;
  }
  if (bytes.length === 0 || bytes[bytes.length - 1] === 0x0a) return;
  fs.truncateSync(file, bytes.lastIndexOf(0x0a) + 1);
}

/** The start of a mandate: what was left before this write's own uses and refunds, with its fixed fields. */
function startEntries(mandate: Mandate, entries: LedgerEntry[]): LedgerRecord[] {
  const own = entries.filter((entry) => entry.id === mandate.id);
  const count = (kind: LedgerKind) => own.filter((entry) => entry.kind === kind).length;
  const before = mandate.left + count('use') - count('refund');
  const start = { kind: 'start', id: mandate.id, left: before, fields: fieldsDigest(mandate) } as LedgerRecord;
  // One revoke is enough: skip it here when this write revokes the mandate itself (review F7).
  if (mandate.revokedAt === undefined || count('revoke') > 0) return [start];
  return [start, { kind: 'revoke', id: mandate.id, by: mandate.revokedBy } as LedgerRecord];
}
