import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { outboxDir } from './outbox.js';
const KEEP = 20;
/** `<outbox dir>/sent`, or undefined outside a git repository. */
function sentDir(root) {
    const dir = outboxDir(root);
    return dir ? path.join(dir, 'sent') : undefined;
}
function shortHash(source) {
    return createHash('sha256').update(source).digest('hex').slice(0, 12);
}
/** A unique name from the record fields; colons are dropped so the file is safe on Windows. */
function sentFileName(item) {
    const safeAt = item.at.replace(/[:.]/g, '-');
    const stamp = shortHash([item.at, item.event, item.receiver, item.by].join('\n'));
    return `${safeAt}-${stamp}.json`;
}
function atOf(file) {
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
        return typeof raw.at === 'string' ? raw.at : '';
    }
    catch {
        return '';
    }
}
/** Drops older records so the folder holds at most twenty files. */
function keepNewest(dir) {
    const names = fs.readdirSync(dir);
    const files = [];
    for (const name of names) {
        const file = path.join(dir, name);
        try {
            if (!fs.statSync(file).isFile())
                continue;
            files.push({ file, at: atOf(file), name });
        }
        catch {
            // An unreadable name is skipped; the next write will try again.
        }
    }
    if (files.length <= KEEP)
        return;
    files.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
    for (const extra of files.slice(KEEP)) {
        fs.rmSync(extra.file, { force: true });
    }
}
/**
 * Writes one JSON file for a delivered event and receiver (or a delivered queued call). Never throws: a
 * delivery that already went through must not fail the command when the record cannot be written.
 */
export function recordSent(root, item) {
    try {
        const dir = sentDir(root);
        if (!dir)
            return;
        fs.mkdirSync(dir, { recursive: true });
        const body = { event: item.event, receiver: item.receiver, by: item.by, at: item.at };
        const file = path.join(dir, sentFileName(item));
        fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf-8');
        keepNewest(dir);
    }
    catch {
        // The delivery already finished; losing the record must not change the exit code.
    }
}
function readOne(file) {
    try {
        if (!fs.statSync(file).isFile())
            return [];
        const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (typeof raw.event !== 'string' || typeof raw.receiver !== 'string')
            return [];
        if (typeof raw.by !== 'string' || typeof raw.at !== 'string')
            return [];
        return [{ event: raw.event, receiver: raw.receiver, by: raw.by, at: raw.at }];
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
    const records = names.flatMap((name) => readOne(path.join(dir, name)));
    return records.sort((a, b) => b.at.localeCompare(a.at) || b.receiver.localeCompare(a.receiver));
}
