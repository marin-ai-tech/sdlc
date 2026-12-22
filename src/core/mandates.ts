import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse, stringify } from 'yaml';
import { SdlcError } from './errors.js';
import { writeTextAtomic } from './fs-utils.js';
import { digestMatches, newToken, tokenDigest, tokenDigestHex } from './tokens.js';

/**
 * Bounded mandates (B382, spec backlog-mandates): `openspec/mandates.yaml` holds the mandates a person granted to
 * named agents for backlog move and drop. The store is a state file: only the CLI writes it. It is parsed into typed
 * records at the boundary; a file that is not valid refuses every grant, revoke, list and use (fail closed). Only
 * the SHA-256 of a mandate's token is stored.
 */
export const MANDATES_PATH = 'openspec/mandates.yaml';
export const MANDATES_LOCK_PATH = 'openspec/.sdlc/mandates.lock';

export const MANDATE_DECISIONS = ['move', 'drop'] as const;
export type MandateDecision = (typeof MANDATE_DECISIONS)[number];
export type MandateState = 'active' | 'spent' | 'expired' | 'revoked';

/** The fallback name `agentEnvironment()` records for an unsafe `SDLC_AGENT`; it never names a mandate. */
export const FALLBACK_AGENT = 'agent';
/** The rule of `safeAgentName` in src/core/agent-env.ts: a plain name of up to 64 characters. */
const AGENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const MANDATE_ID = /^M[1-9]\d*$/;
const EPIC_ID = /^E[1-9]\d*$/;
const TOKEN_SHA256 = /^[0-9a-f]{64}$/;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;

export interface Mandate {
  id: string;
  agent: string;
  decisions: MandateDecision[];
  epics: string[];
  count: number;
  left: number;
  expires: string;
  grantedBy: string;
  grantedAt: string;
  tokenSha256: string;
  revokedBy?: string;
  revokedAt?: string;
  note?: string;
}

