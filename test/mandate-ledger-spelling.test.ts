import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ledgerPath } from '../src/core/mandate-ledger.js';
import { git, humanEnv, initGitRepo, runCli, tempDir } from './helpers.js';

/**
 * B391 ledger, found while scanning for the B395 short-path pattern: the ledger file is named from the project root
 * relative to git's top, and the root is taken as given. A project reached through a directory link (a junction on
 * Windows, a symlink elsewhere; a Windows 8.3 short name is the same case) gave another ledger name, and an empty
 * ledger takes the store as it is. Oracle: the B391 acceptance (D165: revoke, commit, git revert that commit: still
 * revoked), whatever spelling of the project folder the command starts in.
 */

const COORDINATOR = 'agent-space-coordinator';
const STORE = 'openspec/mandates.yaml';

function project() {
  const root = tempDir('sdlc-ledger-spelling-');
  initGitRepo(root);
  git(root, ['config', 'user.email', 'maria@nw.example']);
  git(root, ['config', 'user.name', 'Maria Ruiz']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  const person = humanEnv(tempDir('sdlc-home-'));
  const cli = (args: string[], at = root) => runCli(args, at, person);
  expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
  const epic = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
  const item = cli(['backlog', 'add', 'Gift cards', '--epic', epic, '--json']).json().item.id as string;
  cli(['backlog', 'add', 'Refunds', '--epic', epic, '--json']);
  const granted = cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', epic,
    '--count', '5', '--expires', '7d', '--json']);
  expect(granted.code, granted.stdout + granted.stderr).toBe(0);
  const mandate = { id: granted.json().mandate.id as string, token: granted.json().token as string };
  const agent = (args: string[], at: string) =>
    runCli(args, at, { ...person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: mandate.token });
  const commit = (message: string) => {
    git(root, ['add', '--', STORE, 'openspec/backlog.md']);
    git(root, ['commit', '-q', '-m', message]);
  };
  return { root, cli, agent, item, mandate, commit };
}

/**
 * A directory link to the project in another folder; null when the filesystem cannot make one. A command started in
 * the link keeps its spelling as the working folder only on Windows (a junction); Linux reports the real folder, so
 * there the CLI cases pass either way and the in-process case is the proof.
 */
function linkTo(root: string): string | null {
  const link = path.join(tempDir('sdlc-ledger-link-'), 'project-link');
  try {
    fs.symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  }
  return link;
}

function code(result: ReturnType<typeof runCli>): string {
  return result.json().status[0].code as string;
}

