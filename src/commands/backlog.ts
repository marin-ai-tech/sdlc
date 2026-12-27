import { loadProject, type ProjectContext } from '../cli/context.js';
import { withBacklogLock } from '../core/backlog-lock.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { bar } from '../cli/progress.js';
import { emitNextHint, resolveNext } from '../cli/next-hint.js';
import {
  addBacklogItem,
  addEpic,
  epicProgress,
  moveBacklogItem,
  nextBacklogItem,
  readBacklog,
  setBacklogStatus,
  BACKLOG_STATUSES,
  type BacklogMove,
} from '../core/backlog.js';
import { agentEnvironment } from '../core/agent-env.js';
import {
  CHANGE_KINDS,
  RISK_LEVELS,
  SOURCE_TYPES,
  type ChangeKind,
  type RiskLevel,
} from '../core/change-state.js';
import { SdlcError } from '../core/errors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { humanCommandFix } from '../core/human-command.js';
import { assertDecisionRole } from '../core/decision-role.js';
import { appendLog } from '../core/log.js';
import * as path from 'node:path';
import { assertValidChangeId } from '../core/changes.js';
import { readChangeState } from '../core/change-state.js';
import { writeTextAtomic } from '../core/fs-utils.js';
import { createChange } from './changes.js';
import { t } from '../core/i18n.js';
import { editBacklogItem } from '../core/backlog-edit.js';
import { editEpic } from '../core/backlog-epic-edit.js';
import type { EpicStatus } from '../core/backlog-epic-status.js';

