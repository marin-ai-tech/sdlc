import * as path from 'node:path';
import { t } from '../core/i18n.js';
import { loadProject, recordChangeEvent, type ProjectContext } from '../cli/context.js';
import { c, line, printJson, reportFailure, warn } from '../cli/output.js';
import { emitNextHint, resolveNext } from '../cli/next-hint.js';
import { agentEnvironment } from '../core/agent-env.js';
import {
  provenance, readChangeState, type ApprovalRecord, type ChangeState, type GateState, type ReleaseCheckRecord,
} from '../core/change-state.js';
import { resolveChange, type ChangeRef } from '../core/changes.js';
import { ALL_GATES, APPROVAL_GATES, type ApprovalGateId, type GateId, type SdlcConfig } from '../core/config.js';
import { nextSeq } from '../core/decision-order.js';
import { baseDigests, readChangeDeltas } from '../core/deltas.js';
import { SdlcError } from '../core/errors.js';
import { assertExpectedDigest, parseExpectedOption } from '../core/expected-digest.js';
import { humanCommandFix } from '../core/human-command.js';
import { defaultBaseRef, formatIdentity, gitIdentity } from '../core/git.js';
import { cleanReviewHead } from '../core/review-commit.js';
import { approvalEmails, changeAuthors, checkApproval, readRolesFile, type RolesFile } from '../core/roles.js';
import { assertByAllowed, sameApprover } from '../core/approval-quorum.js';
import { evaluateChange, type GateEvaluation, type LifecycleView } from '../core/lifecycle.js';
import { recordAwaiting } from '../core/awaiting.js';
import { changeMarkdown, tryStampArtifacts, type StampAttempt } from '../core/stamp.js';
import { captureCheckpoint, recordCheckpoint } from '../core/checkpoint.js';
import { assertSnapshotContent } from '../core/approval-snapshot.js';
import type { CapturedDigest, DigestCapture } from '../core/digest.js';
import { assertChangedSinceRework } from '../core/approval-hygiene.js';
import { assertQuestionsAnswered } from '../core/answers.js';
import { assertDebateRecorded } from '../core/debate.js';
import { assertJudgeCleared } from '../core/judge-gate.js';
import { validateOne, type ValidationIssue } from '../core/validate-change.js';
import { effectiveGates } from '../core/rework.js';
import { assertGateWritable } from '../core/opaque-decisions.js';
import { presentGateApproval } from './gate-approval-output.js';
import { gateReleaseChecks } from './gate-release-step.js';

/**
 * Gate decisions: approve, reject, waive, and the test lock. These record
 * human judgment, so they refuse to run inside an agent session (separation of
 * duties: "the agent that wrote the code has no way to approve it").
 */
export function assertHuman(config: SdlcConfig, action: string): void {
  const agent = agentEnvironment();
  if (agent && config.enforcement.forbidAgentApprovals) {
    throw new SdlcError(
      'agent_cannot_approve',
      { key: 'error.sdlc_x_records_a_human_decision_and_cannot_run_i', params: { action: action, agent: agent } },
      humanCommandFix(action, config.cli)
    );
  }
}

function resolveIdentity(root: string, by: string | undefined): string {
  const identity = by ?? formatIdentity(gitIdentity(root));
  if (!identity) {
    throw new SdlcError(
      'no_identity',
      { key: 'error.cannot_tell_who_is_deciding_git_user_name_user_e' },
      { key: 'fix.set_them_with_git_config_user_email_you_example_' }
    );
  }
  return identity;
}

function assertRoleMember(config: SdlcConfig, role: string, identity: string): void {
  const members = config.roles[role];
  if (!members || members.length === 0) return;
  const lower = identity.toLowerCase();
  const ok = members.some((m) => lower.includes(m.toLowerCase()));
  if (!ok) {
    throw new SdlcError(
      'not_in_role',
      { key: 'error.x_is_not_listed_under_roles_x_in_openspec_sdlc_y', params: { identity: identity, role: role } },
      { key: 'fix.ask_one_of_x', params: { p1: members.join(', ') } }
    );
  }
}

