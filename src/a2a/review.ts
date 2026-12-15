import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { callA2a } from './client.js';
import { highestFinding, parseReviewReport, passSection, withPass } from './review-pass.js';
import { a2aExecutor } from './send.js';
import { parseA2aTask, type A2aTask } from './task.js';
import type { ProjectContext } from '../cli/context.js';
import { TERMINAL_STATES } from '../core/board-a2a.js';
import { changeBase } from '../core/change-base.js';
import { resolveChange, type ChangeRef } from '../core/changes.js';
import { SdlcError } from '../core/errors.js';
import type { Executor } from '../core/executors.js';
import { readText, writeTextAtomic } from '../core/fs-utils.js';
import { git } from '../core/git.js';
import { appendLog } from '../core/log.js';

/**
 * `sdlc review a2a` (E30 B360): one review pass by an A2A agent. sdlc sends the diff and the change's spec, plan and
 * design text with the finding format, waits for the task, and writes the answer as its own pass section of
 * review.md. Nothing else changes: the pass moves no gate and edits no other section or file.
 */

const DIFF_LIMIT = 1024 * 1024;
const TEXT_LIMIT = 256 * 1024;
/** Reckon's review text stays well under the 32767 characters of a Windows command line. */
const RECKON_TEXT_LIMIT = 20_000;
const POLL_MS = 2_000;
const FORMAT = [
  'Answer in this format and nothing else. For each finding:',
  '',
  '### F<n> [important|nit|pre-existing][<pass>] <title>',
  '- Where: <file:line>',
  '- Detail: <what is wrong and why>',
  '- Fix: <what to change>',
  '',
  'If there is nothing to report, answer with the single line NO FINDINGS.',
];

export interface ReviewOptions {
  change?: string;
  executor: string;
  skill?: string;
  wait?: string;
  base?: string;
}

export interface ReviewResult {
  change: string;
  executor: string;
  a2aTask: string;
  findings: number;
  raw: number;
}

/** Spec, plan and design up to `limit` characters; a file past it is named by its path, never cut silently. */
function changeText(root: string, ref: ChangeRef, limit: number): string[] {
  const files = [...specFiles(path.join(ref.dir, 'specs')),
    path.join(ref.dir, 'plan.md'), path.join(ref.dir, 'design.md')];
  let size = 0;
  const left: string[] = [];
  const shown = files.flatMap((file) => {
    const text = readText(file);
    if (text === undefined) return [];
    if (size + text.length > limit) {
      left.push(`\`${path.relative(root, file).replace(/\\/g, '/')}\``);
      return [];
    }
    size += text.length;
    return [`### ${path.relative(ref.dir, file).replace(/\\/g, '/')}`, '', text.trimEnd(), ''];
  });
  if (left.length === 0) return shown;
  return [...shown, `Too long for this brief, read in the repository: ${left.join(', ')}.`, ''];
}

function specFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return specFiles(full);
    return entry.isFile() && entry.name.endsWith('.md') ? [full] : [];
  }).sort();
}

function reviewDiff(root: string, base: string): string {
  const diff = git(root, ['diff', '--no-color', '--no-ext-diff', base, 'HEAD', '--']);
  if (!diff.ok) throw new SdlcError('unknown_ref', { key: 'error.unknown_git_ref_x', params: { ref: base } });
  if (Buffer.byteLength(diff.stdout) > DIFF_LIMIT) {
    throw new SdlcError('a2a_review_too_large', { key: 'error.a2a_review_too_large' });
  }
  return diff.stdout;
}

/**
 * The diff goes in the brief, except for Reckon serve: it puts a review's message text on the command line of its
 * review process (E2E run 2: a 67 KB diff failed with "spawn ENAMETOOLONG") and reads the diff itself from the base.
 */
