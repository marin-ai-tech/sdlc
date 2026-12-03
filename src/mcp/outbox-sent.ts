import { createHash } from 'node:crypto';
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
}

const KEEP = 20;

/** `<outbox dir>/sent`, or undefined outside a git repository. */
function sentDir(root: string): string | undefined {
  const dir = outboxDir(root);
  return dir ? path.join(dir, 'sent') : undefined;
}

function shortHash(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 12);
}

/** A unique name from the record fields; colons are dropped so the file is safe on Windows. */
function sentFileName(item: SentRecord): string {
  const safeAt = item.at.replace(/[:.]/g, '-');
  const stamp = shortHash([item.at, item.event, item.receiver, item.by].join('\n'));
  return `${safeAt}-${stamp}.json`;
}

function atOf(file: string): string {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as { at?: unknown };
    return typeof raw.at === 'string' ? raw.at : '';
  } catch {
    return '';
  }
}

/** Drops older records so the folder holds at most twenty files. */
function keepNewest(dir: string): void {
  const names = fs.readdirSync(dir);
  const files = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      if (!fs.statSync(file).isFile()) continue;
      files.push({ file, at: atOf(file), name });
    } catch {
      // An unreadable name is skipped; the next write will try again.
    }
  }
  if (files.length <= KEEP) return;
  files.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
  for (const extra of files.slice(KEEP)) {
    fs.rmSync(extra.file, { force: true });
  }
}

/**
 * Writes one JSON file for a delivered event and receiver (or a delivered queued call). Never throws: a
 * delivery that already went through must not fail the command when the record cannot be written.
 */
export function recordSent(root: string, item: SentRecord): void {
  try {
    const dir = sentDir(root);
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const body = { event: item.event, receiver: item.receiver, by: item.by, at: item.at };
    const file = path.join(dir, sentFileName(item));
    fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf-8');
    keepNewest(dir);
  } catch {
    // The delivery already finished; losing the record must not change the exit code.
  }
}

function readOne(file: string): SentRecord[] {
  try {
    if (!fs.statSync(file).isFile()) return [];
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<SentRecord>;
    if (typeof raw.event !== 'string' || typeof raw.receiver !== 'string') return [];
    if (typeof raw.by !== 'string' || typeof raw.at !== 'string') return [];
    return [{ event: raw.event, receiver: raw.receiver, by: raw.by, at: raw.at }];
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
  const records = names.flatMap((name) => readOne(path.join(dir, name)));
  return records.sort((a, b) => b.at.localeCompare(a.at) || b.receiver.localeCompare(a.receiver));
}
