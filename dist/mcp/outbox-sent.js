import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { outboxDir } from './outbox.js';
const KEEP = 20;
const MAX_BYTES = 4 * 1024;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
/** `<outbox dir>/sent`, or undefined outside a git repository. */
function sentDir(root) {
    const dir = outboxDir(root);
    return dir ? path.join(dir, 'sent') : undefined;
}
function shortHash(source) {
    return createHash('sha256').update(source).digest('hex').slice(0, 12);
}
/** The event identity and a fresh token distinguish deliveries even when their visible fields match. */
function sentFileName(item, identity) {
    const safeAt = item.at.replace(/[:.]/g, '-');
    const stamp = shortHash([item.at, item.event, item.receiver, item.by, item.change ?? '',
        identity, randomUUID()].join('\n'));
    return `${safeAt}-${stamp}.json`;
}
/** Drops invalid entries first, then older records by write time. The new delivery always survives. */
function keepNewest(dir, written) {
    const files = [];
    for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.json'))) {
        const file = path.join(dir, name);
        try {
            const stat = fs.lstatSync(file);
            if (!stat.isFile())
                continue;
            files.push({ file, name, mtime: stat.mtimeMs, valid: readOne(file).length > 0 });
        }
        catch {
            // An unreadable name is skipped; the next write will try again.
        }
    }
    if (files.length <= KEEP)
        return;
    files.sort((a, b) => Number(b.file === written) - Number(a.file === written)
        || Number(b.valid) - Number(a.valid)
        || b.mtime - a.mtime || b.name.localeCompare(a.name));
    for (const extra of files.slice(KEEP)) {
        fs.rmSync(extra.file, { force: true });
    }
}
/**
 * Writes one JSON file for a delivered event and receiver (or a delivered queued call). Never throws: a
 * delivery that already went through must not fail the command when the record cannot be written.
 */
export function recordSent(root, item, identity = '') {
    try {
        const dir = sentDir(root);
        if (!dir)
            return;
        fs.mkdirSync(dir, { recursive: true });
        const body = { event: item.event, receiver: item.receiver, by: item.by, at: item.at };
        if (item.change !== undefined)
            body.change = item.change;
        const file = path.join(dir, sentFileName(item, identity));
        fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf-8', flag: 'wx' });
        keepNewest(dir, file);
    }
    catch {
        // The delivery already finished; losing the record must not change the exit code.
    }
}
function readOne(file) {
    try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size > MAX_BYTES)
            return [];
        const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (typeof raw.event !== 'string' || typeof raw.receiver !== 'string')
            return [];
        if (typeof raw.by !== 'string' || typeof raw.at !== 'string')
            return [];
        const timestamp = Date.parse(raw.at);
        if (!Number.isFinite(timestamp) || timestamp > Date.now() + CLOCK_SKEW_MS)
            return [];
        if (raw.change !== undefined && typeof raw.change !== 'string')
            return [];
        const item = { event: raw.event, receiver: raw.receiver, by: raw.by, at: raw.at };
        if (raw.change !== undefined)
            item.change = raw.change;
        return [item];
    }
    catch {
        return [];
    }
}
/** The sent records, newest first. Unreadable or unparsable files are skipped: the folder is untrusted. */
export function readSent(root) {
    const dir = sentDir(root);
    if (!dir || !fs.existsSync(dir))
        return [];
    let names;
    try {
        names = fs.readdirSync(dir);
    }
    catch {
        return [];
    }
    const records = [];
    for (const name of names.filter((entry) => entry.endsWith('.json'))) {
        const file = path.join(dir, name);
        const [item] = readOne(file);
        if (!item)
            continue;
        try {
            records.push({ item, name, mtime: fs.lstatSync(file).mtimeMs });
        }
        catch {
            // A record removed while reading the directory is skipped.
        }
    }
    records.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
    return records.slice(0, KEEP).map(({ item }) => item);
}
