import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { REPO_ROOT, git, humanEnv, initGitRepo, read, runCli, tempDir, write } from './helpers.js';

/**
 * B341 (OpenCode stand, 2026-11-25): an event waited in the outbox, `sdlc events list` showed it, and `sdlc events
 * flush` then printed "Delivered: 0; not delivered (they wait): 0." with an empty outbox: an ordinary command had
 * delivered it after it ran, and nothing said which one, when or to whom. Flush and list now name the events that left
 * the outbox, the receiver, the command that delivered them and the time. A waiting, dropped or failed event is never
 * shown as sent, and a record never holds the delivering command's arguments.
 */

const FAKE = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-server.mjs').replace(/\\/g, '/');
const DOWN = { FAKE_EXIT: '1' };
const INTENT = [
  '# Intent: x', '', 'Author: Pat. Status: draft. Source: idea', '', '## Problem', 'P.', '',
  '## Proposed outcome', 'O.', '', '## Affected users and systems', 'All.', '', '## Constraints', 'None', '',
  '## Success measures', 'M.', '',
  '## Out of scope', 'None', '', '## Open questions', 'None', '',
].join('\n');
const SENT_LINE = /^\s*gate\.intent\.approved to central\/report_event by sdlc status at \S+/m;

interface Sent {
  event: string;
  receiver: string;
  by: string;
  at: string;
}

function project() {
  const root = tempDir('sdlc-events-sent-');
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
  must(['new', 'add-x', '--json']);
  write(path.join(root, 'openspec/changes/add-x/intent.md'), INTENT);
  const received = (): string[] => (fs.existsSync(events) ? read(events).trim().split('\n').filter(Boolean)
    .map((line) => (JSON.parse(line) as { event: { event: string } }).event.event) : []);
  const sentDir = path.join(root, '.git/sdlc/outbox/sent');
  const sentFiles = (): string[] => (fs.existsSync(sentDir) ? fs.readdirSync(sentDir)
    .map((name) => read(path.join(sentDir, name))) : []);
  return { root, cli, must, received, sentFiles };
}

type P = ReturnType<typeof project>;

/** The intent approval waits in the outbox: the server is down while `approve` runs. */
function queueApproval(p: P): void {
  p.must(['approve', 'intent', '--change', 'add-x', '--json'], DOWN);
  expect(p.received()).not.toContain('gate.intent.approved');
  const pending = p.must(['events', 'list', '--json'], DOWN).json<{ pending: Array<{ event: string }> }>().pending;
  expect(pending.map((e) => e.event)).toContain('gate.intent.approved');
}

function flushJson(p: P, extra: NodeJS.ProcessEnv = {}) {
  return p.must(['events', 'flush', '--json'], extra).json<{ delivered: number; failed: number; sent?: Sent[] }>();
}

describe('B341: flush and list say what left the outbox', () => {
  it('B341.1 an event another command delivered is named with its receiver, the command and the time', () => {
    const p = project();
    queueApproval(p);
    p.must(['status', '--json']);
    expect(p.received()).toContain('gate.intent.approved');
    const json = flushJson(p);
    expect(json).toMatchObject({ delivered: 0, failed: 0 });
    const approved = (json.sent ?? []).filter((s) => s.event === 'gate.intent.approved');
    expect(approved, JSON.stringify(json)).toHaveLength(1);
    expect(approved[0]).toMatchObject({ receiver: 'central/report_event', by: 'status' });
    expect(Number.isNaN(Date.parse(approved[0].at))).toBe(false);
    const flushed = p.must(['events', 'flush']).stdout;
    expect(flushed).toContain('Delivered: 0; not delivered (they wait): 0.');
    expect(flushed).toContain('Left the outbox:');
    expect(flushed).toMatch(SENT_LINE);
    const listed = p.must(['events', 'list']).stdout;
    expect(listed).toContain('No events wait for delivery.');
    expect(listed).toMatch(SENT_LINE);
  }, 240000);

  it('B341.2 negative: an event still waiting is not shown as sent; flush reports it as not delivered', () => {
    const p = project();
    queueApproval(p);
    const json = flushJson(p, DOWN);
    expect(json.delivered).toBe(0);
    expect(json.failed).toBeGreaterThan(0);
    expect(json.sent).toEqual([]);
    expect(p.must(['events', 'flush'], DOWN).stdout).not.toContain('Left the outbox:');
    const pending = p.must(['events', 'list', '--json'], DOWN).json<{ pending: Array<{ event: string }> }>().pending;
    expect(pending.map((e) => e.event)).toContain('gate.intent.approved');
    expect(p.sentFiles()).toEqual([]);
  }, 240000);

  it('B341.3 negative: a wait dropped as stale is not shown as sent; the delivered approval is', () => {
    const p = project();
    p.must(['next', '--change', 'add-x', '--json'], DOWN);
    const waiting = p.must(['events', 'list', '--json'], DOWN).json<{ pending: Array<{ event: string }> }>().pending;
    expect(waiting.map((e) => e.event)).toContain('gate.intent.awaiting');
    queueApproval(p);
    p.must(['status', '--json']);
    expect(p.received()).not.toContain('gate.intent.awaiting');
    const sent = flushJson(p).sent ?? [];
    expect(sent.map((s) => s.event)).toContain('gate.intent.approved');
    expect(sent.map((s) => s.event)).not.toContain('gate.intent.awaiting');
  }, 240000);

  it('B341.4 negative: a record names the command path and never its arguments', () => {
    const p = project();
    queueApproval(p);
    p.must(['backlog', 'add', 'Secret title zebra-7731', '--json']);
    const sent = flushJson(p).sent ?? [];
    expect(sent.find((s) => s.event === 'gate.intent.approved'), JSON.stringify(sent))
      .toMatchObject({ by: 'backlog add' });
    const files = p.sentFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const text of files) expect(text).not.toContain('zebra-7731');
  }, 240000);
});
