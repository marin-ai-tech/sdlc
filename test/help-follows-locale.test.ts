import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Command } from 'commander';
import { describe, expect, it } from 'vitest';
import { setLocale } from '../src/core/i18n.js';
import { REPO_ROOT, humanEnv, tempDir } from './helpers.js';

/**
 * B336: since 0.30.0 cmdDesc builds every command description in English, and the reverse lookup that translates
 * help reads only option.* and commander.* keys, so under another locale `sdlc <command> --help` stays English for
 * the command description and for options added since then. `help --json` stays English on purpose (canonical
 * output, test/help-canonical.test.ts); the text help follows the interface language.
 */

const PREFIX = 'ZZ ';

/** A copy of the built package with a second catalog `zz` whose every text starts with "ZZ ". */
function installedZz(): string {
  const root = tempDir('sdlc-help-zz-');
  for (const part of ['dist', 'bin', 'assets', 'schemas']) {
    fs.cpSync(path.join(REPO_ROOT, part), path.join(root, part), { recursive: true });
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(root, 'package.json'));
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const english = JSON.parse(fs.readFileSync(path.join(root, 'assets/locales/en.json'), 'utf8')) as
    Record<string, string>;
  const zz = Object.fromEntries(Object.entries(english).map(([key, value]) => [key, `${PREFIX}${value}`]));
  fs.writeFileSync(path.join(root, 'assets/locales/zz.json'), JSON.stringify(zz));
  return root;
}

function help(root: string, args: string[]): string {
  const r = spawnSync(process.execPath, [path.join(root, 'bin/sdlc.js'), ...args],
    { cwd: root, env: humanEnv(tempDir('sdlc-help-zz-home-')), encoding: 'utf8', timeout: 30000 });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
}

/** The description line under "Usage:" and every option line of `--help` text. */
function described(text: string): { command: string; options: string[] } {
  const lines = text.split('\n');
  const command = lines.slice(1).find((line) => line.trim().length > 0) ?? '';
  const start = lines.findIndex((line) => /^\S.*:$/.test(line) && line !== lines[0] && /Options:$/.test(line));
  const options = lines.slice(start + 1).filter((line) => /^\s+-/.test(line));
  return { command: command.trim(), options };
}

function walk(command: Command, visit: (c: Command) => void): void {
  visit(command);
  for (const child of command.commands) walk(child, visit);
}

describe('B336: command and option descriptions follow the interface language', () => {
  const root = installedZz();

  for (const name of ['tests', 'init', 'verify']) {
    it(`B336.1 ${name} --help under zz shows the zz command description and option descriptions`, () => {
      const text = described(help(root, [name, '--help', '--locale', 'zz']));
      expect(text.command, text.command).toMatch(/^ZZ /);
      expect(text.options.length).toBeGreaterThan(0);
      for (const line of text.options) {
        const description = line.trim().split(/\s{2,}/)[1] ?? '';
        expect(description, line).toMatch(/^ZZ /);
      }
    }, 60000);
  }

  it('B336.2 negative: English help is unchanged and help --json stays English under zz', () => {
    const en = help(root, ['tests', '--help', '--locale', 'en']);
    expect(en).toContain('lock | unlock test files for a bug-fix change (unlock is human only)');
    expect(en).toContain('  --change <id>      change id');
    expect(en).not.toContain(PREFIX);
    const json = JSON.parse(help(root, ['help', '--json', '--locale', 'zz'])) as { commands: Array<{ description: string }> };
    for (const command of json.commands) expect(command.description).not.toMatch(/^ZZ /);
  }, 60000);

  it('B336.3 every option description in the program has an option.* or commander.* catalog key', async () => {
    const { buildProgram } = await import('../src/cli/index.js');
    setLocale('en');
    const english = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'assets/locales/en.json'), 'utf8')) as
      Record<string, string>;
    const known = new Set(Object.entries(english).filter(([key]) => /^(option|commander)\./.test(key))
      .map(([, value]) => value));
    const missing: string[] = [];
    walk(buildProgram(), (command) => {
      for (const option of command.options) {
        if (!known.has(option.description)) missing.push(`${command.name()} ${option.flags}: ${option.description}`);
      }
    });
    expect(missing).toEqual([]);
  });
});
