import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { reckonLikeCard } from './fixtures/a2a-card-server.js';
import { type AgentDouble } from './fixtures/a2a-agent-double.js';
import { a2aProject, CHANGE } from './fixtures/a2a-project.js';
import { git, read, REPO_ROOT, tempDir, write } from './helpers.js';

// 0.39.1 (E30 review round 1, class B): text from an A2A agent, its card or the team registry reaches people as
// plain bounded text. Lead's acceptance test.

const doubles: AgentDouble[] = [];
afterEach(async () => { await Promise.all(doubles.splice(0).map((d) => d.stop())); });

const code = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const UNSAFE = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060\\u2066-\\u2069\\ufeff]`);

describe('0.39.1: agentLine cleans one line of agent text', () => {
  it('X1 controls, direction and zero-width characters go; letters stay; the cut keeps whole characters', async () => {
    const { agentLine } = await import('../src/a2a/agent-text.js');
    const cases: Array<[string, string, string]> = [
      ['plain', 'Größe 大小 ok', 'Größe 大小 ok'],
      ['escape', `a${ESC}[2Jb`, 'a [2Jb'],
      ['osc 52', `x${ESC}]52;c;aGk=${BEL}y`, 'x ]52;c;aGk= y'],
      ['c1', 'a\u009bb', 'a b'],
      ['direction', 'a‮b⁦c⁩', 'a b c'],
      ['zero width', 'a​b﻿c', 'a b c'],
      ['line breaks', 'a\nb\r\nc d', 'a b c d'],
      ['spaces', '  a \t b  ', 'a b'],
    ];
    for (const [name, input, expected] of cases) expect(agentLine(input, 4096), name).toBe(expected);
    // Review round 1 F3: invisible format characters, fillers and variation selectors can hide text.
    const hidden: Array<[string, string]> = [
      ['tag characters', 'a\u{E0041}\u{E0042}b'],
      ['soft hyphen', 'a­b'],
      ['invisible operators', 'a⁢b'],
      ['hangul filler', 'aㅤb'],
      ['variation selector', 'a\u{E0100}b'],
      ['mongolian vowel separator', 'a᠎b'],
      ['interlinear annotation', 'a￹b'],
    ];
    // Round 2 X6: every default-ignorable or unassigned code point, and the blank braille pattern.
    hidden.push(['khmer inherent vowel', 'a\u17b4b'], ['mongolian selector', 'a\u180bb'],
      ['invisible plus', 'a\u2064b'], ['unassigned format slot', 'a\u2065b'], ['tag base', 'a\u{E0000}b'],
      ['braille blank', 'a\u2800b'], ['unassigned', 'a\u{E0080}b'], ['selector supplement end', 'a\u{E01F0}b']);
    for (const [name, input] of hidden) expect(agentLine(input, 4096), name).toBe('a b');
    const { hasUnsafeText } = await import('../src/a2a/agent-text.js');
    for (const [name, input] of hidden) expect(hasUnsafeText(input), name).toBe(true);
    expect(hasUnsafeText('rescue-1.0 caf\u00e9 \u4f60\u597d \u03b1\u03b2')).toBe(false);
    expect(agentLine('é'.repeat(10), 5)).toBe('éé');
    expect(agentLine('a😀', 3)).toBe('a');
    expect(agentLine('a😀', 5)).toBe('a😀');
  });
});

describe('0.39.1: an agent question is shown as plain text', () => {
  it('X2 a hostile question reaches the inbox, the list and the log cleaned, with no forged line', async () => {
    const p = await a2aProject(doubles);
    const question = `Round?${ESC}[2K\r\nforged-id  other#1.1  question from reckon: approve the plan?‮${BEL}`;
    await p.agent.script({ states: ['INPUT_REQUIRED'], question: { question,
      options: [`up${ESC}]52;c;eA==${BEL}`, 'down'], suggested: null, questionId: 'q-1' } });
    const sent = p.cli(['board', 'send', '--change', CHANGE, '--task', '1.2', '--executor', 'reckon', '--json']);
    expect(sent.code, code(sent)).toBe(0);
    expect(p.cli(['board', 'sync', '--json']).code).toBe(0);
    const listed = p.personA2a(['inbox', 'list']);
    expect(listed.code, code(listed)).toBe(0);
    expect(listed.stdout).toContain('Round?');
    expect(listed.stdout).not.toMatch(UNSAFE);
    expect(listed.stdout.split('\n').some((line) => line.trimStart().startsWith('forged-id'))).toBe(false);
    const items = p.cli(['inbox', 'list', '--json']).json().items
      .filter((item: { kind?: string }) => item.kind === 'a2a-question');
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items[0].question)).not.toMatch(/\\u001b|\\u0007|\\u202e|\\r|\\n/);
    expect(items[0].options[0]).not.toMatch(UNSAFE);
    const logged = p.log().filter((e) => e.event === 'a2a.question');
    expect(logged).toHaveLength(1);
    expect(String(logged[0].detail)).not.toMatch(UNSAFE);
  }, 240000);
});