export function roleDecision(root: string, config: SdlcConfig, roles: RolesFile, gate: ApprovalGateId,
  state: ReturnType<typeof readChangeState>, requested: string | undefined, separation: boolean) {
  const email = gitIdentity(root).email ?? '';
  const accepted = [...config.gates[gate].approvers, ...config.gates[gate].highRiskApprovers];
  const held = accepted.filter((role) => roles.roles[role]?.some((id) => roles.people.some((p) => p.id === id
    && p.emails.includes(email.toLowerCase()))));
  const role = requested ?? held[0] ?? accepted[0] ?? 'approver';
  const approvals = separation ? approvalEmails(state) : {};
  const authors = separation ? changeAuthors(root, config.review.base ?? defaultBaseRef(root)) : [];
  const check = checkApproval(roles, { gate, roles: requested ? [requested] : accepted, email, authors,
    approvals });
  if (requested && !accepted.includes(requested)) {
    throw new SdlcError(
      'missing_role',
      { key: 'error.role_x_cannot_approve_x', params: { requested: requested, gate: gate } }
    );
  }
  if (!check.allowed) {
    const eligible = roles.people.filter((person) => checkApproval(roles, { gate, roles: accepted,
      email: person.emails[0], authors, approvals }).allowed).map((person) => person.name);
    throw new SdlcError(
      check.refusals[0].rule,
      { key: 'error.refusal_detail', params: { detail: check.refusals.map((r) => r.ref) } },
      { key: 'fix.ask_one_of_x', params: { p1: eligible.length ? eligible.join(', ') : { key: 'roles.noEligible' } } }
    );
  }
  return { role, person: check.person!.id };
}

export function approvalIdentity(root: string, roles: RolesFile | undefined, by: string | undefined): string {
  if (!roles) return resolveIdentity(root, by);
  const email = gitIdentity(root).email;
  if (!email) throw new SdlcError('no_identity', { key: 'error.git_user_email_is_required_with_roles_yaml' });
  if (by) {
    const claimed = /<([^>]+)>/.exec(by)?.[1] ?? by;
    if (claimed.toLowerCase() !== email.toLowerCase()) {
      throw new SdlcError('by_mismatch', { key: 'error.by_email_must_match_git_user_email' });
    }
  }
  const person = roles.people.find((candidate) => candidate.emails.includes(email.toLowerCase()));
  if (!person) throw new SdlcError('unknown_person', { key: 'error.x_is_not_in_roles_yaml', params: { email: email } });
  return `${person.name} <${email}>`;
}

export function parseGate(value: string, allowed: readonly string[]): GateId {
  if (!allowed.includes(value)) {
    throw new SdlcError(
      'invalid_gate',
      { key: 'error.unknown_gate_x_gates_x', params: { value: value, p2: allowed.join(', ') } }
    );
  }
  return value as GateId;
}

/** Top-level markdown files a gate approval covers (delta specs are never stamped). */
function approvedFiles(view: LifecycleView, gate: ApprovalGateId, changeDir: string): string[] {
  if (gate === 'review') return ['review.md'];
  if (gate === 'release') return ['review.md', 'release.md'];
  const covered = view.gates.find((g) => g.id === gate)?.artifacts ?? [];
  const topLevel = new Set(changeMarkdown(changeDir));
  return view.artifacts.filter((a) => covered.includes(a.id)).flatMap((a) => a.files).filter((f) => topLevel.has(f));
}

export interface DecisionOptions {
  change?: string;
  expectDigest?: string[];
  as?: string;
  note?: string;
  by?: string;
  json?: boolean;
}

