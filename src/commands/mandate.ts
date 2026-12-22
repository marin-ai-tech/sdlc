import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { agentEnvironment } from '../core/agent-env.js';
import {
  BACKLOG_PATH,
  itemOrThrow,
  moveBacklogItem,
  readBacklog,
  setBacklogStatus,
  type Backlog,
  type BacklogMove,
} from '../core/backlog.js';
import { assertDecisionRole } from '../core/decision-role.js';
import { SdlcError } from '../core/errors.js';
import { ensureDir } from '../core/fs-utils.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { humanCommandFix } from '../core/human-command.js';
import { ensureLocalIgnore } from '../core/local-ignore.js';
import { appendLog } from '../core/log.js';
import { mandateToken } from '../core/mandate-token.js';
import {
  addMandate,
  authorizeMandate,
  findMandate,
  isMandateAgentName,
  isMandateEpicId,
  MANDATE_DECISIONS,
  MANDATES_LOCK_PATH,
  mandateView,
  readMandates,
  writeMandates,
  type Mandate,
  type MandateDecision,
  type MandateRefusal,
  type MoveTarget,
} from '../core/mandates.js';
import { acquireWriterLock } from '../core/writer-lock.js';
import { t } from '../core/i18n.js';

/**
 * `sdlc mandate` (B382, spec backlog-mandates): a person grants or revokes a bounded mandate for a named agent and
 * lists the mandates; the named agent moves or drops backlog items within its mandate with its token. Grant and
 * revoke are human decisions; move and drop are for the agent alone and keep `backlog move` / `backlog drop` as the
 * person's commands.
 */

type Options = Record<string, unknown> & { json?: boolean };
type Context = ReturnType<typeof loadProject>;

