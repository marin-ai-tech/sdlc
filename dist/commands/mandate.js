import { loadProject } from '../cli/context.js';
import { line, printJson, reportFailure, warn } from '../cli/output.js';
import { agentEnvironment } from '../core/agent-env.js';
import { moveBacklogItem, readBacklog, setBacklogStatus } from '../core/backlog.js';
import { assertDecisionRole } from '../core/decision-role.js';
import { SdlcError } from '../core/errors.js';
import { formatIdentity, gitIdentity } from '../core/git.js';
import { humanCommandFix } from '../core/human-command.js';
import { appendLog } from '../core/log.js';
import { addMandate, findMandate, isMandateAgentName, isMandateEpicId, MANDATE_DECISIONS, MANDATES_PATH, mandateView, readMandateStore, storeChangedForWrite, writeMandates, } from '../core/mandates.js';
import { appendLedger } from '../core/mandate-ledger.js';
import { assertPlainText } from '../core/plain-text.js';
import { t } from '../core/i18n.js';
import { logUse, useMandate, withMandatesLock } from './mandate-use.js';
const DAY_MS = 24 * 3600 * 1000;
const MAX_EXPIRY_MS = 30 * DAY_MS;
const DECISION_LIST = MANDATE_DECISIONS.join(', ');
function text(value) {
    return typeof value === 'string' ? value : undefined;
}
function list(value) {
    return Array.isArray(value) ? value.map(String) : [];
}
/** The ids a store changed outside sdlc adds or alters, for the person to read; `none` when only other text did. */
function storeChanges(store) {
    const parts = [
        ...(store.orphaned ? ['this project has no mandate ledger of its own while its git directory holds another, so '
                + 'git may name another folder for it (for example core.worktree in .git/config)'] : []),
        ...(store.unknown.length > 0 ? [`not granted here: ${store.unknown.join(', ')}`] : []),
        ...(store.altered.length > 0 ? [`changed after the grant: ${store.altered.join(', ')}`] : []),
    ];
    return parts.length > 0 ? parts.join('; ') : 'no mandate added or altered, other text differs';
}
/**
 * A person's grant or revoke on a store changed outside sdlc is refused and names what changed, unless the person
 * passes `--accept-store` after reading it (B391 review round 1, F4, owner decision 2026-12-23). Accepted, the store
 * is written again and the ledger records the mandates as they are; a revocation and a spent use it holds still win.
 */