function approvalRole(
  config: SdlcConfig, roles: RolesFile | undefined, root: string,
  gate: ApprovalGateId, state: ReturnType<typeof readChangeState>,
  requested: string | undefined, missing: string[],
): { role: string; person?: string } {
  const gateConfig = config.gates[gate];
  const allowed = [...gateConfig.approvers, ...gateConfig.highRiskApprovers];
  const decided = roles ? roleDecision(root, config, roles, gate, state, requested, true) : undefined;
  const suggested = missing.map((value) => value.split(' | ')[0]).find((value) => allowed.includes(value));
  const role = decided?.role ?? requested ?? suggested ?? gateConfig.approvers[0] ?? 'approver';
  if (allowed.length && !allowed.includes(role)) {
    throw new SdlcError(
      'invalid_role',
      { key: 'error.role_x_does_not_approve_the_x_gate_roles_x', params: { role: role, gate: gate, p3: allowed.join(', ') } }
    );
  }
  return { role, person: decided?.person };
}

interface ApprovalFields {
  role: string;
  person: string | undefined;
  identity: string;
  digest: string;
  note?: string;
  /** The release checks that passed (release gate with `release.mcp` only). */
  checks?: ReleaseCheckRecord[];
  /** The clean commit a review decision was made on (review gate only). */
  reviewCommit?: string;
}

/** The approval as recorded: who, in which role, what they signed, and its place in the record's decision order. */
function approvalRecord(
  ctx: ProjectContext, ref: ChangeRef, state: ChangeState, gate: ApprovalGateId, fields: ApprovalFields,
): ApprovalRecord {
  const reviewCommit = fields.reviewCommit;
  return {
    role: fields.role,
    by: fields.identity,
    ...(fields.person ? { person: fields.person } : {}),
    at: new Date().toISOString(),
    seq: nextSeq(state),
    digest: fields.digest,
    ...(reviewCommit ? { reviewCommit } : {}),
    ...(fields.note ? { note: fields.note } : {}),
    ...(fields.checks ? { checks: fields.checks } : {}),
    ...(gate === 'spec' ? { base: baseDigests(ctx.paths, readChangeDeltas(ref.dir)) } : {}),
    ...provenance(ctx.stamp),
  };
}

export interface ApprovalWork {
  ctx: ProjectContext;
  ref: ChangeRef;
  gate: ApprovalGateId;
  view: LifecycleView;
  evaluation: GateEvaluation;
  state: ChangeState;
  role: string;
  person?: string;
  identity: string;
  digest: string;
  opts: DecisionOptions;
  snapshot?: CapturedDigest;
  initialTree?: string;
  stamping?: StampAttempt;
  replacedRoles?: string[];
  /** Review gate: the commit the decision is bound to, or null when the tree outside openspec/ was not clean. */
  reviewCommit?: string | null;
}

function prepareApproval(gateArg: string, opts: DecisionOptions): ApprovalWork {
  const ctx = loadProject();
  const gate = parseGate(gateArg, APPROVAL_GATES) as ApprovalGateId;
  assertHuman(ctx.config, 'approve');
  assertByAllowed(ctx.config.gates[gate], readRolesFile(ctx.root) !== undefined, opts.by);
  const expected = parseExpectedOption(opts.expectDigest);
  const ref = resolveChange(ctx.paths, opts.change);
  const { view, evaluation, capture, initialTree, state } = approvalSource(ctx, ref, gate, expected);
  assertApprovalReady(gate, evaluation);
  const roles = readRolesFile(ctx.root);
  const { role, person } = approvalRole(ctx.config, roles, ctx.root, gate, state, opts.as, evaluation.missingRoles);
  const identity = approvalIdentity(ctx.root, roles, opts.by);
  if (!roles) assertRoleMember(ctx.config, role, identity);
  return { ctx, ref, gate, view, evaluation, state, role, person, identity, digest: evaluation.digest!, opts,
    snapshot: capture.get(evaluation.digest!), initialTree };
}