const DAY_MS = 24 * 3600 * 1000;
const MAX_EXPIRY_MS = 30 * DAY_MS;
const LOCK_WAIT_MS = 10_000;

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function run(opts: Options, action: (ctx: Context) => void): void {
  try {
    action(loadProject());
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

/** Runs `action` while holding the mandates writer lock, released whatever happens. */
function withMandatesLock<T>(root: string, action: () => T): T {
  const lock = path.join(root, MANDATES_LOCK_PATH);
  ensureDir(path.dirname(lock));
  ensureLocalIgnore(root, ['mandates.lock', 'mandates.lock.writers/']);
  const lease = acquireWriterLock(lock, LOCK_WAIT_MS);
  try {
    return action();
  } finally {
    lease.release();
  }
}

function person(ctx: Context, command: string): string {
  if (agentEnvironment()) {
    throw new SdlcError(
      'agent_cannot_grant',
      { key: 'error.mandate_grant_is_a_person_decision' },
      humanCommandFix(command, ctx.config.cli),
    );
  }
  return formatIdentity(gitIdentity(ctx.root)) ?? 'unknown';
}

function badBound(bound: string, detail: string): SdlcError {
  return new SdlcError('invalid_option', { key: 'error.mandate_bound', params: { bound, detail } });
}

function grantDecisions(values: string[]): MandateDecision[] {
  if (values.length === 0) throw badBound('--decision', 'at least one of move, drop');
  for (const value of values) {
    if (!(MANDATE_DECISIONS as readonly string[]).includes(value)) throw badBound('--decision', `${value}: move, drop`);
  }
  return MANDATE_DECISIONS.filter((decision) => values.includes(decision));
}

function grantEpics(root: string, values: string[]): string[] {
  if (values.length === 0) throw badBound('--epic', 'at least one existing epic');
  const epics = readBacklog(root).epics.map((epic) => epic.id);
  for (const value of values) {
    if (!epics.includes(value)) throw badBound('--epic', `${value} is not an epic of the backlog`);
    if (!isMandateEpicId(value)) throw badBound('--epic', `${value}: an epic id E<n> without a leading zero`);
  }
  return [...new Set(values)];
}

function grantCount(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) throw badBound('--count', 'a whole number from 1 to 100');
  const count = Number(value);
  if (count < 1 || count > 100) throw badBound('--count', 'a whole number from 1 to 100');
  return count;
}

const DURATION = /^(\d+)(h|d)$/;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;

/** The expiry as an ISO time: a duration (`24h`, `7d`) from now or an ISO time, after now and at most 30 days ahead. */
function grantExpiry(value: string | undefined, now: Date): string {
  if (value === undefined) throw badBound('--expires', 'required: 24h, 7d or an ISO time, at most 30 days ahead');
  const duration = DURATION.exec(value);
  let at: number;
  if (duration) {
    at = now.getTime() + Number(duration[1]) * (duration[2] === 'h' ? 3600 * 1000 : DAY_MS);
  } else if (ISO_TIME.test(value)) {
    at = Date.parse(value);
  } else {
    throw badBound('--expires', `${value}: 24h, 7d or an ISO time`);
  }
  if (!Number.isFinite(at) || at <= now.getTime()) throw badBound('--expires', `${value}: must be in the future`);
  if (at - now.getTime() > MAX_EXPIRY_MS) throw badBound('--expires', `${value}: at most 30 days ahead`);
  return new Date(at).toISOString();
}

function grantAgent(value: string | undefined): string {
  if (value === undefined || !isMandateAgentName(value)) {
    throw badBound('--agent', `${value ?? ''}: a plain agent name (letters, digits, . _ -), not agent`);
  }
  return value;
}

export function mandateGrant(opts: Options): void {
  run(opts, (ctx) => {
    const by = person(ctx, 'mandate grant');
    assertDecisionRole(ctx.root, 'mandate grant');
    const now = new Date();
    const agent = grantAgent(text(opts.agent));
    const decisions = grantDecisions(list(opts.decision));
    const epics = grantEpics(ctx.root, list(opts.epic));
    const count = grantCount(text(opts.count));
    const expires = grantExpiry(text(opts.expires), now);
    const granted = withMandatesLock(ctx.root, () => {
      const mandates = readMandates(ctx.root);
      const added = addMandate(mandates, {
        agent, decisions, epics, count, expires, grantedBy: by, grantedAt: now.toISOString(),
      });
      writeMandates(ctx.root, mandates);
      return added;
    });
    const detail = `${decisions.join(',')} epics ${epics.join(',')} count ${count} expires ${expires}`;
    const grantedDetail = `${granted.mandate.id} ${agent} ${detail}`;
    appendLog(ctx.root, ctx.config, { event: 'mandate.granted', by, detail: grantedDetail }, ctx.stamp);
    if (opts.json) {
      printJson({ mandate: mandateView(granted.mandate), token: granted.token, harness: ctx.stamp });
    } else {
      line(t('mandate.granted', { id: granted.mandate.id, agent }));
      line(t('mandate.tokenOnce', { token: granted.token }));
    }
  });
}

/** The revoke note: optional, trimmed, one line; empty after trimming counts as no note. */
function revokeNote(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (/[\r\n\u2028\u2029]/.test(value)) {
    throw new SdlcError('invalid_option', { key: 'error.x_must_be_one_non_empty_line', params: { name: '--note' } });
  }
  const note = value.trim();
  return note === '' ? undefined : note;
}

export function mandateRevoke(id: string, opts: Options): void {
  run(opts, (ctx) => {
    const by = person(ctx, `mandate revoke ${id}`);
    assertDecisionRole(ctx.root, 'mandate revoke');
    const note = revokeNote(text(opts.note));
    const revoked = withMandatesLock(ctx.root, () => {
      const mandates = readMandates(ctx.root);
      const mandate = findMandate(mandates, id);
      if (mandate.revokedAt !== undefined) {
        throw new SdlcError('mandate_revoked', { key: 'error.mandate_already_revoked', params: { id } });
      }
      mandate.revokedBy = by;
      mandate.revokedAt = new Date().toISOString();
      if (note !== undefined) mandate.note = note;
      else delete mandate.note;
      writeMandates(ctx.root, mandates);
      return mandate;
    });
    const detail = note === undefined ? id : `${id} ${note}`;
    appendLog(ctx.root, ctx.config, { event: 'mandate.revoked', by, detail }, ctx.stamp);
    if (opts.json) printJson({ mandate: mandateView(revoked), harness: ctx.stamp });
    else line(t('mandate.revoked', { id }));
  });
}

export function mandateList(opts: Options): void {
  run(opts, (ctx) => {
    const now = new Date();
    const views = readMandates(ctx.root).map((mandate) => mandateView(mandate, now));
    if (opts.json) {
      printJson({ mandates: views, harness: ctx.stamp });
      return;
    }
    if (views.length === 0) line(t('mandate.none'));
    for (const view of views) {
      line(t('mandate.listLine', {
        id: view.id, agent: view.agent, decisions: (view.decisions as string[]).join(','),
        epics: (view.epics as string[]).join(','), left: view.left, count: view.count,
        expires: view.expires, state: view.state,
      }));
    }
  });
}

function moveTarget(opts: Options): BacklogMove {
  const targets = [
    opts.top && { top: true as const },
    opts.before && { before: text(opts.before)! },
    opts.after && { after: text(opts.after)! },
    opts.epic && { epic: text(opts.epic)! },
  ].filter(Boolean);
  if (targets.length !== 1) {
    throw new SdlcError('invalid_option', { key: 'error.exactly_one_move_target_is_required' });
  }
  return targets[0] as BacklogMove;
}

function refusal(code: MandateRefusal, id: string, decision: MandateDecision, target?: MoveTarget): SdlcError {
  if (target?.epic !== undefined) {
    return new SdlcError(code, { key: 'error.mandate_target_out_of_scope', params: { id, epic: target.epic } });
  }
  if (target) return new SdlcError(code, { key: 'error.mandate_target_no_epic', params: { id } });
  return new SdlcError(code, { key: `error.${code}`, params: { id, decision } });
}

/**
 * The epic a move leaves the item in: its own for --top, the named one, or the epic of the item it is put beside.
 * An unknown item beside it gives no destination: the mandate is checked first, so a wrong token is reported as
 * such, and the move then fails on the unknown item with the use given back.
 */
function moveDestination(backlog: Backlog, item: MoveTarget, to: BacklogMove): MoveTarget | undefined {
  if ('top' in to) return { epic: item.epic };
  if ('epic' in to) return { epic: to.epic };
  const besideId = 'before' in to ? to.before : to.after;
  const beside = backlog.items.find((entry) => entry.id === besideId);
  return beside ? { epic: beside.epic } : undefined;
}

interface UseResult {
  item: ReturnType<typeof moveBacklogItem>;
  mandate: Mandate;
}

/** backlog.md as bytes; a missing file is undefined, an unreadable one is null (never counted as unchanged). */
function backlogBytes(root: string): Buffer | null | undefined {
  try {
    return fs.readFileSync(path.join(root, BACKLOG_PATH));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
  }
}

function sameBytes(before: Buffer | null | undefined, after: Buffer | null | undefined): boolean {
  if (before === null || after === null) return false;
  if (before === undefined || after === undefined) return before === after;
  return before.equals(after);
}

/** Gives the spent use back; a failure here is swallowed so the change's own error is reported. */
function giveBack(root: string, mandates: Mandate[], mandate: Mandate): void {
  mandate.left += 1;
  try {
    writeMandates(root, mandates);
  } catch {
    mandate.left -= 1;
  }
}

/**
 * Checks the mandate and applies the backlog change under the mandates lock. One of the count is spent and written
 * before the change, so a crash between the two loses a use rather than granting a free one (fail closed); a change
 * that throws gives the use back only when backlog.md is byte-identical to its state before the change; a refund that
 * fails keeps the original error. A move (`to`) is checked at its destination epic too.
 */
function useMandate(
  ctx: Context, id: string, decision: MandateDecision, change: () => UseResult['item'], to?: BacklogMove,
): UseResult {
  return withMandatesLock(ctx.root, () => {
    const mandates = readMandates(ctx.root);
    const backlog = readBacklog(ctx.root);
    const item = itemOrThrow(backlog, id);
    const target = to ? moveDestination(backlog, item, to) : undefined;
    const outcome = authorizeMandate(mandates, {
      agent: agentEnvironment(),
      token: mandateToken(),
      decision,
      item,
      ...(target ? { target } : {}),
    });
    if ('refusal' in outcome) throw refusal(outcome.refusal, id, decision, outcome.target);
    const before = backlogBytes(ctx.root);
    outcome.mandate.left -= 1;
    writeMandates(ctx.root, mandates);
    try {
      return { item: change(), mandate: outcome.mandate };
    } catch (error) {
      if (sameBytes(before, backlogBytes(ctx.root))) giveBack(ctx.root, mandates, outcome.mandate);
      throw error;
    }
  });
}

function agentOnly(ctx: Context, decision: MandateDecision, id: string): void {
  if (agentEnvironment()) return;
  throw new SdlcError(
    'mandate_not_agent',
    { key: 'error.mandate_not_agent', params: { decision } },
    { key: 'fix.mandate_not_agent', params: { command: `${ctx.config.cli} backlog ${decision} ${id}` } },
  );
}

function reportUse(ctx: Context, opts: Options, result: UseResult, event: string): void {
  appendLog(ctx.root, ctx.config, {
    event,
    by: formatIdentity(gitIdentity(ctx.root)),
    detail: `${result.item.id} ${result.item.title}`,
    mandate: { id: result.mandate.id, grantedBy: result.mandate.grantedBy },
  }, ctx.stamp);
  if (opts.json) {
    printJson({ item: result.item, mandate: { id: result.mandate.id, left: result.mandate.left }, harness: ctx.stamp });
  } else {
    line(`${result.item.id} ${result.item.title}`);
  }
}

export function mandateMove(id: string, opts: Options): void {
  run(opts, (ctx) => {
    agentOnly(ctx, 'move', id);
    const to = moveTarget(opts);
    const result = useMandate(ctx, id, 'move', () => moveBacklogItem(ctx.root, id, to), to);
    reportUse(ctx, opts, result, 'backlog.moved');
  });
}

export function mandateDrop(id: string, opts: Options): void {
  run(opts, (ctx) => {
    agentOnly(ctx, 'drop', id);
    const note = text(opts.note);
    if (!note) throw new SdlcError('invalid_option', { key: 'error.note_is_required' });
    const result = useMandate(ctx, id, 'drop', () => setBacklogStatus(ctx.root, id, 'dropped', { note }));
    reportUse(ctx, opts, result, 'backlog.dropped');
  });
}
