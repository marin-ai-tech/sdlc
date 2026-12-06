import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { outboxDir } from './outbox.js';

/**
 * A short record of deliveries that already left the outbox (B341). Each successful delivery writes one JSON
 * file in `<outbox dir>/sent/` with the event name, the receiver (`server/tool`), the command path that
 * delivered it, and the time. Never the command's arguments, never the event body. The newest twenty files
 * are kept. `readOutbox` lists only `*.json` files of the outbox folder itself, so `sent/` is invisible to
 * it and to older sdlc versions. The project log is not used: a log event would be queued again.
 */

export interface SentRecord {
  event: string;
  receiver: string;
  by: string;
  at: string;
  change?: string;
}

const KEEP = 20;
const MAX_BYTES = 4 * 1024;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** `<outbox dir>/sent`, or undefined outside a git repository. */
function sentDir(root: string): string | undefined {
  const dir = outboxDir(root);
  return dir ? path.join(dir, 'sent') : undefined;
}

function shortHash(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 12);
}

/** The event identity and a fresh token distinguish deliveries even when their visible fields match. */
function sentFileName(item: SentRecord, identity: string): string {
  const safeAt = item.at.replace(/[:.]/g, '-');
  const stamp = shortHash([item.at, item.event, item.receiver, item.by, item.change ?? '',
    identity, randomUUID()].join('\n'));
  return `${safeAt}-${stamp}.json`;
}

/** Drops invalid entries first, then older records by write time. The new delivery always survives. */
function keepNewest(dir: string, written: string): void {
  const files: Array<{ file: string; name: string; mtime: number; valid: boolean }> = [];
  for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.json'))) {
    const file = path.join(dir, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile()) continue;
      files.push({ file, name, mtime: stat.mtimeMs, valid: readOne(file).length > 0 });
    } catch {
      // An unreadable name is skipped; the next write will try again.
    }
  }
  if (files.length <= KEEP) return;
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
export function recordSent(root: string, item: SentRecord, identity = ''): void {
  try {
    const dir = sentDir(root);
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const body: SentRecord = { event: item.event, receiver: item.receiver, by: item.by, at: item.at };
    if (item.change !== undefined) body.change = item.change;
    const file = path.join(dir, sentFileName(item, identity));
    fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf-8', flag: 'wx' });
    keepNewest(dir, file);
  } catch {
    // The delivery already finished; losing the record must not change the exit code.
  }
}

function readOne(file: string): SentRecord[] {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) return [];
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SentRecord>;
    if (typeof raw.event !== 'string' || typeof raw.receiver !== 'string') return [];
    if (typeof raw.by !== 'string' || typeof raw.at !== 'string') return [];
    const timestamp = Date.parse(raw.at);
    if (!Number.isFinite(timestamp) || timestamp > Date.now() + CLOCK_SKEW_MS) return [];
    if (raw.change !== undefined && typeof raw.change !== 'string') return [];
    const item: SentRecord = { event: raw.event, receiver: raw.receiver, by: raw.by, at: raw.at };
    if (raw.change !== undefined) item.change = raw.change;
    return [item];
  } catch {
    return [];
  }
}

/** The sent records, newest first. Unreadable or unparsable files are skipped: the folder is untrusted. */
export function readSent(root: string): SentRecord[] {
  const dir = sentDir(root);
  if (!dir || !fs.existsSync(dir)) return [];
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const records: Array<{ item: SentRecord; name: string; mtime: number }> = [];
  for (const name of names.filter((entry) => entry.endsWith('.json'))) {
    const file = path.join(dir, name);
    const [item] = readOne(file);
    if (!item) continue;
    try {
      records.push({ item, name, mtime: fs.lstatSync(file).mtimeMs });
    } catch {
      // A record removed while reading the directory is skipped.
    }
  }
  records.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  return records.slice(0, KEEP).map(({ item }) => item);
}