function approvalSource(ctx: ProjectContext, ref: ChangeRef, gate: ApprovalGateId, expected: string | undefined) {
  const rawGate = gate === 'review' || gate === 'release';
  const capture: DigestCapture = new Map();
  const first = evaluateChange(ctx.root, ref, ctx.config,
    { withQa: gate === 'qa', ...(!rawGate ? { capture } : {}) });
  assertExpectedDigest(expected, ref.id, first.gates.find((item) => item.id === gate)!);
  assertGateWritable(readChangeState(ref.dir), ref.id, gate, ctx.config.cli);
  if (rawGate) {
    // The expected digest comes before the awaiting record, so a refusal records nothing; the comparison after the
    // second evaluation below catches edits made between the two.
    assertExpectedDigest(expected, ref.id, first.gates.find((item) => item.id === gate)!);
    recordAwaiting(ctx.root, ctx.config, first, ctx.stamp);
  }
  const initialTree = rawGate ? captureCheckpoint(ctx.root)?.ordinaryTree : undefined;
  const view = rawGate ? evaluateChange(ctx.root, ref, ctx.config, { capture }) : first;
  const evaluation = view.gates.find((item) => item.id === gate)!;
  assertExpectedDigest(expected, ref.id, evaluation);
  if (!rawGate) recordAwaiting(ctx.root, ctx.config, view, ctx.stamp);
  const state = readChangeState(ref.dir);
  return { view, evaluation, capture, initialTree, state };
}

function assertApprovalReady(gate: ApprovalGateId, evaluation: GateEvaluation): void {
  if (evaluation.status === 'blocked') {
    throw new SdlcError('gate_blocked', {
      key: 'error.the_x_gate_cannot_be_approved_yet_x',
      params: { gate, evaluation_reason: evaluation.reason ?? '' },
    });
  }
  if (!evaluation.digest) {
    throw new SdlcError('gate_not_ready', { key: 'error.nothing_to_approve_for_the_x_gate_yet', params: { gate } });
  }
}

function reportExistingApproval(work: ApprovalWork): boolean {
  const { ctx, state, gate, identity, person, role, digest, evaluation, ref, opts } = work;
  const existing = effectiveGates(state)[gate]?.approvals?.find((approval) =>
    sameApprover(approval, identity, person) && approval.role === role && approval.digest === digest);
  if (!existing || evaluation.status === 'rejected' || evaluation.status === 'stale') return false;
  // A review approved before the work was committed is recorded again once the tree is clean, to bind its commit.
  if (gate === 'review' && existing.reviewCommit === undefined && cleanReviewHead(ctx.root)) return false;
  const review = gate === 'review' ? { reviewCommit: existing.reviewCommit ?? null } : {};
  if (opts.json) printJson({ change: ref.id, gate, role, by: identity, digest, alreadyApproved: true, ...review });
  else line(t('gate.alreadyApproved', { gate, identity, role, digest }));
  return true;
}

function checkApprovalArtifacts(work: ApprovalWork): ValidationIssue[] {
  const { ctx, ref, state, gate, digest, opts } = work;
  assertChangedSinceRework(state, gate, digest, opts.note);
  assertQuestionsAnswered(ctx.config, ref.id, ref.dir, state, gate);
  assertDebateRecorded(ctx.config, ref.dir, gate);
  assertJudgeCleared(ctx.config, state, gate, digest);
  const validation = gate === 'spec' ? validateOne(ctx, ref) : undefined;
  if (validation && !validation.valid) {
    const errors = validation.issues.filter((issue) => issue.level === 'error');
    throw new SdlcError('spec_invalid', errors.map((issue) => issue.message).join('\n'));
  }
  return validation?.issues.filter((issue) => issue.level === 'warning') ?? [];
}

function assertApprovalUnchanged(work: ApprovalWork): void {
  const { ctx, ref, gate, digest } = work;
  const current = evaluateChange(ctx.root, ref, ctx.config, { withQa: gate === 'qa' });
  assertExpectedDigest(digest, ref.id, current.gates.find((item) => item.id === gate)!);
}

