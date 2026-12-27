import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure } from '../cli/output.js';
import { agentEnvironment } from '../core/agent-env.js';
import { recordEpicStatus } from '../core/backlog-epic-assess.js';
import { parseEpicState, parseEpicStatusNote } from '../core/backlog-epic-status.js';
import { assertDecisionRole } from '../core/decision-role.js';
import { SdlcError } from '../core/errors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { humanCommandFix } from '../core/human-command.js';
import { appendLog } from '../core/log.js';
import { logUse, useMandate } from './mandate-use.js';
function text(value) {
    return typeof value === 'string' ? value : undefined;
}
function run(opts, action) {
    try {
        action(loadProject());
    }
    catch (error) {
        reportFailure(error, opts.json);
    }
}
function statusDetail(id, status) {
    return status.note === undefined ? `${id} ${status.state}` : `${id} ${status.state} ${status.note}`;
}
function report(ctx, opts, id, status, mandate) {
    const left = mandate ? { mandate: { id: mandate.id, left: mandate.left } } : {};
    if (opts.json)
        printJson({ epic: { id, status }, ...left, harness: ctx.stamp });
    else
        line(statusDetail(id, status));
}
export function backlogEpicStatus(id, opts) {
    run(opts, (ctx) => {
        if (agentEnvironment()) {
            throw new SdlcError('agent_cannot_prioritize', { key: 'error.epic_status_is_a_person_decision' }, humanCommandFix(`backlog epic status ${id}`, ctx.config.cli));
        }
        assertDecisionRole(ctx.root, 'backlog epic status');
        const state = parseEpicState(text(opts.state));
        const note = parseEpicStatusNote(text(opts.note));
        const by = formatIdentity(gitIdentity(ctx.root)) ?? 'unknown';
        const status = recordEpicStatus(ctx.root, id, { state, note, by });
        appendLog(ctx.root, ctx.config, { event: 'backlog.epic.status', by, detail: statusDetail(id, status) }, ctx.stamp);
        report(ctx, opts, id, status);
    });
}
export function mandateEpicStatus(id, opts) {
    run(opts, (ctx) => {
        const agent = agentEnvironment();
        if (!agent) {
            throw new SdlcError('mandate_not_agent', { key: 'error.mandate_epic_status_not_agent' }, { key: 'fix.mandate_not_agent', params: { command: `${ctx.config.cli} backlog epic status ${id}` } });
        }
        const state = parseEpicState(text(opts.state));
        const note = parseEpicStatusNote(text(opts.note));
        const event = 'backlog.epic.status';
        const change = (mandate) => recordEpicStatus(ctx.root, id, { state, note, by: agent, mandate: mandate.id });
        const result = useMandate(ctx, { id, decision: 'epic-status', event, change });
        logUse(ctx, event, statusDetail(id, result.value), result.mandate);
        report(ctx, opts, id, result.value, result.mandate);
    });
}