describe('B391: one ledger for a project, whatever folder spelling a command starts in', () => {
  it('the ledger path of a project reached through a link is the ledger path of the project', ({ skip }) => {
    const root = tempDir('sdlc-ledger-path-');
    initGitRepo(root);
    const sub = path.join(root, 'packages', 'app');
    fs.mkdirSync(sub, { recursive: true });
    const link = linkTo(root);
    if (!link) skip('Filesystem cannot create a directory link; a separate link run is required');
    expect(ledgerPath(link!)).toBe(ledgerPath(root));
    expect(path.basename(ledgerPath(link!))).toBe('mandates.jsonl');
    // A subfolder project keeps its own file (review F5), the same through the link.
    expect(ledgerPath(path.join(link!, 'packages', 'app'))).toBe(ledgerPath(sub));
    expect(ledgerPath(sub)).not.toBe(ledgerPath(root));
  }, 60000);

  it('revoke, commit, revert: an agent starting through a link to the project is still refused as revoked', ({ skip }) => {
    const p = project();
    const link = linkTo(p.root);
    if (!link) skip('Filesystem cannot create a directory link; a separate link run is required');
    p.commit('grant');
    expect(p.cli(['mandate', 'revoke', p.mandate.id, '--note', 'done', '--json']).code).toBe(0);
    p.commit('revoke');
    git(p.root, ['revert', '--no-edit', 'HEAD']);
    expect(fs.readFileSync(path.join(p.root, STORE), 'utf8')).not.toMatch(/revoked_at/);
    const backlog = fs.readFileSync(path.join(p.root, 'openspec/backlog.md'));
    const direct = p.agent(['mandate', 'move', p.item, '--top', '--json'], p.root);
    expect(code(direct), 'control: the real folder').toBe('mandate_revoked');
    const linked = p.agent(['mandate', 'move', p.item, '--top', '--json'], link!);
    expect(linked.code, linked.stdout + linked.stderr).toBe(1);
    expect(code(linked)).toBe('mandate_revoked');
    expect(fs.readFileSync(path.join(p.root, 'openspec/backlog.md')).equals(backlog), 'nothing moved').toBe(true);
  }, 180000);

  it('a person revoking through the link is seen by an agent starting in the real folder', ({ skip }) => {
    const p = project();
    const link = linkTo(p.root);
    if (!link) skip('Filesystem cannot create a directory link; a separate link run is required');
    p.commit('grant');
    const revoked = p.cli(['mandate', 'revoke', p.mandate.id, '--note', 'done', '--json'], link!);
    expect(revoked.code, revoked.stdout + revoked.stderr).toBe(0);
    p.commit('revoke');
    git(p.root, ['revert', '--no-edit', 'HEAD']);
    const moved = p.agent(['mandate', 'move', p.item, '--top', '--json'], p.root);
    expect(moved.code, moved.stdout + moved.stderr).toBe(1);
    expect(code(moved)).toBe('mandate_revoked');
    // Negative: one ledger file, the project's own name, and no second one under a link-keyed name.
    expect(fs.readdirSync(path.join(p.root, '.git', 'sdlc')).filter((name) => name.endsWith('.jsonl')))
      .toEqual(['mandates.jsonl']);
  }, 180000);

  it('core.worktree written into .git/config gives no fresh ledger: the use and a bare revoke are refused', () => {
    const p = project();
    p.commit('grant');
    expect(p.cli(['mandate', 'revoke', p.mandate.id, '--note', 'done', '--json']).code).toBe(0);
    p.commit('revoke');
    git(p.root, ['revert', '--no-edit', 'HEAD']);
    // What an agent can write: git then names another folder as the top of the project's repository.
    git(p.root, ['config', 'core.worktree', tempDir('sdlc-ledger-elsewhere-')]);
    const backlog = fs.readFileSync(path.join(p.root, 'openspec/backlog.md'));
    const moved = p.agent(['mandate', 'move', p.item, '--top', '--json'], p.root);
    expect(moved.code, moved.stdout + moved.stderr).toBe(1);
    expect(code(moved)).toBe('mandates_store_changed');
    expect(fs.readFileSync(path.join(p.root, 'openspec/backlog.md')).equals(backlog), 'nothing moved').toBe(true);
    const bare = p.cli(['mandate', 'revoke', p.mandate.id, '--json']);
    expect(code(bare), 'a person reads what changed first').toBe('mandates_store_changed');
    expect(bare.stdout + bare.stderr).toMatch(new RegExp(`not granted here: ${p.mandate.id}`));
    expect(bare.stdout + bare.stderr, 'the refusal names the likely cause').toMatch(/core\.worktree/);
    // Review F2: accepting starts a new ledger, and the warning must not claim the other ledger's revocations hold.
    const accepted = p.cli(['mandate', 'revoke', p.mandate.id, '--accept-store', '--json']);
    expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
    expect(accepted.stderr).toMatch(/do not hold here/);
    expect(accepted.stderr).not.toMatch(/still hold/);
  }, 180000);

  it('negative: two projects in one repository each use their own mandates', () => {
    const top = tempDir('sdlc-ledger-two-');
    initGitRepo(top);
    git(top, ['config', 'user.email', 'maria@nw.example']);
    git(top, ['config', 'user.name', 'Maria Ruiz']);
    git(top, ['commit', '-q', '--allow-empty', '-m', 'init']);
    const person = humanEnv(tempDir('sdlc-home-'));
    for (const name of ['one', 'two']) {
      const root = path.join(top, name);
      fs.mkdirSync(root);
      const cli = (args: string[]) => runCli(args, root, person);
      expect(cli(['init', '--tools', 'none', '--json']).code).toBe(0);
      const epic = cli(['backlog', 'epic', 'add', 'Checkout', '--json']).json().epic.id as string;
      const item = cli(['backlog', 'add', 'Gift cards', '--epic', epic, '--json']).json().item.id as string;
      cli(['backlog', 'add', 'Refunds', '--epic', epic, '--json']);
      const granted = cli(['mandate', 'grant', '--agent', COORDINATOR, '--decision', 'move', '--epic', epic,
        '--count', '2', '--expires', '7d', '--json']);
      expect(granted.code, `${name}: ${granted.stdout}${granted.stderr}`).toBe(0);
      const env = { ...person, SDLC_AGENT: COORDINATOR, SDLC_MANDATE_TOKEN: granted.json().token as string };
      const moved = runCli(['mandate', 'move', item, '--top', '--json'], root, env);
      expect(moved.code, `${name}: ${moved.stdout}${moved.stderr}`).toBe(0);
    }
  }, 240000);
});