function persistApproval(work: ApprovalWork, warnings: ValidationIssue[], checks?: ReleaseCheckRecord[]): void {
  const { ctx, ref, gate, opts, view } = work;
  assertApprovalUnchanged(work);
  let recorded = false;
  const writeRecord = (): void => {
    recordApproval(work, warnings, checks);
    recorded = true;
  };
  recordCheckpoint(ctx.root, ref.id, gate, (snapshot) => {
    assertSnapshotContent(ctx.root, ref.dir, gate, snapshot, work.snapshot,
      view.tasks.file ?? 'tasks.md', work.initialTree);
    assertApprovalUnchanged(work);
  }, work.snapshot?.files.map((file) => path.relative(ctx.root, path.join(ref.dir, file.path))), writeRecord);
  if (!recorded) writeRecord();
  const stamping = tryStampArtifacts(ref.dir, approvedFiles(view, gate, ref.dir), ctx.stamp,
    () => assertApprovalUnchanged(work));
  work.stamping = stamping;
  if (stamping.error && !opts.json) warn(t('warn.approvalProvenance', { error: stamping.error }));
}

function recordApproval(work: ApprovalWork, warnings: ValidationIssue[], checks?: ReleaseCheckRecord[]): void {
  const { ctx, ref, state, gate, identity, person, role, digest, opts } = work;
  assertApprovalUnchanged(work);
  const current: GateState = state.gates[gate] ?? {};
  work.replacedRoles = [...new Set((current.approvals ?? [])
    .filter((approval) => sameApprover(approval, identity, person) && approval.role !== role)
    .map((approval) => approval.role))];
  const approvals = (current.approvals ?? []).filter((approval) => !sameApprover(approval, identity, person));
  const reviewCommit = gate === 'review' ? cleanReviewHead(ctx.root) : undefined;
  if (gate === 'review') work.reviewCommit = reviewCommit ?? null;
  approvals.push(approvalRecord(ctx, ref, state, gate,
    { role, person, identity, digest, note: opts.note, checks, reviewCommit }));
  state.gates[gate] = { ...current, approvals };
  const note = `role ${role}${opts.note ? `: ${opts.note}` : ''}`;
  const detail = `${note}${warnings.length ? `; ${warnings.length} validation warning(s)` : ''}`;
  recordChangeEvent(ctx, ref, state, `gate.${gate}.approved`, identity, detail, { digest });
}

function releaseChecks(work: ApprovalWork) {
  return gateReleaseChecks(work.ctx.config, work.ctx.root, work.ref.id, work.gate);
}