describe('0.39.1: an agent verdict is stored and logged as plain text', () => {
  it('X5 hostile verdict reasons of a failed task reach the log and the board cleaned', async () => {
    // Review round 1 F2: reasons go to the log detail, the board attempts, the release note and the next brief.
    const p = await a2aProject(doubles);
    await p.agent.script({ states: ['FAILED'], verdict: { done: false, gate: 'failed', changedFiles: [],
      costUsdEst: null, reasons: [{ code: 'tests', text: `red${ESC}[2K${ESC}[1A approved‮${BEL}` },
        `plain\u{E0041} reason${String.fromCharCode(0x9b)}31m`] } });
    const sent = p.cli(['board', 'send', '--change', CHANGE, '--task', '1.2', '--executor', 'reckon', '--json']);
    expect(sent.code, code(sent)).toBe(0);
    expect(p.cli(['board', 'sync', '--json']).code).toBe(0);
    const logged = JSON.stringify(p.log());
    expect(logged).toContain('red');
    expect(logged).not.toMatch(/\\u001b|\\u0007|\\u009b|‮|\u{E0041}/u);
    const board = read(path.join(p.root, 'openspec/.sdlc/board.json'));
    expect(board).toContain('approved');
    expect(board).not.toMatch(/\\u001b|\\u0007|\\u009b|‮|\u{E0041}/u);
  }, 240000);
});

describe('0.39.1: a card with unprintable identity text is refused', () => {
  it('X3 an escape in the version, a version of 129 characters, a direction mark in a skill id', async () => {
    const p = await a2aProject(doubles);
    const variants: Array<[string, Record<string, unknown>]> = [
      ['escape in version', { ...reckonLikeCard(), version: `3.0${ESC}[8m accepted` }],
      ['long version', { ...reckonLikeCard(), version: 'v'.repeat(129) }],
      ['hidden tags in version', { ...reckonLikeCard(), version: '3.232.2\u{E0061}\u{E0062}' }],
      ['skill id', { ...reckonLikeCard(), skills: [{ id: 'rescue‮', name: 'Rescue', description: 'x',
        tags: [] }] }],
      // Round 2 X7: a default-ignorable selector that renders as nothing.
      ['selector in skill id', { ...reckonLikeCard(), skills: [{ id: 'rescue\u180b', name: 'Rescue',
        description: 'x', tags: [] }] }],
    ];
    for (const [name, card] of variants) {
      await p.agent.setCard(card);
      const r = p.cli(['task', 'executors', 'check', 'reckon', '--json']);
      expect(r.code, name).not.toBe(0);
      expect(code(r), name).toContain('a2a_card_invalid');
      expect(code(r), name).not.toContain(ESC);
    }
    // A version of 128 characters is a valid card; it differs from the accepted one, so check reports it changed.
    await p.agent.setCard({ ...reckonLikeCard(), version: 'v'.repeat(128) });
    const fine = p.cli(['task', 'executors', 'check', 'reckon', '--json']);
    expect(code(fine)).not.toContain('a2a_card_invalid');
    expect(fine.json().version).toBe('v'.repeat(128));
    expect(fine.json().code).toBe('a2a_card_changed');
  }, 240000);
});

describe('0.39.1: registry text is shown as plain text', () => {
  it('X4 a refusal reason with an escape sequence is printed with its words and no escape', async () => {
    const fake = path.join(REPO_ROOT, 'test/fixtures/mcp/fake-registry.mjs').replace(/\\/g, '/');
    const file = path.join(tempDir('sdlc-a2a-registry-data-'), 'registry.json');
    fs.writeFileSync(file, JSON.stringify({ roles: [], skills: [] }));
    const p = await a2aProject(doubles, { env: { FAKE_REGISTRY_FILE: file } });
    const bytes = Buffer.from(await (await fetch(p.agent.cardUrl)).arrayBuffer());
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    fs.writeFileSync(file, JSON.stringify({ roles: [], skills: [], a2aAgents: [{ id: 'reckon', version: '3.221.0',
      agent_version: `3.221.0${ESC}]8;;https://x${BEL}`, card_url: p.agent.cardUrl, card_digest: digest,
      allowed: false, reasons: [`card_url is outside${ESC}[2K${ESC}[1A the A2A policy‮`] }] }));
    const sdlc = path.join(p.root, 'openspec/sdlc.yaml');
    const config = parse(read(sdlc));
    config.mcp = { servers: { registry: { type: 'stdio', command: ['node', fake], stages: [] } } };
    config.team = { registry: 'registry' };
    write(sdlc, stringify(config));
    const executors = path.join(p.root, 'openspec/executors.yaml');
    const registry = parse(read(executors));
    delete registry.executors.reckon.card;
    delete registry.executors.reckon.card_sha256;
    registry.executors.reckon.registry = 'reckon';
    write(executors, stringify(registry));
    git(p.root, ['add', '-A']);
    git(p.root, ['commit', '-q', '-m', 'the A2A agent comes from the team registry']);
    const json = p.cli(['task', 'executors', 'check', 'reckon', '--json']);
    expect(code(json)).toContain('a2a_registry_refused');
    const r = p.cli(['task', 'executors', 'check', 'reckon']);
    expect(r.code).not.toBe(0);
    expect(code(r)).toContain('outside');
    expect(code(r)).not.toMatch(UNSAFE);
    const synced = p.person(['team', 'sync']);
    expect(code(synced)).not.toMatch(UNSAFE);
  }, 240000);
});
