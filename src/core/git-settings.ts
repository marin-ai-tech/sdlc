import { SdlcError } from './errors.js';

/**
 * Git settings that make git run a command, as an agent could set them (B395, D174). An agent can write the
 * repository's own config (`.git/config`, the worktree config) and `.git/info/attributes`; the hook does not guard
 * them. Every git process sdlc starts, the person's decisions included, therefore runs with:
 *
 * - no file monitor (`core.fsmonitor=false`) and no signature check in `git log` (`log.showSignature=false`);
 * - no hooks (`core.hooksPath` points at the null device), except for commands that only read settings;
 * - no external diff and no textconv driver in diff, log and show (`--no-ext-diff --no-textconv`), blame included;
 * - no filter driver defined in the repository's config: its clean, smudge and process commands are emptied and it
 *   is not required. A driver of the person's global or system config (git-lfs installed with `git lfs install`)
 *   is kept: it is outside the project, and dropping it would write large files whole into gate checkpoints;
 * - a signature program set in the repository's config is replaced by the person's global or system one, or git's
 *   default.
 *
 * Commands that only read settings (`config`, `rev-parse`, `var`, `version`) run no command and get the settings as
 * they are, so sdlc still sees where hooks live.
 */

export interface ScopedEntry {
  scope: string;
  key: string;
  value: string;
}

/** The listing `git config -z --show-scope --get-regexp` reads: filter drivers, signature programs, git-lfs. */
export const GUARDED_KEYS = '^(filter|gpg|lfs)\\.';

/**
 * The hook events of githooks(5). A hook can also be defined in config (`hook.<name>.command` with
 * `hook.<name>.event`), which `core.hooksPath` does not reach; `hook.<event>.enabled=false` switches off every hook
 * of the event (B395 review F1). Older git ignores these keys.
 */
const HOOK_EVENTS = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update',
  'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc',
  'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist',
  'p4-post-changelist', 'p4-pre-submit', 'post-index-change',
];

const SETTINGS_COMMANDS = new Set(['config', 'rev-parse', 'var', 'version']);
const REPOSITORY_SCOPES = new Set(['local', 'worktree']);
const DIFF_FLAGS: Record<string, string[]> = {
  diff: ['--no-ext-diff', '--no-textconv'],
  log: ['--no-ext-diff', '--no-textconv'],
  show: ['--no-ext-diff', '--no-textconv'],
  whatchanged: ['--no-ext-diff', '--no-textconv'],
  blame: ['--no-textconv'],
};
const SIGNATURE_DEFAULTS: Record<string, string> = {
  'gpg.program': 'gpg',
  'gpg.openpgp.program': 'gpg',
  'gpg.ssh.program': 'ssh-keygen',
  'gpg.x509.program': 'gpgsm',
};
/** Options of git itself that take the next argument as their value. */
const VALUE_OPTIONS = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

/** Pinned for a settings read: it may read the index, which runs the file monitor (review F6). */
export const SETTINGS_PINNED = ['-c', 'core.fsmonitor=false'];

/**
 * The null device, as os.devNull names it. Spelled out because this module loads with every git call, and a test
 * that mocks node:os without devNull would otherwise fail on import.
 */
const NULL_DEVICE = process.platform === 'win32' ? '\\\\.\\nul' : '/dev/null';

/** Pinned for every command that is not a settings read. */
export const PINNED = [...SETTINGS_PINNED, '-c', `core.hooksPath=${NULL_DEVICE}`, '-c', 'log.showSignature=false',
  ...HOOK_EVENTS.flatMap((event) => ['-c', `hook.${event}.enabled=false`])];

/** The index of the git subcommand in `args`, or -1. */
function subcommandAt(args: string[]): number {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (VALUE_OPTIONS.has(arg)) index += 1;
    else if (!arg.startsWith('-')) return index;
  }
  return -1;
}

/** Whether the command only reads settings, so it gets them unguarded. */
export function readsSettingsOnly(args: string[]): boolean {
  const at = subcommandAt(args);
  return at >= 0 && SETTINGS_COMMANDS.has(args[at]);
}

/**
 * `guard` placed right before the subcommand, after the caller's own `-c` settings: with `-c` the last value wins,
 * so a caller cannot point hooks back at a folder an agent can write (review F3).
 */