export async function approveCommand(gateArg: string, opts: DecisionOptions): Promise<void> {
  try {
    const work = prepareApproval(gateArg, opts);
    if (reportExistingApproval(work)) return;
    const warnings = checkApprovalArtifacts(work);
    const checks = await releaseChecks(work);
    persistApproval(work, warnings, checks);
    presentGateApproval(work, warnings, checks);
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

export async function rejectCommand(gateArg: string, opts: DecisionOptions): Promise<void> {
  try {
    const work = prepareDecision(gateArg, opts, 'reject');
    const { ctx, ref, state, gate, identity } = work;
    const digest = recordRejection(work);
    recordChangeEvent(ctx, ref, state, `gate.${gate}.rejected`, identity, opts.note, digest ? { digest } : {});
    presentDecision(work, 'rejected');
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

export async function waiveCommand(gateArg: string, opts: DecisionOptions): Promise<void> {
  try {
    const work = prepareDecision(gateArg, opts, 'waive');
    const { ctx, ref, state, gate, identity } = work;
    state.gates[gate] = {
      ...(state.gates[gate] ?? {}),
      waived: {
        by: identity, at: new Date().toISOString(), seq: nextSeq(state), note: work.opts.note, ...provenance(ctx.stamp),
      },
    };
    recordChangeEvent(ctx, ref, state, `gate.${gate}.waived`, identity, opts.note);
    presentDecision(work, 'waived');
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

interface DecisionWork {
  ctx: ProjectContext;
  ref: ChangeRef;
  state: ChangeState;
  gate: GateId;
  identity: string;
  opts: DecisionOptions & { note: string };
}

function prepareDecision(gateArg: string, opts: DecisionOptions, action: 'waive' | 'reject'): DecisionWork {
  const ctx = loadProject();
  const gate = parseGate(gateArg, action === 'waive' ? ALL_GATES : APPROVAL_GATES);
  assertHuman(ctx.config, action);
  if (!opts.note) {
    const key = action === 'waive' ? 'error.a_waiver_needs_note_why_it_is_part_of_the_audit_'
      : 'error.a_rejection_needs_note_why_so_the_author_knows_w';
    throw new SdlcError('note_required', { key });
  }
  const ref = resolveChange(ctx.paths, opts.change);
  const state = readChangeState(ref.dir);
  const roles = readRolesFile(ctx.root);
  const identity = approvalIdentity(ctx.root, roles, opts.by);
  if (roles && gate !== 'verify') {
    roleDecision(ctx.root, ctx.config, roles, gate, state, opts.as, false);
  }
  assertGateWritable(state, ref.id, gate, ctx.config.cli);
  return { ctx, ref, state, gate, identity, opts: { ...opts, note: opts.note } };
}

function recordRejection(work: DecisionWork): string | undefined {
  const { ctx, ref, state, gate, identity, opts } = work;
  const view = evaluateChange(ctx.root, ref, ctx.config, { withQa: gate === 'qa' });
  const digest = view.gates.find((item) => item.id === gate)?.digest;
  state.gates[gate] = { ...(state.gates[gate] ?? {}), rejection: {
    ...(opts.as ? { role: opts.as } : {}), by: identity, at: new Date().toISOString(), seq: nextSeq(state),
    note: opts.note, ...(digest ? { digest } : {}), ...provenance(ctx.stamp),
  } };
  return digest;
}

function presentDecision(work: DecisionWork, status: 'waived' | 'rejected'): void {
  const { ctx, ref, gate, identity, opts } = work;
  const next = resolveNext(ctx, ref.id);
  if (opts.json) {
    printJson({ change: ref.id, gate, status, by: identity, note: opts.note, ...(next ? { next } : {}) });
    return;
  }
  const text = t(status === 'waived' ? 'gate.waivedLine' : 'gate.rejectedLine', { gate, identity, note: opts.note });
  line(status === 'waived' ? c.yellow(text) : c.red(text));
  emitNextHint(ctx, ref.id);
}

/**
 * Bug-fix protocol: after the reproducing test is committed, lock test files so
 * the fix has to change the code. Locking only restricts the agent, so the
 * agent may do it; unlocking is a human decision.
 */
export async function testsCommand(
  action: string, opts: { change?: string; json?: boolean; by?: string; note?: string },
): Promise<void> {
  try {
    if (action !== 'lock' && action !== 'unlock') {
      throw new SdlcError('invalid_action', { key: 'error.use_sdlc_tests_lock_or_sdlc_tests_unlock' });
    }
    const ctx = loadProject();
    if (action === 'unlock') assertHuman(ctx.config, 'tests unlock');
    const ref = resolveChange(ctx.paths, opts.change);
    const state = readChangeState(ref.dir);
    const identity = opts.by ?? formatIdentity(gitIdentity(ctx.root)) ?? agentEnvironment() ?? 'unknown';
    state.tests_locked = action === 'lock';
    recordChangeEvent(ctx, ref, state, `tests.${action}ed`, identity, action === 'unlock' ? opts.note : undefined);
    if (opts.json) return printJson({ change: ref.id, testsLocked: state.tests_locked });
    line(action === 'lock'
      ? c.green(t('tests.locked', { change: ref.id }))
      : c.green(t('tests.unlocked', { change: ref.id })));
  } catch (error) {
    reportFailure(error, opts.json);
  }
}
