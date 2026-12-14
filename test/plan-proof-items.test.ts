import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from './helpers.js';
import { readPlanProof } from '../src/core/plan-files.js';

// E2E runs 1 and 2 (R1-N4, B362): a Proof item wrapped over several lines reached the agent cut into half-sentences
// ("- gives 9000; ..."), and the brief prefixed items that already had a list marker ("- - `npm test` ...").
// W4 used one-line items only. Lead's acceptance test: each Proof item is one entry, whole and without its marker.

function proof(lines: string[]): string[] {
  const dir = tempDir('sdlc-plan-proof-');
  write(path.join(dir, 'plan.md'), ['# Plan', '', '## Proof', '', ...lines, '', '## Rollback', '', 'Revert.', '']
    .join('\n'));
  return readPlanProof(dir);
}

describe('B362: Proof items reach the brief whole', () => {
  it('P1 a list item wrapped over three lines is one entry without its marker', () => {
    expect(proof([
      '- `npm test` with these cases: 1999 x 10 gives 18991; 1000 x 9',
      '  gives 9000; 1000 x 11 with SPRING10 gives 9405; 1000 x 10 with SPRING10 gives',
      '  9500. The existing files stay unchanged and pass.',
      '- `node -e "import(\'./src/cart.js\')"` loads without error',
    ])).toEqual([
      '`npm test` with these cases: 1999 x 10 gives 18991; 1000 x 9 gives 9000; 1000 x 11 with SPRING10 gives 9405;'
        + ' 1000 x 10 with SPRING10 gives 9500. The existing files stay unchanged and pass.',
      '`node -e "import(\'./src/cart.js\')"` loads without error',
    ]);
  });

  it('P2 numbered and starred items and a plain paragraph are entries; a blank line ends a paragraph', () => {
    expect(proof(['1. first check', '   continued', '* second check', '', 'A paragraph that', 'wraps.', '',
      'Another paragraph.'])).toEqual(['first check continued', 'second check', 'A paragraph that wraps.',
      'Another paragraph.']);
  });

  it('P3 one-line items are unchanged apart from the marker; HTML comments and other sections stay out', () => {
    const entries = proof(['- `npm test` passes', '<!-- a note -->', '- `npm run typecheck` passes']);
    expect(entries).toEqual(['`npm test` passes', '`npm run typecheck` passes']);
    expect(entries.join('\n')).not.toContain('Revert.');
    expect(entries.join('\n')).not.toMatch(/^- /m);
  });
});
