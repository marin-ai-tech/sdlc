import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { readSent, recordSent } from '../src/mcp/outbox-sent.js';
import { REPO_ROOT, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B369 (review of B341, 2026-12-05): two deliveries of the same event to one receiver in one run shared a file name,
 * so one record was lost and flush said "Delivered: 2" next to one line; the record did not name the change. The
 * folder is untrusted: a planted record dated in the future must not push real ones out, a clock moved back must not
 * prune the record just written, and a folder that cannot be written must not stop a delivery.
 */

const FAKE = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-server.mjs').replace(/\\/g, '/');
const DOWN = { FAKE_EXIT: '1' };
const INTENT = [
  '# Intent: x', '', 'Author: Pat. Status: draft. Source: idea', '', '## Problem', 'P.', '',
  '## Proposed outcome', 'O.', '', '## Affected users and systems', 'All.', '', '## Constraints', 'None', '',
  '## Success measures', 'M.', '',
  '## Out of scope', 'None', '', '## Open questions', 'None', '',
].join('\n');

interface Sent {
  event: string;
  receiver: string;
  by: string;
  at: string;
  change?: string;
}

function project(changes: string[]) {
  const root = tempDir('sdlc-sent-records-');
  const events = path.join(tempDir('sdlc-events-sink-'), 'events.jsonl');
  const env = humanEnv(tempDir('sdlc-home-'), { FAKE_EVENTS_FILE: events });
  initGitRepo(root);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const cli = (args: string[], extra: NodeJS.ProcessEnv = {}) => runCli(args, root, { ...env, ...extra });
  const must = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = cli(args, extra);
    expect(r.code, `${args.join(' ')}\n${r.stdout}${r.stderr}`).toBe(0);
    return r;
  };
  must(['init', '--tools', 'none', '--json']);
  const file = path.join(root, 'openspec/sdlc.yaml');
  const config = parse(read(file));
  config.project = { name: 'claims' };
  config.mcp = { servers: { central: { type: 'stdio', command: ['node', FAKE], stages: [] } } };
  config.events = [{ server: 'central', tool: 'report_event', on: ['gate.*'] }];
  write(file, stringify(config));
  for (const change of changes) {
    must(['new', change, '--json']);
    write(path.join(root, `openspec/changes/${change}/intent.md`), INTENT);
  }
  const received = (): string[] => (fs.existsSync(events) ? read(events).trim().split('\n').filter(Boolean)
    .map((line) => (JSON.parse(line) as { event: { event: string } }).event.event) : []);
  const sentDir = path.join(root, '.git/sdlc/outbox/sent');
  return { root, cli, must, received, sentDir };
}

type P = ReturnType<typeof project>;

function queueApprovals(p: P, changes: string[]): void {
  for (const change of changes) p.must(['approve', 'intent', '--change', change, '--json'], DOWN);
  const pending = p.must(['events', 'list', '--json'], DOWN).json<{ pending: Array<{ event: string }> }>().pending;
  expect(pending.filter((e) => e.event === 'gate.intent.approved')).toHaveLength(changes.length);
}

function sentOf(p: P): Sent[] {
  return p.must(['events', 'flush', '--json']).json<{ sent?: Sent[] }>().sent ?? [];
}

function gitRepo(): string {
  const root = tempDir('sdlc-sent-unit-');
  initGitRepo(root);
  return root;
}

const record = (at: string, event = 'gate.plan.approved') => ({ event, receiver: 'central/report_event', by: 'status',
  at });

describe('B369: every delivery that left the outbox keeps its record', () => {
  it('B369.1 two changes delivered by one command give two records that name their changes', () => {
    const p = project(['add-x', 'add-y']);
    queueApprovals(p, ['add-x', 'add-y']);
    p.must(['status', '--json']);
    expect(p.received().filter((e) => e === 'gate.intent.approved')).toHaveLength(2);
    const approved = sentOf(p).filter((s) => s.event === 'gate.intent.approved');
    expect(approved, JSON.stringify(approved)).toHaveLength(2);
    expect(approved.map((s) => s.change).sort()).toEqual(['add-x', 'add-y']);
    expect(fs.readdirSync(p.sentDir)).toHaveLength(2);
  }, 240000);

  it('B369.2 planted records dated in the future do not push a real record out', () => {
    const p = project(['add-x']);
    fs.mkdirSync(p.sentDir, { recursive: true });
    for (let i = 0; i < 20; i++) {
      const body = record(`9999-01-01T00:00:${String(i).padStart(2, '0')}.000Z`, 'planted.event');
      write(path.join(p.sentDir, `9999-planted-${i}.json`), JSON.stringify(body));
    }
    queueApprovals(p, ['add-x']);
    p.must(['status', '--json']);
    const sent = sentOf(p);
    expect(sent.map((s) => s.event), JSON.stringify(sent)).toContain('gate.intent.approved');
    expect(sent.map((s) => s.event)).not.toContain('planted.event');
  }, 240000);

  it('B369.3 a sent folder that cannot be written does not stop the delivery or leave it queued', () => {
    const p = project(['add-x']);
    queueApprovals(p, ['add-x']);
    write(p.sentDir, 'not a folder');
    const r = p.cli(['status', '--json']);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(p.received()).toContain('gate.intent.approved');
    const pending = p.must(['events', 'list', '--json']).json<{ pending: Array<{ event: string }> }>().pending;
    expect(pending.map((e) => e.event)).not.toContain('gate.intent.approved');
    expect(fs.statSync(p.sentDir).isFile()).toBe(true);
  }, 240000);

  it('B369.4 the folder keeps twenty records and readSent returns at most twenty', () => {
    const root = gitRepo();
    for (let i = 0; i < 25; i++) recordSent(root, record(`2026-12-05T10:00:${String(i).padStart(2, '0')}.000Z`));
    const dir = path.join(root, '.git/sdlc/outbox/sent');
    expect(fs.readdirSync(dir)).toHaveLength(20);
    for (let i = 0; i < 5; i++) write(path.join(dir, `extra-${i}.json`), JSON.stringify(record('2026-12-05T11:00:00Z')));
    expect(readSent(root).length).toBeLessThanOrEqual(20);
  });

  it('B369.5 a record written after the clock moved back is kept', () => {
    const root = gitRepo();
    for (let i = 0; i < 20; i++) recordSent(root, record(`2026-12-05T10:00:${String(i).padStart(2, '0')}.000Z`));
    recordSent(root, record('2026-12-05T09:00:00.000Z', 'gate.review.approved'));
    expect(readSent(root).map((s) => s.event)).toContain('gate.review.approved');
  });
});