function acceptChangedStore(store, opts) {
    if (!store.changed)
        return;
    const detail = storeChanges(store);
    if (opts.acceptStore !== true)
        throw storeChangedForWrite(detail);
    warn(t(store.orphaned ? 'mandate.storeAcceptedNewLedger' : 'mandate.storeAccepted', { file: MANDATES_PATH, detail }));
}
function run(opts, action) {
    try {
        action(loadProject());
    }
    catch (error) {
        reportFailure(error, opts.json);
    }
}
function person(ctx, command) {
    if (agentEnvironment()) {
        throw new SdlcError('agent_cannot_grant', { key: 'error.mandate_grant_is_a_person_decision' }, humanCommandFix(command, ctx.config.cli));
    }
    return formatIdentity(gitIdentity(ctx.root)) ?? 'unknown';
}
function badBound(bound, detail) {
    return new SdlcError('invalid_option', { key: 'error.mandate_bound', params: { bound, detail } });
}
function grantDecisions(values) {
    if (values.length === 0)
        throw badBound('--decision', `at least one of ${DECISION_LIST}`);
    for (const value of values) {
        if (!MANDATE_DECISIONS.includes(value)) {
            throw badBound('--decision', `${value}: ${DECISION_LIST}`);
        }
    }
    return MANDATE_DECISIONS.filter((decision) => values.includes(decision));
}
function grantEpics(root, values) {
    if (values.length === 0)
        throw badBound('--epic', 'at least one existing epic');
    const epics = readBacklog(root).epics.map((epic) => epic.id);
    for (const value of values) {
        if (!epics.includes(value))
            throw badBound('--epic', `${value} is not an epic of the backlog`);
        if (!isMandateEpicId(value))
            throw badBound('--epic', `${value}: an epic id E<n> without a leading zero`);
    }
    return [...new Set(values)];
}
function grantCount(value) {
    if (value === undefined || !/^\d+$/.test(value))
        throw badBound('--count', 'a whole number from 1 to 100');
    const count = Number(value);
    if (count < 1 || count > 100)
        throw badBound('--count', 'a whole number from 1 to 100');
    return count;
}
const DURATION = /^(\d+)(h|d)$/;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;
/** The expiry as an ISO time: a duration (`24h`, `7d`) from now or an ISO time, after now and at most 30 days ahead. */
function grantExpiry(value, now) {
    if (value === undefined)
        throw badBound('--expires', 'required: 24h, 7d or an ISO time, at most 30 days ahead');
    const duration = DURATION.exec(value);
    let at;
    if (duration) {
        at = now.getTime() + Number(duration[1]) * (duration[2] === 'h' ? 3600 * 1000 : DAY_MS);
    }
    else if (ISO_TIME.test(value)) {
        at = Date.parse(value);
    }
    else {
        throw badBound('--expires', `${value}: 24h, 7d or an ISO time`);
    }
    if (!Number.isFinite(at) || at <= now.getTime())
        throw badBound('--expires', `${value}: must be in the future`);
    if (at - now.getTime() > MAX_EXPIRY_MS)
        throw badBound('--expires', `${value}: at most 30 days ahead`);
    return new Date(at).toISOString();
}
function grantAgent(value) {
    if (value === undefined || !isMandateAgentName(value)) {
        throw badBound('--agent', `${value ?? ''}: a plain agent name (letters, digits, . _ -), not agent`);
    }
    return value;
}
export function mandateGrant(opts) {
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
            const store = readMandateStore(ctx.root);
            acceptChangedStore(store, opts);
            const added = addMandate(store.mandates, {
                agent, decisions, epics, count, expires, grantedBy: by, grantedAt: now.toISOString(),
            }, store.usedIds);
            writeMandates(ctx.root, store.mandates, [{ kind: 'grant', id: added.mandate.id, left: count }]);
            return { ...added, storeChanged: store.changed };
        });
        const detail = `${decisions.join(',')} epics ${epics.join(',')} count ${count} expires ${expires}`;
        const grantedDetail = `${granted.mandate.id} ${agent} ${detail}`;
        appendLog(ctx.root, ctx.config, { event: 'mandate.granted', by, detail: grantedDetail }, ctx.stamp);
        if (opts.json) {
            printJson({
                mandate: mandateView(granted.mandate), token: granted.token,
                ...(granted.storeChanged ? { storeChanged: true } : {}), harness: ctx.stamp,
            });
        }
        else {
            line(t('mandate.granted', { id: granted.mandate.id, agent }));
            line(t('mandate.tokenOnce', { token: granted.token }));
        }
    });
}
/**
 * The revoke note: optional and trimmed first, so a trailing CRLF goes; empty after trimming counts as no note; what
 * is left must be plain text (D173).
 */
function revokeNote(value) {
    if (value === undefined)
        return undefined;
    const note = value.trim();
    if (note === '')
        return undefined;
    assertPlainText('--note', note);
    return note;
}
export function mandateRevoke(id, opts) {
    run(opts, (ctx) => {
        const by = person(ctx, `mandate revoke ${id}`);
        assertDecisionRole(ctx.root, 'mandate revoke');
        const note = revokeNote(text(opts.note));
        const revoked = withMandatesLock(ctx.root, () => {
            const store = readMandateStore(ctx.root);
            acceptChangedStore(store, opts);
            if (store.missing.includes(id))
                return revokeMissing(ctx.root, store, id, by);
            const mandate = findMandate(store.mandates, id);
            if (mandate.revokedAt !== undefined) {
                throw new SdlcError('mandate_revoked', { key: 'error.mandate_already_revoked', params: { id } });
            }
            mandate.revokedBy = by;
            mandate.revokedAt = new Date().toISOString();
            if (note !== undefined)
                mandate.note = note;
            else
                delete mandate.note;
            writeMandates(ctx.root, store.mandates, [{ kind: 'revoke', id, by }]);
            return mandateView(mandate);
        });
        const detail = note === undefined ? id : `${id} ${note}`;
        appendLog(ctx.root, ctx.config, { event: 'mandate.revoked', by, detail }, ctx.stamp);
        if (opts.json)
            printJson({ mandate: revoked, harness: ctx.stamp });
        else
            line(t('mandate.revoked', { id }));
    });
}
/**
 * A mandate the ledger holds but the store lacks (an older store checked out, or the store stashed to hide it from
 * the revoke, review F1) is revoked in the ledger alone: when it comes back to the store, it comes back revoked.
 */