function briefText(ctx: ProjectContext, ref: ChangeRef, diff: string | undefined, base: string): string {
  const diffPart = diff === undefined
    ? [`Read the diff in the repository: \`git diff ${base} HEAD\`.`, '']
    : ['```diff', diff, '```', ''];
  const limit = diff === undefined ? RECKON_TEXT_LIMIT : TEXT_LIMIT;
  return [
    `# Review the change ${ref.id}`, '',
    `Passes: ${ctx.config.review.passes.join(', ')}. Lenses: ${ctx.config.review.lenses.join(', ')}.`,
    `Severities: important blocks the release; nit is minor; pre-existing was there before the change.`, '',
    ...FORMAT, '',
    '## Spec, plan and design', '', ...changeText(ctx.root, ref, limit),
    '## Diff', '', ...diffPart,
  ].join('\n');
}

function params(ctx: ProjectContext, executor: Executor, skill: string, base: string, text: string) {
  const metadata: Record<string, unknown> = executor.dialect === 'reckon'
    ? { reckon: { skill, cwd: fs.realpathSync.native(ctx.root), base } } : { skill };
  return { message: { messageId: `sdlc-${crypto.randomUUID()}`, role: 'ROLE_USER', parts: [{ text }], metadata },
    configuration: { returnImmediately: true } };
}

async function finished(ctx: ProjectContext, executor: Executor, id: string, waitMs: number): Promise<A2aTask> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const task = parseA2aTask(await callA2a(ctx.root, executor.id, 'GetTask', { id }));
    if (TERMINAL_STATES.includes(task.state) || task.state === 'INPUT_REQUIRED') return task;
    if (Date.now() + POLL_MS > deadline) {
      await callA2a(ctx.root, executor.id, 'CancelTask', { id }).catch(() => undefined);
      throw new SdlcError('a2a_timeout', { key: 'error.a2a_timeout' });
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

function waitMs(value?: string): number {
  if (value === undefined) return 600_000;
  const seconds = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new SdlcError('invalid_wait', { key: 'error.a2a_invalid_wait', params: { wait: value } });
  }
  return seconds * 1000;
}

function writePass(ref: ChangeRef, heading: string, report: string): { findings: number; raw: number } {
  const file = path.join(ref.dir, 'review.md');
  const before = readText(file) ?? `# Review: ${ref.id}\n`;
  const parsed = parseReviewReport(report);
  const section = passSection(heading, parsed, highestFinding(before) + 1);
  writeTextAtomic(file, withPass(before, heading, section));
  return { findings: parsed.findings.length, raw: parsed.raw.length };
}

export async function reviewA2a(ctx: ProjectContext, opts: ReviewOptions): Promise<ReviewResult> {
  const executor = a2aExecutor(ctx.root, opts.executor);
  const wait = waitMs(opts.wait);
  const ref = resolveChange(ctx.paths, opts.change);
  const skill = opts.skill ?? executor.reviewSkill ?? 'review';
  const base = changeBase(ctx, ref, opts.base) ?? 'HEAD';
  const diff = reviewDiff(ctx.root, base);
  const sent = parseA2aTask(await callA2a(ctx.root, executor.id, 'SendMessage',
    params(ctx, executor, skill, base,
      briefText(ctx, ref, executor.dialect === 'reckon' ? undefined : diff, base))));
  const entry = { change: ref.id, executor: executor.id, a2aTask: sent.id };
  let task: A2aTask;
  try {
    task = await finished(ctx, executor, sent.id, wait);
  } catch (error) {
    appendLog(ctx.root, ctx.config, { event: 'review.a2a_failed', ...entry,
      detail: error instanceof SdlcError ? error.code : 'a2a_unreachable' });
    throw error;
  }
  if (task.state !== 'COMPLETED') {
    appendLog(ctx.root, ctx.config, { event: 'review.a2a_failed', ...entry, state: task.state });
    throw new SdlcError('a2a_review_failed', { key: 'error.a2a_review_failed', params: { state: task.state } });
  }
  const counts = writePass(ref, `## Pass: a2a:${executor.id}/${skill} (${sent.id})`, task.report ?? '');
  appendLog(ctx.root, ctx.config, { event: 'review.a2a_pass', ...entry,
    detail: `findings ${counts.findings}, raw ${counts.raw}` });
  return { ...entry, ...counts };
}
