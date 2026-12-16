import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers.js';

/**
 * The documentation names what the A2A epic shipped: an A2A agent registered as an executor, its card checked and
 * accepted by a person, a task sent and landed under the gates, an agent's question answered by a person, a review
 * pass by an agent, and agents taken from the team registry. Lead's acceptance test for the epic's docs item.
 */

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

function missing(rel: string, terms: string[]): string[] {
  const text = read(rel);
  return terms.filter((term) => !text.includes(term)).map((term) => `${rel}: ${term}`);
}

const GUIDE = 'assets/guide/en/executors.md';
const HANDBOOK = 'docs/en/handbook/10-multi-agent.md';
const COMMANDS = ['sdlc task executors check', 'sdlc task executors accept', '--expect-digest', 'sdlc board send',
  'sdlc board sync', 'sdlc task answer', 'sdlc review a2a', '--continue'];
const FIELDS = ['type: a2a', 'card:', 'registry:', 'token_env:', 'workspace:', 'card_sha256', 'skill:',
  'review_skill:', 'scratch:'];
const REFUSALS = ['a2a_card_changed', 'a2a_card_not_accepted', 'a2a_registry_refused', 'a2a_registry_mismatch',
  'a2a_workspace_dirty', 'a2a_result_refused', 'agent_cannot_answer'];
const SHIPPED = [GUIDE, HANDBOOK, 'assets/guide/en/review.md', 'assets/guide/en/team.md'];

describe('E30 documentation', () => {
  it('D1 sdlc guide has an executors page with every A2A command, field and refusal', () => {
    expect(missing(GUIDE, [...COMMANDS, ...FIELDS, ...REFUSALS])).toEqual([]);
  });

  it('D2 the handbook walks through the same commands and fields', () => {
    expect(missing(HANDBOOK, [...COMMANDS, ...FIELDS, 'a2a_registry_refused', 'a2a_card_changed'])).toEqual([]);
  });

  it('D3 the review and team pages point at the A2A parts', () => {
    expect(missing('assets/guide/en/review.md', ['sdlc review a2a', 'Raw report'])).toEqual([]);
    expect(missing('assets/guide/en/team.md', ['list_a2a_agents', 'registry:'])).toEqual([]);
  });

  it('D5 the handbook has a worked example from the card to the review pass, and the guide points at it', () => {
    // Guide articles stay within 4096 bytes (test/guide.test.ts), so the example lives in handbook section 10.8.
    expect(read(GUIDE)).toContain('Handbook section 10.8');
    const text = read(HANDBOOK);
    const start = text.indexOf('### With Reckon serve and SkillForge');
    expect(start, 'no "### With Reckon serve and SkillForge" section').toBeGreaterThan(-1);
    const next = text.slice(start + 1).search(/\n#{2,3} /);
    const section = text.slice(start, next === -1 ? undefined : start + 1 + next);
    const steps = ['sdlc task executors check', '--expect-digest', 'sdlc board send', 'sdlc board sync --wait',
      'sdlc inbox list', 'sdlc task answer', 'sdlc verify', 'sdlc review a2a'];
    expect(steps.filter((step) => !section.includes(step))).toEqual([]);
    const order = steps.map((step) => section.indexOf(step));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('D6 the review parts say to commit the log and the evidence before a review pass', () => {
    const note = /commit the log and the verification evidence before `sdlc review a2a`/i;
    const without = [GUIDE, 'assets/guide/en/review.md'].filter((rel) => !note.test(read(rel)));
    expect(without).toEqual([]);
  });

  it('D7 the registry parts say an agent must be active in the registry to be served', () => {
    const note = /must be active in the (?:team )?registry/i;
    const without = [GUIDE, 'assets/guide/en/team.md'].filter((rel) => !note.test(read(rel)));
    expect(without).toEqual([]);
  });

  it('D8 negative: no shipped page carries a stand path or a digest from the E2E run', () => {
    const stand = ['e2e-a2a', 'shop-ws', '1cc3be4e', 'sf-data', 'Lida', 'Petr'];
    const found = SHIPPED.flatMap((rel) => stand.filter((value) => read(rel).includes(value))
      .map((value) => `${rel}: ${value}`));
    expect(found).toEqual([]);
  });

  it('D4 negative: no shipped page names a token value, a private address or a bearer header value', () => {
    const found: string[] = [];
    for (const rel of SHIPPED) {
      const text = read(rel);
      const hits = [
        ...text.matchAll(/\b(?:10|127|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?:\.\d{1,3})?\b/g),
        ...text.matchAll(/Bearer\s+[A-Za-z0-9._~+/-]{8,}/g),
        ...text.matchAll(/\b[A-Za-z0-9_-]{43}\b/g),
      ];
      for (const m of hits) found.push(`${rel}: ${m[0]}`);
    }
    expect(found).toEqual([]);
  });
});