function revokeMissing(root, store, id, by) {
    appendLedger(root, store.mandates, [{ kind: 'revoke', id, by }], store.text ?? '');
    return { id, state: 'revoked', revokedBy: by, inStore: false };
}
export function mandateList(opts) {
    run(opts, (ctx) => {
        const now = new Date();
        const store = readMandateStore(ctx.root);
        const views = store.mandates.map((mandate) => mandateView(mandate, now));
        if (opts.json) {
            printJson({
                mandates: views, ...(store.changed ? { storeChanged: true, storeChanges: storeChanges(store) } : {}),
                ...(store.missing.length > 0 ? { notInStore: store.missing } : {}), harness: ctx.stamp,
            });
            return;
        }
        if (store.changed)
            warn(t('mandate.storeChanged', { file: MANDATES_PATH, detail: storeChanges(store) }));
        if (store.missing.length > 0)
            warn(t('mandate.notInStore', { ids: store.missing.join(', ') }));
        if (views.length === 0)
            line(t('mandate.none'));
        for (const view of views) {
            line(t('mandate.listLine', {
                id: view.id, agent: view.agent, decisions: view.decisions.join(','),
                epics: view.epics.join(','), left: view.left, count: view.count,
                expires: view.expires, state: view.state,
            }));
        }
    });
}
function moveTarget(opts) {
    const targets = [
        opts.top && { top: true },
        opts.before && { before: text(opts.before) },
        opts.after && { after: text(opts.after) },
        opts.epic && { epic: text(opts.epic) },
    ].filter(Boolean);
    if (targets.length !== 1) {
        throw new SdlcError('invalid_option', { key: 'error.exactly_one_move_target_is_required' });
    }
    return targets[0];
}
function agentOnly(ctx, decision, id) {
    if (agentEnvironment())
        return;
    throw new SdlcError('mandate_not_agent', { key: 'error.mandate_not_agent', params: { decision } }, { key: 'fix.mandate_not_agent', params: { command: `${ctx.config.cli} backlog ${decision} ${id}` } });
}
function reportUse(ctx, opts, result, event) {
    logUse(ctx, event, `${result.value.id} ${result.value.title}`, result.mandate);
    if (opts.json) {
        printJson({ item: result.value, mandate: { id: result.mandate.id, left: result.mandate.left }, harness: ctx.stamp });
    }
    else {
        line(`${result.value.id} ${result.value.title}`);
    }
}
export function mandateMove(id, opts) {
    run(opts, (ctx) => {
        agentOnly(ctx, 'move', id);
        const to = moveTarget(opts);
        const event = 'backlog.moved';
        const change = () => moveBacklogItem(ctx.root, id, to);
        const result = useMandate(ctx, { id, decision: 'move', event, change, to });
        reportUse(ctx, opts, result, event);
    });
}
export function mandateDrop(id, opts) {
    run(opts, (ctx) => {
        agentOnly(ctx, 'drop', id);
        const note = text(opts.note);
        if (!note)
            throw new SdlcError('invalid_option', { key: 'error.note_is_required' });
        const event = 'backlog.dropped';
        const change = () => setBacklogStatus(ctx.root, id, 'dropped', { note });
        const result = useMandate(ctx, { id, decision: 'drop', event, change });
        reportUse(ctx, opts, result, event);
    });
}