export function placeGuard(args: string[], guard: string[]): string[] {
  const at = subcommandAt(args);
  return at < 0 ? [...args, ...guard] : [...args.slice(0, at), ...guard, ...args.slice(at)];
}

/** `args` with the diff flags after a diff, log, show or blame subcommand. */
export function withDiffFlags(args: string[]): string[] {
  const at = subcommandAt(args);
  const flags = at >= 0 ? DIFF_FLAGS[args[at]] : undefined;
  return flags ? [...args.slice(0, at + 1), ...flags, ...args.slice(at + 1)] : args;
}

/** One `key LF value` record of `git config -z`, under `scope`. */
function entryOf(scope: string, record: string): ScopedEntry {
  const cut = record.indexOf('\n');
  return { scope, key: cut < 0 ? record : record.slice(0, cut), value: cut < 0 ? '' : record.slice(cut + 1) };
}

/** Entries of `git config -z --show-scope --get-regexp`: `scope NUL key LF value NUL`, repeated. */
export function parseScoped(output: string): ScopedEntry[] {
  const fields = output.split('\0');
  const entries: ScopedEntry[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) entries.push(entryOf(fields[index], fields[index + 1]));
  return entries;
}

/** Entries of `git config -z --get-regexp` from a git before 2.26 (no scopes): all counted as the repository's. */
export function parseUnscoped(output: string): ScopedEntry[] {
  return output.split('\0').filter(Boolean).map((record) => entryOf('local', record));
}

function unsafe(detail: string): never {
  throw new SdlcError('unsafe_git_settings', { key: 'error.unsafe_git_settings', params: { detail } });
}

/** The filter driver of a `filter.<driver>.<name>` key. */
function driverOf(key: string): string | undefined {
  if (!key.toLowerCase().startsWith('filter.')) return undefined;
  const last = key.lastIndexOf('.');
  return last > 'filter.'.length ? key.slice('filter.'.length, last) : undefined;
}

/**
 * git-lfs runs `lfs.extension.<name>.clean` and `smudge` from the repository's config inside its own filter. When
 * the repository's config defines one, every filter driver is emptied, the global git-lfs one included (review F5):
 * files are then hashed as they are on disk.
 */
function hasLfsExtension(entries: ScopedEntry[]): boolean {
  return entries.some((entry) => REPOSITORY_SCOPES.has(entry.scope)
    && entry.key.toLowerCase().startsWith('lfs.extension.'));
}

function filterOverrides(entries: ScopedEntry[]): string[] {
  const every = hasLfsExtension(entries);
  const drivers = new Set(entries
    .filter((entry) => every || REPOSITORY_SCOPES.has(entry.scope))
    .map((entry) => driverOf(entry.key))
    .filter((driver): driver is string => driver !== undefined));
  return [...drivers].sort().flatMap((driver) => {
    // `-c` splits at the first `=`: a driver name holding one could not be emptied, so the run is refused.
    if (driver.includes('=')) unsafe(`the filter driver name ${JSON.stringify(driver)} holds "="`);
    return ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((item) => ['-c', `filter.${driver}.${item}`]);
  });
}

/** git reads `gpg.program` and `gpg.openpgp.program` as one setting (review F7). */
const SAME_PROGRAM: Record<string, string[]> = {
  'gpg.program': ['gpg.program', 'gpg.openpgp.program'],
  'gpg.openpgp.program': ['gpg.openpgp.program', 'gpg.program'],
};

function signatureOverrides(entries: ScopedEntry[]): string[] {
  return Object.entries(SIGNATURE_DEFAULTS).flatMap(([key, fallback]) => {
    const keys = SAME_PROGRAM[key] ?? [key];
    if (!entries.some((entry) => entry.key.toLowerCase() === key && REPOSITORY_SCOPES.has(entry.scope))) return [];
    const outside = (name: string) => entries
      .filter((entry) => entry.key.toLowerCase() === name && !REPOSITORY_SCOPES.has(entry.scope)).at(-1);
    const found = keys.map(outside).find((entry) => entry !== undefined);
    return ['-c', `${key}=${found?.value ?? fallback}`];
  });
}

/** The `-c` settings that empty the repository's filter drivers and signature programs. */
export function repositoryGuard(entries: ScopedEntry[]): string[] {
  return [...filterOverrides(entries), ...signatureOverrides(entries)];
}
