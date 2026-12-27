import { describe, expect, it } from 'vitest';
import { parseBacklogText, renderBacklog } from '../src/core/backlog-format.js';
import { parseEpicStatusLine, renderEpicStatusLine, type EpicStatus } from '../src/core/backlog-epic-status.js';
import { authorizeMandate, type Mandate } from '../src/core/mandates.js';
import { tokenDigestHex } from '../src/core/tokens.js';

/**
 * B383 review F3-F5: the persisted `Status:` line round-trips any author and note, only the exact form under an
 * epic heading is an assessment, and a mandate decision is tied to its subject. Oracle: the spec backlog-epic-status
 * (the latest and every earlier assessment are kept; hand-written text is kept as written) and design of B382 (a
 * decision is checked against what it acts on).
 */

const BASE: EpicStatus = {
  state: 'at-risk', at: '2026-12-22T10:00:00.000Z', by: 'Maria Ruiz <maria@nw.example>',
  counts: { open: 2, inProgress: 1, done: 0, dropped: 3 },
};

describe('B383 F3: a Status line round-trips', () => {
  const hostile: EpicStatus[] = [
    { ...BASE, by: 'Ann "Q" O\'Neil <a\\b@example.org>', note: 'say "no" \\ then\ttab' },
    { ...BASE, by: 'agent-space-coordinator', mandate: 'M12', note: '\u0437\u0430\u043c\u0435\u0442\u043a\u0430 \u{1f680}' },
    { ...BASE, state: 'blocked', note: 'Status: on-track at x by "y"' },
    { ...BASE, state: 'on-track' },
  ];
  for (const status of hostile) {
    it(`parse(render(x)) equals x: ${status.by} / ${status.note ?? 'no note'}`, () => {
      const line = renderEpicStatusLine(status);
      expect(line.includes('\n')).toBe(false);
      expect(parseEpicStatusLine(line)).toEqual(status);
    });
  }

  it('negative: lines that are not in the form sdlc writes are not assessments', () => {
    const good = renderEpicStatusLine({ ...BASE, note: 'A' });
    const variants = [
      good.replace('"A"', '"\\u0041"'),
      good.replace('open 2', 'open 002'),
      good.replace('at-risk', 'late'),
      good.replace(' by "Maria Ruiz <maria@nw.example>"', ''),
      good.replace('2026-12-22T10:00:00.000Z', '2026-12-22 10:00'),
      `${good} `,
      good.replace('note "A"', 'note "A'),
    ];
    for (const line of variants) expect(parseEpicStatusLine(line), line).toBeUndefined();
  });
});

describe('B383 F4: only the lines right under an epic heading are assessments', () => {
  const status = renderEpicStatusLine(BASE);
  const text = [
    '# Backlog', '', 'Order is priority.', '<!-- next-B: 3 -->', '<!-- next-E: 2 -->', '',
    '## E1 Checkout', status,
    '', '### B1 [open] Card payments', status,
    '```text', status, '```',
    '', '### Notes', status,
    '', '## Unassigned', status,
    '', '### B2 [open] Gift cards', '',
  ].join('\n');

  it('the epic keeps one assessment; the other Status lines stay text, byte for byte, after a save', () => {
    const backlog = parseBacklogText(text);
    expect(backlog.epics[0].statusHistory).toEqual([BASE]);
    const rendered = renderBacklog(backlog, text);
    expect(rendered.split(status).length - 1).toBe(5);
    expect(parseBacklogText(rendered).epics[0].statusHistory).toEqual([BASE]);
    expect(renderBacklog(parseBacklogText(rendered), rendered)).toBe(rendered);
  });

  it('a hand-written Status line in another form under the epic stays as written', () => {
    const odd = 'Status: at-risk, waiting on legal';
    const backlog = parseBacklogText(text.replace(`## E1 Checkout\n${status}`, `## E1 Checkout\n${odd}`));
    expect(backlog.epics[0].statusHistory).toBeUndefined();
    expect(renderBacklog(backlog)).toContain(odd);
  });
});

describe('B383 F5: a mandate decision is tied to its subject', () => {
  const token = 'token-for-a-unit-test';
  const mandate: Mandate = {
    id: 'M1', agent: 'coordinator', decisions: ['move', 'drop', 'epic-status'], epics: ['E1'], count: 5, left: 5,
    expires: '2999-01-01T00:00:00.000Z', grantedBy: 'Maria', grantedAt: '2026-12-22T10:00:00.000Z',
    tokenSha256: tokenDigestHex(token),
  };
  const use = { agent: 'coordinator', token };
  const item = { status: 'open', epic: 'E1' };

  it('move and drop need an item; epic-status needs an epic and no item', () => {
    expect(authorizeMandate([mandate], { ...use, decision: 'move', epic: 'E1' })).toEqual({
      refusal: 'mandate_out_of_scope' });
    expect(authorizeMandate([mandate], { ...use, decision: 'drop', epic: 'E1' })).toEqual({
      refusal: 'mandate_out_of_scope' });
    expect(authorizeMandate([mandate], { ...use, decision: 'epic-status', item, epic: 'E1' })).toEqual({
      refusal: 'mandate_out_of_scope' });
    expect(authorizeMandate([mandate], { ...use, decision: 'epic-status' })).toEqual({
      refusal: 'mandate_out_of_scope' });
  });

  it('negative: the right subject passes', () => {
    expect(authorizeMandate([mandate], { ...use, decision: 'move', item })).toEqual({ mandate });
    expect(authorizeMandate([mandate], { ...use, decision: 'epic-status', epic: 'E1' })).toEqual({ mandate });
  });
});
