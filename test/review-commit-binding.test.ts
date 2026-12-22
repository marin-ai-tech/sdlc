import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseApproval } from '../src/core/approval-records.js';
import { cleanReviewHead } from '../src/core/review-commit.js';
import { git, initGitRepo, tempDir, write } from './helpers.js';

/**
 * A review approval may carry the clean commit it was made on. A record without it is a legacy decision and stays
 * valid; a record whose commit is not a full lower-case SHA is not an approval at all.
 */

const RECORD = { role: 'code-owner', by: 'Reviewer', at: '2026-11-15T00:00:00Z', digest: 'digest' };

describe('a review approval record and its commit', () => {
  it('keeps legacy decisions and full SHA-1 or SHA-256 commits', () => {
    expect(parseApproval(RECORD)).toMatchObject(RECORD);
    for (const reviewCommit of ['a'.repeat(40), 'b'.repeat(64)]) {
      expect(parseApproval({ ...RECORD, reviewCommit })).toMatchObject({ reviewCommit });
    }
  });

  it('negative: a short, upper-case, non-hex or non-string commit makes the record no approval', () => {
    const malformed = ['a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'x'.repeat(40), null, 42, ['a'.repeat(40)]];
    for (const reviewCommit of malformed) {
      expect(parseApproval({ ...RECORD, reviewCommit })).toBeUndefined();
    }
  });
});

describe('the clean commit of a review', () => {
  it('is HEAD while only openspec/ differs, and none once a file outside it does', () => {
    const root = tempDir('review-binding-');
    initGitRepo(root);
    write(join(root, 'src/index.js'), 'export const value = 1;\n');
    git(root, ['add', '--', 'src/index.js']);
    git(root, ['commit', '-qm', 'initial']);
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    write(join(root, 'openspec/changes/example/review.md'), '# Review\n');
    expect(cleanReviewHead(root)).toBe(head);
    write(join(root, 'src/other.js'), 'untracked\n');
    expect(cleanReviewHead(root)).toBeUndefined();
  });

  it('negative: a repository without a commit has no clean commit', () => {
    const root = tempDir('review-binding-empty-');
    initGitRepo(root);
    expect(cleanReviewHead(root)).toBeUndefined();
  });
});
