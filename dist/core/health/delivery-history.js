import { readBacklog } from '../backlog.js';
import { git } from '../git.js';
import { readPace } from '../pace.js';
import { readReleases } from '../release-history.js';
import { roundKey } from '../review-rounds.js';
import { deliveryFindings, } from './delivery.js';
const RECORD = '\x1e';
const FIELD = '\x1f';
const CHANGE_FORMAT = '--format=%x1e%ct%x1f%(trailers:key=SDLC-Change,valueonly,separator=%x2c)';
const historyCache = new WeakMap();
/** `origin/HEAD` when it resolves, else `main`, else `master`, else `HEAD`. */
function deliveryBaseRef(root) {
    for (const candidate of ['origin/HEAD', 'main', 'master', 'HEAD']) {
        if (git(root, ['rev-parse', '--verify', '--quiet', candidate]).ok)
            return candidate;
    }
    return undefined;
}
/** Commit times on the delivery base, keyed by the `SDLC-Change` trailer. A git failure yields none. */
function baseCommitTimes(root) {
    const times = new Map();
    const base = deliveryBaseRef(root);
    if (!base)
        return times;
    const result = git(root, ['log', CHANGE_FORMAT, base, '--']);
    if (!result.ok)
        return times;
    for (const record of result.stdout.split(RECORD).slice(1)) {
        addCommitRecord(times, record);
    }
    return times;
}
function addCommitRecord(times, record) {
    const [seconds, changesField] = record.split(FIELD);
    const ms = Number(seconds) * 1000;
    if (!Number.isFinite(ms))
        return;
    const at = new Date(ms).toISOString();
    const names = (changesField ?? '').split(',').map((value) => value.trim()).filter((value) => value !== '');
    for (const name of names) {
        const list = times.get(name) ?? [];
        list.push(at);
        times.set(name, list);
    }
}
/** Distinct review rounds in log order; `found` is the new findings since the previous round, never below 0. */
function changeRounds(log, change) {
    const seen = new Set();
    const rounds = [];
    let previousTotal = 0;
    for (const entry of log) {
        if (entry.event !== 'review.round' || entry.change !== change || !entry.round)
            continue;
        const key = roundKey(entry.round);
        if (seen.has(key))
            continue;
        seen.add(key);
        const total = entry.round.counts.total;
        rounds.push({ at: entry.ts, found: Math.max(0, total - previousTotal) });
        previousTotal = total;
    }
    return rounds;
}
/** Time of `change.archived`, else the archive folder's date at 00:00 UTC. */
function archivedAt(info) {
    const event = info.state.history.find((entry) => entry.event === 'change.archived');
    if (event?.at)
        return event.at;
    const folder = info.ref.archivedAs;
    if (!folder)
        return undefined;
    const day = folder.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
        return undefined;
    return `${day}T00:00:00.000Z`;
}
function toChange(info, times, log) {
    const id = info.ref.id;
    const archived = archivedAt(info);
    const baseCommits = times.get(id);
    const rounds = changeRounds(log, id);
    return {
        id,
        kind: info.state.kind,
        risk: info.state.risk,
        created: info.state.created,
        ...(archived ? { archived } : {}),
        ...(baseCommits && baseCommits.length > 0 ? { baseCommits } : {}),
        ...(rounds.length > 0 ? { rounds } : {}),
    };
}
function readyItems(root) {
    try {
        return readBacklog(root).items.filter((item) => item.ready).map(toReadyItem);
    }
    catch {
        return [];
    }
}
function toReadyItem(item) {
    return {
        id: item.id,
        title: item.title,
        ...(item.kind ? { kind: item.kind } : {}),
    };
}
/** Build the delivery history of a project. Git is read once for the base-branch trailers. */
export function buildDeliveryHistory(ctx) {
    const tagPattern = readPace(ctx.root).releaseTags;
    const releases = readReleases(ctx.root, ctx.paths, tagPattern);
    const times = baseCommitTimes(ctx.root);
    const changes = [...ctx.active, ...ctx.archived].map((info) => toChange(info, times, ctx.log));
    return { releases, changes, ready: readyItems(ctx.root) };
}
export function loadDeliveryHistory(ctx) {
    const hit = historyCache.get(ctx);
    if (hit)
        return hit;
    const history = buildDeliveryHistory(ctx);
    historyCache.set(ctx, history);
    return history;
}
function deliveryDraft(ctx, id) {
    const drafts = deliveryFindings(loadDeliveryHistory(ctx), ctx.thresholds, ctx.now);
    return drafts.find((draft) => draft.id === id);
}
export function deliveryCadenceFinding(ctx) {
    return deliveryDraft(ctx, 'delivery.release_cadence');
}
export function deliveryBlockedFinding(ctx) {
    return deliveryDraft(ctx, 'delivery.release_blocked');
}
export function deliveryConvergeFinding(ctx) {
    return deliveryDraft(ctx, 'delivery.review_converge');
}
export function deliveryFeaturesFinding(ctx) {
    return deliveryDraft(ctx, 'delivery.features');
}