function invalidStore(detail: string): never {
  throw new SdlcError(
    'mandates_invalid',
    { key: 'error.mandates_store_invalid', params: { file: MANDATES_PATH, detail } },
    { key: 'fix.mandates_store_invalid', params: { file: MANDATES_PATH } },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIsoTime(value: unknown): value is string {
  return typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function stringList(value: unknown, allowed: (item: string) => boolean): value is string[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  if (!value.every((item) => typeof item === 'string' && allowed(item))) return false;
  return new Set(value).size === value.length;
}

const ENTRY_FIELDS = new Set(['id', 'agent', 'decisions', 'epics', 'count', 'left', 'expires', 'granted_by',
  'granted_at', 'token_sha256', 'revoked_by', 'revoked_at', 'note']);

function checkEntryShape(raw: Record<string, unknown>, at: string): void {
  for (const key of Object.keys(raw)) {
    if (!ENTRY_FIELDS.has(key)) invalidStore(`${at}: unknown field ${key}`);
  }
  if (typeof raw.id !== 'string' || !MANDATE_ID.test(raw.id)) invalidStore(`${at}: id must be M<n>`);
  if (typeof raw.agent !== 'string' || !AGENT_NAME.test(raw.agent) || raw.agent === FALLBACK_AGENT) {
    invalidStore(`${at}: agent must be a plain agent name other than ${FALLBACK_AGENT}`);
  }
  const isDecision = (item: string) => (MANDATE_DECISIONS as readonly string[]).includes(item);
  if (!stringList(raw.decisions, isDecision)) invalidStore(`${at}: decisions must be a list of move and/or drop`);
  if (!stringList(raw.epics, (item) => EPIC_ID.test(item))) invalidStore(`${at}: epics must be a list of E<n> ids`);
}

function checkEntryBounds(raw: Record<string, unknown>, at: string): void {
  if (!Number.isInteger(raw.count) || (raw.count as number) < 1 || (raw.count as number) > 100) {
    invalidStore(`${at}: count must be a whole number from 1 to 100`);
  }
  if (!Number.isInteger(raw.left) || (raw.left as number) < 0 || (raw.left as number) > (raw.count as number)) {
    invalidStore(`${at}: left must be a whole number from 0 to count`);
  }
  if (!isIsoTime(raw.expires)) invalidStore(`${at}: expires must be an ISO time`);
  if (!isText(raw.granted_by)) invalidStore(`${at}: granted_by must be a nonempty string`);
  if (!isIsoTime(raw.granted_at)) invalidStore(`${at}: granted_at must be an ISO time`);
  if (typeof raw.token_sha256 !== 'string' || !TOKEN_SHA256.test(raw.token_sha256)) {
    invalidStore(`${at}: token_sha256 must be 64 lowercase hex characters`);
  }
}

function checkRevocation(raw: Record<string, unknown>, at: string): void {
  if ((raw.revoked_by === undefined) !== (raw.revoked_at === undefined)) {
    invalidStore(`${at}: revoked_by and revoked_at go together`);
  }
  if (raw.revoked_by !== undefined && !isText(raw.revoked_by)) invalidStore(`${at}: revoked_by must be text`);
  if (raw.revoked_at !== undefined && !isIsoTime(raw.revoked_at)) invalidStore(`${at}: revoked_at must be an ISO time`);
  if (raw.note !== undefined && typeof raw.note !== 'string') invalidStore(`${at}: note must be a string`);
  if (raw.note !== undefined && raw.revoked_by === undefined) invalidStore(`${at}: note only follows a revocation`);
}

function entryOf(value: unknown, index: number): Mandate {
  const at = `mandates[${index}]`;
  if (!isRecord(value)) invalidStore(`${at}: must be a mapping`);
  checkEntryShape(value, at);
  checkEntryBounds(value, at);
  checkRevocation(value, at);
  return {
    id: value.id as string,
    agent: value.agent as string,
    decisions: [...(value.decisions as MandateDecision[])],
    epics: [...(value.epics as string[])],
    count: value.count as number,
    left: value.left as number,
    expires: value.expires as string,
    grantedBy: value.granted_by as string,
    grantedAt: value.granted_at as string,
    tokenSha256: value.token_sha256 as string,
    ...(value.revoked_by !== undefined ? { revokedBy: value.revoked_by as string } : {}),
    ...(value.revoked_at !== undefined ? { revokedAt: value.revoked_at as string } : {}),
    ...(value.note !== undefined ? { note: value.note as string } : {}),
  };
}

function parseStore(text: string): Mandate[] {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (error) {
    invalidStore(`not valid YAML: ${(error as Error).message.split('\n')[0]}`);
  }
  if (!isRecord(doc)) invalidStore('must be a mapping with version and mandates');
  for (const key of Object.keys(doc)) {
    if (key !== 'version' && key !== 'mandates') invalidStore(`unknown field ${key}`);
  }
  if (doc.version !== 1) invalidStore('version must be 1');
  if (!Array.isArray(doc.mandates)) invalidStore('mandates must be a list');
  const mandates = doc.mandates.map(entryOf);
  const ids = new Set(mandates.map((mandate) => mandate.id));
  if (ids.size !== mandates.length) invalidStore('mandate ids must be unique');
  return mandates;
}

/** The store text; only a missing file is undefined, any other read error refuses (fail closed). */
function readStoreText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    invalidStore(`cannot be read (${code ?? 'unknown error'})`);
  }
}

/** Every mandate in the store; an absent file is an empty store, an unreadable or invalid file refuses. */
export function readMandates(root: string): Mandate[] {
  const text = readStoreText(path.join(root, MANDATES_PATH));
  if (text === undefined) return [];
  return parseStore(text);
}

function toRaw(mandate: Mandate): Record<string, unknown> {
  return {
    id: mandate.id,
    agent: mandate.agent,
    decisions: mandate.decisions,
    epics: mandate.epics,
    count: mandate.count,
    left: mandate.left,
    expires: mandate.expires,
    granted_by: mandate.grantedBy,
    granted_at: mandate.grantedAt,
    token_sha256: mandate.tokenSha256,
    ...(mandate.revokedBy !== undefined ? { revoked_by: mandate.revokedBy } : {}),
    ...(mandate.revokedAt !== undefined ? { revoked_at: mandate.revokedAt } : {}),
    ...(mandate.note !== undefined ? { note: mandate.note } : {}),
  };
}

export function writeMandates(root: string, mandates: Mandate[]): void {
  const doc = { version: 1, mandates: mandates.map(toRaw) };
  const text = stringify(doc, { lineWidth: 0 });
  parseStore(text);
  writeTextAtomic(path.join(root, MANDATES_PATH), text);
}

/** The state of a mandate for the list: revoked, else expired, else spent, else active. */
export function mandateState(mandate: Mandate, now: Date = new Date()): MandateState {
  if (mandate.revokedAt !== undefined) return 'revoked';
  if (Date.parse(mandate.expires) <= now.getTime()) return 'expired';
  if (mandate.left === 0) return 'spent';
  return 'active';
}

/** An epic id the store accepts: E followed by a number without a leading zero. */
export function isMandateEpicId(id: string): boolean {
  return EPIC_ID.test(id);
}

/** A grantable agent name: a plain name that `agentEnvironment()` keeps, and not the fallback `agent`. */
export function isMandateAgentName(name: string): boolean {
  return AGENT_NAME.test(name) && name !== FALLBACK_AGENT;
}

function nextId(mandates: Mandate[]): string {
  const numbers = mandates.map((mandate) => Number(mandate.id.slice(1)));
  return `M${Math.max(0, ...numbers) + 1}`;
}

/** Adds a mandate; returns it and its token, which is not stored and is shown once. */
export function addMandate(mandates: Mandate[], grant: Omit<Mandate, 'id' | 'left' | 'tokenSha256'>):
  { mandate: Mandate; token: string } {
  const token = newToken();
  const mandate: Mandate = {
    id: nextId(mandates),
    ...grant,
    left: grant.count,
    tokenSha256: tokenDigestHex(token),
  };
  mandates.push(mandate);
  return { mandate, token };
}

export function findMandate(mandates: Mandate[], id: string): Mandate {
  const found = mandates.find((mandate) => mandate.id === id);
  if (!found) {
    throw new SdlcError('unknown_mandate', { key: 'error.unknown_mandate', params: { id } });
  }
  return found;
}

/** The list view of a mandate: its bounds and state, never the token or its digest. */
export interface MandateView {
  id: string;
  agent: string;
  decisions: MandateDecision[];
  epics: string[];
  count: number;
  left: number;
  expires: string;
  grantedBy: string;
  grantedAt: string;
  state: MandateState;
  revokedBy?: string;
  revokedAt?: string;
}

export function mandateView(mandate: Mandate, now: Date = new Date()): MandateView {
  return {
    id: mandate.id,
    agent: mandate.agent,
    decisions: mandate.decisions,
    epics: mandate.epics,
    count: mandate.count,
    left: mandate.left,
    expires: mandate.expires,
    grantedBy: mandate.grantedBy,
    grantedAt: mandate.grantedAt,
    state: mandateState(mandate, now),
    ...(mandate.revokedBy !== undefined ? { revokedBy: mandate.revokedBy } : {}),
    ...(mandate.revokedAt !== undefined ? { revokedAt: mandate.revokedAt } : {}),
  };
}

export type MandateRefusal = 'mandate_token_invalid' | 'mandate_revoked' | 'mandate_expired' | 'mandate_spent'
  | 'mandate_decision_not_allowed' | 'mandate_out_of_scope' | 'mandate_item_not_open';

/** Where a mandated move would leave the item: an epic id, or none when the item beside it has no epic. */
export interface MoveTarget {
  epic?: string;
}

export interface MandateUse {
  agent: string | undefined;
  token: string | undefined;
  decision: MandateDecision;
  item: { status: string; epic?: string };
  /** A move: the epic the item would end up in. */
  target?: MoveTarget;
}

/** A refusal; `target` marks a move whose destination is outside the mandate, with that epic if it has one. */
export type MandateOutcome = { mandate: Mandate } | { refusal: MandateRefusal; target?: MoveTarget };

function covers(mandate: Mandate, epic: string | undefined): boolean {
  return epic !== undefined && mandate.epics.includes(epic);
}

/**
 * The mandate a use may act under, or the refusal code. The token must match a mandate of the calling agent (an
 * ended mandate still matches, so its own reason is reported); then revoked, expired, spent, decision not allowed,
 * item's epic not covered, a move's destination epic not covered, item not open, in that order. The fallback name
 * `agent` and a missing token never match.
 */
export function authorizeMandate(mandates: Mandate[], use: MandateUse, now: Date = new Date()): MandateOutcome {
  const agent = use.agent;
  if (agent === undefined || agent === FALLBACK_AGENT || !use.token) return { refusal: 'mandate_token_invalid' };
  const presented = tokenDigest(use.token);
  const mandate = mandates.find((entry) => entry.agent === agent && digestMatches(presented, entry.tokenSha256));
  if (!mandate) return { refusal: 'mandate_token_invalid' };
  const state = mandateState(mandate, now);
  if (state === 'revoked') return { refusal: 'mandate_revoked' };
  if (state === 'expired') return { refusal: 'mandate_expired' };
  if (state === 'spent') return { refusal: 'mandate_spent' };
  if (!mandate.decisions.includes(use.decision)) return { refusal: 'mandate_decision_not_allowed' };
  if (!covers(mandate, use.item.epic)) return { refusal: 'mandate_out_of_scope' };
  if (use.target && !covers(mandate, use.target.epic)) return { refusal: 'mandate_out_of_scope', target: use.target };
  if (use.item.status !== 'open') return { refusal: 'mandate_item_not_open' };
  return { mandate };
}