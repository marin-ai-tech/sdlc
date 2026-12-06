import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { git as readGit } from '../src/core/git.js';
import { git, initGitRepo, tempDir, write } from './helpers.js';

/**
 * B365 (GitHub CI on 0.37.0, Linux Node 22, check run 145225136789): test/immutable-board-project.test.ts compared
 * the seed repository's bytes and found .git/objects/maintenance.lock gone between the snapshot and the check. Git
 * started background maintenance after the fixture's commit. Fixture repositories now keep Git quiet: no automatic
 * maintenance and no automatic gc, so nothing but the test changes a fixture's files.
 */

function config(root: string, key: string): string {
  return readGit(root, ['config', '--get', key]).stdout.trim();
}

describe('B365: fixture repositories run no background Git maintenance', () => {
  it('B365.1 a repository made by initGitRepo turns off automatic maintenance and gc', () => {
    const root = tempDir('sdlc-quiet-git-');
    initGitRepo(root);
    expect(config(root, 'maintenance.auto')).toBe('false');
    expect(config(root, 'gc.auto')).toBe('0');
  });

  it('B365.2 commits in such a repository leave no maintenance lock or new pack behind', () => {
    const root = tempDir('sdlc-quiet-git-commits-');
    initGitRepo(root);
    for (let i = 0; i < 30; i++) {
      write(path.join(root, `f${i}.txt`), `${i}\n`);
      git(root, ['add', '-A']);
      git(root, ['commit', '-qm', `c${i}`]);
    }
    const objects = path.join(root, '.git/objects');
    expect(fs.existsSync(path.join(objects, 'maintenance.lock'))).toBe(false);
    expect(fs.readdirSync(path.join(objects, 'pack')).filter((name) => name.endsWith('.pack'))).toEqual([]);
  });
});
