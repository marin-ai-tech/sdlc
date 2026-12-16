import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readExecutors } from '../src/core/executors.js';
import { REPO_ROOT, tempDir } from './helpers.js';

/**
 * The books show how to work with an external agent over A2A and how SkillForge helps with agents: a worked example
 * page, a section of the SkillForge page, a course lesson, and the index and glossary entries. Lead's acceptance
 * test for the docs change a2a-agents-in-the-books (owner request, 2026-12-15).
 */

function read(rel: string): string {
  const file = path.join(REPO_ROOT, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function missing(rel: string, terms: string[]): string[] {
  const text = read(rel);
  return terms.filter((term) => !text.includes(term)).map((term) => `${rel}: ${term}`);
}

/** The text of the section that starts with `heading`, up to the next heading of the same or a higher level. */
function section(rel: string, heading: string): string {
  const lines = read(rel).split('\n');
  const start = lines.findIndex((line) => line.startsWith(heading));
  if (start === -1) return '';
  const level = /^#+/.exec(heading)?.[0].length ?? 2;
  const ends = new RegExp(`^#{1,${level}} `);
  let fenced = false;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('```')) fenced = !fenced;
    if (!fenced && ends.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

const EXAMPLE = 'docs/en/36-a2a-agent-example.md';
const SKILLFORGE = 'docs/en/35-sdlc-and-skillforge.md';
const COURSE = 'docs/en/course/10-multi-agent.md';
const HANDBOOK = 'docs/en/handbook/10-multi-agent.md';
const GUIDE = 'assets/guide/en/executors.md';
const PAGES = [EXAMPLE, SKILLFORGE, COURSE, 'docs/en/README.md', 'docs/en/glossary.md'];

/** Every fenced yaml block of a page that defines executors. */
function executorBlocks(rel: string): string[] {
  const blocks = [...read(rel).matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1]);
  return blocks.filter((block) => /^executors:/m.test(block));
}

/** The error a yaml block gets from the executors parser, or undefined when it parses. */
function executorsError(block: string): string | undefined {
  const root = tempDir('sdlc-books-');
  try {
    fs.mkdirSync(path.join(root, 'openspec'));
    fs.writeFileSync(path.join(root, 'openspec', 'executors.yaml'), block);
    readExecutors(root);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('A2A agents in the books', () => {
  it('B1 page 36 walks an external agent through one task in the order a team runs it', () => {
    const steps = ['type: a2a', 'sdlc task executors check', '--expect-digest', 'sdlc board send', 'sdlc board sync',
      'sdlc inbox list', 'sdlc task answer', 'sdlc task check-result', 'sdlc verify', 'sdlc review a2a'];
    const text = read(EXAMPLE);
    expect(steps.filter((step) => !text.includes(step))).toEqual([]);
    const order = steps.map((step) => text.indexOf(step));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('B2 page 36 names the refusals a team meets and the safety model, with the pinned workspace', () => {
    expect(missing(EXAMPLE, ['a2a_card_changed', 'a2a_token_missing', 'a2a_workspace_dirty', 'a2a_workspace_busy',
      'a2a_workspace_invalid', 'a2a_branch_exists', 'a2a.result_refused', 'agent_cannot_answer',
      'agent_cannot_accept_card', 'core.fsmonitor', 'only with agents you trust', 'Known limits'])).toEqual([]);
  });

  it('B3 the SkillForge page has a section on A2A agents with the order of checks and the person\'s acceptance', () => {
    const text = section(SKILLFORGE, '## 35.7. A2A agents from the registry');
    expect(text, 'no "## 35.7. A2A agents from the registry" section').not.toBe('');
    const terms = ['registry:', 'get_a2a_agent', 'list_a2a_agents', 'sdlc team sync', 'a2a_registry_refused',
      'a2a_registry_mismatch', 'a2a_registry_unavailable', 'active', 'candidate', '--expect-digest',
      '36-a2a-agent-example.md'];
    expect(terms.filter((term) => !text.includes(term))).toEqual([]);
    const checks = section(SKILLFORGE, '### The order of checks');
    const codes = ['a2a_registry_unavailable', 'a2a_registry_refused', 'a2a_registry_mismatch', 'a2a_card_changed'];
    const order = codes.map((t) => checks.indexOf(t));
    expect(order.every((at) => at > -1), 'every check is in "### The order of checks"').toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('B4 the course has lesson 10.8 and the index and glossary point at the new parts', () => {
    expect(section(COURSE, '## Lesson 10.8')).toContain('sdlc board send');
    expect(missing('docs/en/README.md', ['36-a2a-agent-example.md'])).toEqual([]);
    expect(missing('docs/en/glossary.md', ['A2A agent', 'Agent card', 'Card digest', 'Workspace'])).toEqual([]);
  });

  it('B6 every executors.yaml example in the books passes the executors parser', () => {
    const pages = [EXAMPLE, SKILLFORGE, COURSE, HANDBOOK, GUIDE];
    const blocks = pages.flatMap((rel) => executorBlocks(rel).map((block) => ({ rel, block })));
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    const errors = blocks.map(({ rel, block }) => ({ rel, error: executorsError(block) }));
    expect(errors.filter((entry) => entry.error !== undefined)).toEqual([]);
  });

  it('B7 negative: the books do not promise what 0.39.1 does not do', () => {
    const wrong = [
      'accepted: true',
      'prints each new',
      'line per state',
      'next brief carries the reason',
      'Every refusal comes before the claim',
      'Every refusal of `board send` comes before the claim',
      'cannot redirect sdlc\'s git',
      'Its text reaches people as one plain line',
      'works only inside its workspace',
    ];
    const pages = [EXAMPLE, SKILLFORGE, COURSE, HANDBOOK, GUIDE];
    const found = pages.flatMap((rel) => wrong.filter((term) => read(rel).includes(term)).map((t) => `${rel}: ${t}`));
    expect(found).toEqual([]);
  });

  it('B8 negative: the A2A pages name no private address, bearer value or token-shaped value', () => {
    const texts = [read(EXAMPLE), section(SKILLFORGE, '## 35.7.'), section(COURSE, '## Lesson 10.8')];
    const hits = texts.flatMap((text) => [
      ...text.matchAll(/\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?:\.\d{1,3})?\b/g),
      ...text.matchAll(/Bearer\s+[A-Za-z0-9._~+/-]{8,}/g),
      ...text.matchAll(/(?<![#\w-])[A-Za-z0-9_-]{43}(?![\w-])/g),
    ].map((m) => m[0]));
    expect(hits).toEqual([]);
  });

  it('B5 negative: no stand names, record ids or backlog ids, and SkillForge never runs or hosts the agent', () => {
    const banned = ['e2e-a2a', 'shop-ws', 'sf-data', '1cc3be4e'];
    const found = PAGES.flatMap((rel) => banned.filter((term) => read(rel).includes(term)).map((t) => `${rel}: ${t}`));
    expect(found).toEqual([]);
    const fresh = [read(EXAMPLE), section(SKILLFORGE, '## 35.7.'), section(COURSE, '## Lesson 10.8')].join('\n');
    expect(fresh.match(/\bB\d{3}\b|\bE30\b/g) ?? []).toEqual([]);
    const hosting = /SkillForge (?:runs|hosts|starts|launches) (?:the |an )?(?:A2A )?agent/i;
    expect(PAGES.filter((rel) => hosting.test(read(rel)))).toEqual([]);
  });
});
