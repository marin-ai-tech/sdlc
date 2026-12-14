import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ChangeRef } from '../core/changes.js';
import type { A2aDialect } from '../core/executors.js';
import { readText } from '../core/fs-utils.js';
import type { TaskItem } from '../core/task-contract.js';

/**
 * E30 wave 2: the message `sdlc board send` gives an A2A agent. The text brief carries the whole task contract in
 * words (the task, every requirement and scenario in full, the plan's files and proof lines as written, the
 * forbidden paths, the previous attempt's reasons); the metadata carries the `sdlc.task/1` item itself. The token is
 * never part of it: callA2a puts it in the header only.
 */

const SPEC_LIMIT = 256 * 1024;
const REVIEW_SKILLS = ['review', 'adversarial-review'];

export interface BriefInput {
  ref: ChangeRef;
  item: TaskItem;
  skill: string;
  dialect: A2aDialect;
  workspace: string;
  base: string;
  previousReasons: string[];
}

function specFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return specFiles(full);
    return entry.isFile() && entry.name.endsWith('.md') ? [full] : [];
  }).sort();
}

/** Every delta spec of the change verbatim, up to SPEC_LIMIT characters in all. */
function specText(ref: ChangeRef): string[] {
  const out: string[] = [];
  let size = 0;
  for (const file of specFiles(path.join(ref.dir, 'specs'))) {
    const text = readText(file) ?? '';
    if (size + text.length > SPEC_LIMIT) {
      out.push('[the remaining spec files are left out: the brief keeps at most 256 KiB of spec text]');
      break;
    }
    size += text.length;
    out.push(`### ${path.relative(ref.dir, file).replace(/\\/g, '/')}`, '', text.trimEnd(), '');
  }
  return out;
}

function list(items: string[]): string[] {
  return items.length === 0 ? ['- (none)'] : items.map((entry) => `- ${entry}`);
}

export function briefText(input: BriefInput): string {
  const { item } = input;
  return [
    `# Task ${item.task.id} of change ${item.change} (risk ${item.risk})`,
    '',
    item.task.text,
    '',
    ...(input.previousReasons.length > 0
      ? ['## The previous attempt ended with these reasons', '', ...list(input.previousReasons), ''] : []),
    '## Requirements and scenarios', '',
    ...specText(input.ref),
    '## Files the plan names', '', ...list(item.plan.files), '',
    '## Proof', '', ...list(item.plan.proof), '',
    '## Checks', '', ...list(item.checks.map((check) => `${check.name}: ${check.run}`)), '',
    '## Never change these paths', '', ...list(item.forbidden), '',
    '## How to return the work',
    '',
    'Leave your changes in the working tree of your workspace. Do not commit: sdlc commits the result itself.',
    '',
  ].join('\n');
}

/** The A2A `SendMessage` params for one task. */
export function sendParams(input: BriefInput): Record<string, unknown> {
  const metadata: Record<string, unknown> = { sdlc: input.item };
  if (input.dialect === 'reckon') {
    // Reckon serve takes `base` only for its review skills and refuses it with rescue (E2E run 2, B362).
    const base = REVIEW_SKILLS.includes(input.skill) ? { base: input.base } : {};
    metadata.reckon = { skill: input.skill, cwd: input.workspace, ...base };
  } else {
    metadata.skill = input.skill;
  }
  return {
    message: {
      messageId: `sdlc-${crypto.randomUUID()}`,
      role: 'ROLE_USER',
      parts: [{ text: briefText(input) }],
      metadata,
    },
    configuration: { returnImmediately: true },
  };
}