type Options = Record<string, unknown> & { json?: boolean };

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function values(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function run(
  opts: Options,
  action: (ctx: ReturnType<typeof loadProject>) => unknown,
  event?: string
): void {
  try {
    const ctx = loadProject();
    const result = action(ctx);
    if (event) {
      const record = result as { id: string; title: string };
      appendLog(
        ctx.root,
        ctx.config,
        {
          event,
          by: formatIdentity(gitIdentity(ctx.root)),
          detail: `${record.id} ${record.title}`,
        },
        ctx.stamp
      );
    }
    if (opts.json) {
      const key = event?.startsWith('backlog.epic.') ? 'epic' : 'item';
      printJson({ [key]: result ?? null, harness: ctx.stamp });
    } else {
      const message = result
        ? `${(result as { id: string }).id} ${(result as { title: string }).title}`
        : t('backlog.noReady');
      line(message);
    }
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

/** The source `<type> <ref>` from `--source-type` / `--source-ref`, or undefined; refuses a bad pair or type. */
function sourceFromOptions(opts: Options): string | undefined {
  const sourceType = text(opts.sourceType);
  const rawRef = text(opts.sourceRef);
  // A retry that differs only in surrounding spaces or Unicode form is the same source.
  const sourceRef = rawRef === undefined ? undefined : rawRef.trim().normalize('NFC');
  const sourcePairOk = !!sourceType === !!sourceRef;
  const sourceTypeOk =
    !sourceType || SOURCE_TYPES.includes(sourceType as (typeof SOURCE_TYPES)[number]);
  if (!sourcePairOk || !sourceTypeOk) {
    throw new SdlcError(
      'invalid_option',
      { key: 'error.source_type_and_reference_must_be_valid_and_supp' }
    );
  }
  return sourceType ? `${sourceType} ${sourceRef}` : undefined;
}

export function backlogEpicAdd(title: string, opts: Options): void {
  run(
    opts,
    (ctx) => addEpic(ctx.root, {
      title,
      goal: text(opts.goal),
      granularity: text(opts.granularity),
      source: sourceFromOptions(opts),
    }),
    'backlog.epic.added'
  );
}

export function backlogEpicEdit(id: string, opts: Options): void {
  run(
    opts,
    (ctx) => editEpic(ctx.root, id, {
      title: text(opts.title),
      goal: text(opts.goal),
      clearGoal: opts.clearGoal === true,
      granularity: text(opts.granularity),
    }),
    'backlog.epic.edited'
  );
}

export function backlogAdd(title: string, opts: Options): void {
  run(
    opts,
    (ctx) => {
      const kind = text(opts.kind);
      const risk = text(opts.risk);
      if (kind && !CHANGE_KINDS.includes(kind as ChangeKind)) {
        throw new SdlcError('invalid_option', { key: 'error.invalid_kind_x', params: { kind: kind } });
      }
      if (risk && !RISK_LEVELS.includes(risk as RiskLevel)) {
        throw new SdlcError('invalid_option', { key: 'error.invalid_risk_x', params: { risk: risk } });
      }
      const source = sourceFromOptions(opts);
      return addBacklogItem(ctx.root, {
        title,
        epic: text(opts.epic),
        kind: kind as ChangeKind | undefined,
        risk: risk as RiskLevel | undefined,
        outcome: text(opts.outcome),
        acceptance: values(opts.accept),
        dependsOn: values(opts.depends),
        source,
      }, { allowDuplicate: opts.allowDuplicate === true });
    },
    'backlog.added'
  );
}

export function backlogEdit(id: string, opts: Options): void {
  run(
    opts,
    (ctx) => editBacklogItem(ctx.root, id, {
      title: text(opts.title),
      outcome: text(opts.outcome),
      kind: text(opts.kind) as ChangeKind | undefined,
      risk: text(opts.risk) as RiskLevel | undefined,
      acceptance: values(opts.accept).length ? values(opts.accept) : undefined,
      addAcceptance: values(opts.addAccept).length ? values(opts.addAccept) : undefined,
      dependsOn: values(opts.depends).length ? values(opts.depends) : undefined,
      clearDepends: opts.clearDepends === true,
    }),
    'backlog.edited'
  );
}

function statusLabel(status: string): string {
  const key = `backlog.status.${status}`;
  const text = t(key);
  return text === key ? status : text;
}

function printListTable(items: ReturnType<typeof readBacklog>['items']): void {
  const rows = [
    [t('backlog.colId'), t('backlog.colStatus'), t('backlog.colReady'), t('backlog.colTitle'), t('backlog.colChange')],
    ...items.map((item) => [
      item.id,
      statusLabel(item.status),
      item.ready ? '✓' : '-',
      item.title,
      item.change ?? '-',
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const formatted = rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column]))
        .join('  ')
        .trimEnd()
    )
    .join('\n');
  line(formatted);
}

/** The latest assessment of an epic and every one so far, oldest first (B383); nothing for an epic without one. */
function epicStatusFields(history: EpicStatus[] | undefined): { status?: EpicStatus; statusHistory?: EpicStatus[] } {
  if (!history?.length) return {};
  return { status: history[history.length - 1], statusHistory: history };
}

export function backlogList(opts: Options): void {
  try {
    const ctx = loadProject();
    const backlog = readBacklog(ctx.root);
    const status = text(opts.status);
    if (status && !BACKLOG_STATUSES.includes(status as (typeof BACKLOG_STATUSES)[number])) {
      throw new SdlcError('invalid_option', { key: 'error.invalid_status_x', params: { status: status } });
    }
    const items = backlog.items.filter(
      (item) =>
        (!opts.epic || item.epic === opts.epic) &&
        (!status || item.status === status) &&
        (!opts.ready || item.ready)
    );
    const epics = epicProgress(backlog)
      .filter((progress) => !opts.epic || progress.epic.id === opts.epic)
      .map(({ epic, ...counts }) => ({
        id: epic.id,
        title: epic.title,
        goal: epic.goal,
        ...(epic.source ? { source: epic.source } : {}),
        ...counts,
        ...epicStatusFields(epic.statusHistory),
      }));
    if (opts.json) {
      printJson({ epics, items, harness: ctx.stamp });
      return;
    }
    for (const epic of [...epics, { id: 'Unassigned', title: '', goal: undefined }]) {
      const section = items.filter((item) => (item.epic ?? 'Unassigned') === epic.id);
      if (!section.length && epic.id === 'Unassigned') {
        continue;
      }
      let epicBar = '';
      if ('done' in epic && typeof epic.done === 'number') {
        const done = epic.done;
        const total = epic.open + epic.inProgress + done;
        epicBar = `  ${bar(done, total)}  ${done}/${total}`;
      }
      if ('status' in epic && epic.status) epicBar += `  ${epic.status.state}`;
      const heading = epic.id === 'Unassigned' ? t('backlog.unassigned') : `${epic.id} ${epic.title}`;
      line(`${heading}${epicBar}`.trim());
      if (section.length) {
        printListTable(section);
      }
    }
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

export function backlogNext(opts: Options): void {
  run(opts, (ctx) => nextBacklogItem(readBacklog(ctx.root)) ?? null);
}

function human(cli: string, fallback: string): void {
  if (agentEnvironment()) {
    throw new SdlcError(
      'agent_cannot_prioritize',
      { key: 'error.backlog_priority_is_a_product_decision_ask_a_per' },
      humanCommandFix(fallback, cli)
    );
  }
}

export function backlogMove(id: string, opts: Options): void {
  run(
    opts,
    (ctx) => {
      human(ctx.config.cli, `backlog move ${id}`);
      assertDecisionRole(ctx.root, 'backlog move');
      const targets = [
        opts.top && { top: true as const },
        opts.before && { before: text(opts.before)! },
        opts.after && { after: text(opts.after)! },
        opts.epic && { epic: text(opts.epic)! },
      ].filter(Boolean);
      if (targets.length !== 1) {
        throw new SdlcError('invalid_option', { key: 'error.exactly_one_move_target_is_required' });
      }
      return moveBacklogItem(ctx.root, id, targets[0] as BacklogMove);
    },
    'backlog.moved'
  );
}

export function backlogClose(id: string, status: 'done' | 'dropped', opts: Options): void {
  run(
    opts,
    (ctx) => {
      if (status === 'dropped') {
        human(ctx.config.cli, `backlog drop ${id}`);
        assertDecisionRole(ctx.root, 'backlog drop');
      }
      const note = text(opts.note);
      if (!note) {
        throw new SdlcError('invalid_option', { key: 'error.note_is_required' });
      }
      return setBacklogStatus(ctx.root, id, status, { note });
    },
    status === 'done' ? 'backlog.done' : 'backlog.dropped'
  );
}

function draftIntent(item: ReturnType<typeof addBacklogItem>): string {
  return [
    `# Intent: ${item.title}`,
    '',
    `Author: agent. Status: draft. Source: backlog ${item.id}${item.source ? ` (${item.source})` : ''}`,
    '',
    '## Problem',
    item.outcome ?? '',
    '',
    '## Proposed outcome',
    item.outcome ?? '',
    '',
    '## Affected users and systems',
    '',
    '## Constraints',
    '',
    '## Success measures',
    ...item.acceptance.map(value => `- ${value}`),
    '',
    '## Out of scope',
    '',
    '## Open questions',
    '',
  ].join('\n');
}

export function backlogStart(id: string, opts: Options): void {
  try {
    const ctx = loadProject();
    // The check, the change folder and the status are one step under the backlog lock (B385 review F1, F3): a busy
    // lock refuses before anything is written, and the item cannot change between its check and its start.
    const { started, changeId, dir } = withBacklogLock(ctx.root, () => startItem(ctx, id, opts));
    appendLog(ctx.root, ctx.config, { event: 'backlog.started', change: changeId,
      by: formatIdentity(gitIdentity(ctx.root)), detail: id }, ctx.stamp);
    const state = readChangeState(dir);
    const change = { id: changeId, kind: state.kind, risk: state.risk, track: state.track,
      ...(state.track_suggestion ? { trackSuggestion: state.track_suggestion } : {}) };
    const next = resolveNext(ctx, changeId);
    if (opts.json) printJson({ item: started, change, harness: ctx.stamp, ...(next ? { next } : {}) });
    else {
      line(t('backlog.started', { id, change: changeId }));
      emitNextHint(ctx, changeId);
    }
  } catch (error) {
    reportFailure(error, opts.json);
  }
}

function startItem(ctx: ProjectContext, id: string, opts: Options):
  { started: ReturnType<typeof setBacklogStatus>; changeId: string; dir: string } {
  const item = readBacklog(ctx.root).items.find(entry => entry.id === id);
  if (!item) throw new SdlcError('unknown_backlog_item', { key: 'error.unknown_backlog_item_x', params: { id: id } });
  if (item.status !== 'open') throw new SdlcError(
    'invalid_transition',
    { key: 'error.x_is_x', params: { id: id, item_status: item.status } }
  );
  if (!item.ready) {
    const missing = [...item.missing, ...item.blockedBy];
    throw new SdlcError(
      'backlog_item_not_ready',
      { key: 'error.x_is_not_ready_x', params: { id: id, p2: missing.join(', ') } }
    );
  }
  const derived = item.title.toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const changeId = text(opts.change) ?? (/[a-z]/.test(derived) ? derived : id.toLowerCase());
  try {
    assertValidChangeId(changeId);
  } catch {
    throw new SdlcError('invalid_change_name',
      { key: 'error.change_name_x_must_be_lowercase_kebab_case_lette', params: { id: changeId } },
      { key: 'fix.change_id_option' });
  }
  const { dir } = createChange(changeId, { kind: item.kind, risk: item.risk,
    sourceType: 'backlog', sourceRef: id });
  writeTextAtomic(path.join(dir, 'intent.md'), draftIntent(item));
  const started = setBacklogStatus(ctx.root, id, 'in-progress', { change: changeId });
  return { started, changeId, dir };
}
