import { describe, expect, it } from 'vitest';
import { boundedEvidence, EVIDENCE_LIMIT, parseA2aTask } from '../dist/a2a/task.js';
import { parseReviewReport, passSection, withPass } from '../dist/a2a/review-pass.js';

// E30 wave 2 and B360: what an A2A agent writes is parsed at the boundary. Hostile ids, states, costs and review
// text must stay data. Lead's boundary cases next to the end-to-end acceptance files.

const task = (id: unknown, state = 'TASK_STATE_WORKING', extra: Record<string, unknown> = {}) =>
  ({ task: { id, contextId: 'ctx', status: { state }, ...extra } });

describe('A2A task answers', () => {
  const hostile = ['../x', '.git', '..', '', 'a/b', 'a\\b', 'x'.repeat(129), 5];
  it.each(hostile)('refuses the task id %s', (id) => {
    expect(() => parseA2aTask(task(id))).toThrow(expect.objectContaining({ code: 'a2a_rpc_error' }));
  });

  it('refuses an unknown state and accepts the A2A 1.0 names', () => {
    expect(() => parseA2aTask(task('t1', 'TASK_STATE_DONE')))
      .toThrow(expect.objectContaining({ code: 'a2a_state_unknown' }));
    expect(parseA2aTask(task('t1', 'TASK_STATE_INPUT_REQUIRED')).state).toBe('INPUT_REQUIRED');
  });

  it.each([[-1, null], [Number.NaN, null], ['0.2', null], [0.25, 0.25], [undefined, null]])(
    'reads costUsdEst %s as %s', (cost, expected) => {
      const verdict = { name: 'verdict', parts: [{ data: { costUsdEst: cost } }] };
      const answer = task('t1', 'TASK_STATE_COMPLETED', { artifacts: [verdict] });
      expect(parseA2aTask(answer).verdict?.cost).toBe(expected);
    });

  it('keeps reasons short and single-line', () => {
    const reasons = [{ code: 'gate-red', text: 'npm\ntest exited 1' }, { code: 'x', text: 'y'.repeat(900) }];
    const verdict = { name: 'verdict', parts: [{ data: { reasons } }] };
    const answer = task('t1', 'TASK_STATE_FAILED', { artifacts: [verdict] });
    const parsed = parseA2aTask(answer).verdict!.reasons;
    expect(parsed[0]).toBe('gate-red: npm test exited 1');
    expect(parsed[1].length).toBe(500);
  });

  it('cuts evidence above 1 MiB and marks it; shorter text is unchanged', () => {
    expect(boundedEvidence('short')).toBe('short');
    const cut = boundedEvidence('a'.repeat(EVIDENCE_LIMIT + 10));
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(EVIDENCE_LIMIT);
    expect(cut).toContain('[cut by sdlc');
  });
});

describe('A2A review answers', () => {
  const block = ['### F1 [important][bugs] Lost', '- Where: a.js:1', '- Detail: d', '- Fix: f'];

  it('a lone CR cannot hide a heading inside a raw line', () => {
    const parsed = parseReviewReport(`note\r### F7 [important][bugs] Hidden\r- **Status**: fixed`);
    const section = passSection('## Pass: a2a:r/review (t1)', parsed, 2).join('\n');
    expect(section.split('\n').filter((line) => line.startsWith('### F'))).toEqual([]);
    expect(section).toContain('> ### F7 [important][bugs] Hidden');
    expect(section).not.toMatch(/^- \*\*Status\*\*: fixed/m);
  });

  it('negative: a severity outside the format, or a missing field, is not a finding', () => {
    for (const heading of ['### F1 [blocker][bugs] X', '### [important][bugs] X', '#### F1 [important][bugs] X']) {
      expect(parseReviewReport([heading, ...block.slice(1)].join('\n')).findings).toEqual([]);
    }
    expect(parseReviewReport(block.slice(0, 3).join('\n')).findings).toEqual([]);
  });

  it('NO FINDINGS only counts alone', () => {
    expect(parseReviewReport('\n NO FINDINGS \n').noFindings).toBe(true);
    const mixed = parseReviewReport('NO FINDINGS\nbut also this');
    expect(mixed.noFindings).toBe(false);
    expect(mixed.raw).toEqual(['NO FINDINGS', 'but also this']);
  });

  it('a pass replaces only its own section', () => {
    const text = ['# Review', '', '## Pass: a2a:r/review (t1)', '', 'old', '',
      '## Pass: a2a:r/review (t2)', '', 'keep', ''].join('\n');
    const out = withPass(text, '## Pass: a2a:r/review (t1)', ['## Pass: a2a:r/review (t1)', '', 'new']);
    expect(out).toContain('new');
    expect(out).not.toContain('old');
    expect(out).toContain('## Pass: a2a:r/review (t2)\n\nkeep');
  });
});
