import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import picomatch from 'picomatch';
import { SdlcError } from '../core/errors.js';
import { assertBaseWithoutSubmodules, workspaceGit } from './workspace-git.js';
import { shownPath, SnapshotRefused, workspaceSnapshot } from './snapshot.js';
/** A result refused at landing; `paths` names what broke the rule, cleaned of unsafe characters. */
export class ResultRefused extends SdlcError {
    reason;
    paths;
    constructor(reason, paths) {
        super('a2a_result_refused', {
            key: 'error.a2a_result_refused', params: { reason, paths: paths.map(shownPath).join(', ') },
        });
        this.reason = reason;
        this.paths = paths.map(shownPath);
    }
}
function run(workspace, args, env, input) {
    const result = workspaceGit(workspace, args, env, input);
    if (!result.ok)
        throw new ResultRefused(`git ${args[0]} failed`, []);
    return result.stdout;
}
/** `git diff --cached --raw -z`: `:<old> <new> <sha> <sha> <status>\0<path>\0` per entry. */
function stagedEntries(raw) {
    const parts = raw.split('\0');
    const out = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
        const meta = parts[i].replace(/^\s*:/, '').split(' ');
        // An entry that cannot be read is kept whole, so it still counts as a change (fail closed).
        if (meta.length < 5)
            out.push({ path: `${parts[i]} ${parts[i + 1]}`, mode: '' });
        else
            out.push({ path: parts[i + 1], mode: meta[1] });
    }
    return out;
}
function refusals(input, staged) {
    const isForbidden = picomatch(input.forbidden, { dot: true, nocase: true });
    const outside = staged.filter((entry) => !entry.path.startsWith(input.prefix)).map((entry) => entry.path);
    if (outside.length > 0)
        return new ResultRefused('outside the project', outside);
    const relative = (entry) => entry.path.slice(input.prefix.length);
    const gitPaths = staged.filter((entry) => entry.path.split('/').some((part) => part.toLowerCase() === '.git'));
    if (gitPaths.length > 0)
        return new ResultRefused('a path under .git', gitPaths.map((entry) => entry.path));
    const links = staged.filter((entry) => entry.mode === '120000' || entry.mode === '160000');
    if (links.length > 0)
        return new ResultRefused('a symbolic link or submodule', links.map((entry) => entry.path));
    const forbidden = staged.filter((entry) => isForbidden(relative(entry)));
    if (forbidden.length > 0)
        return new ResultRefused('a forbidden path', forbidden.map((entry) => entry.path));
    if (staged.length === 0)
        return new ResultRefused('nothing changed', []);
    return undefined;
}
function message(input) {
    const trailers = Object.entries(input.trailers).map(([name, value]) => `${name}: ${value}`).join('\n');
    return ['-m', input.subject.replace(/\s+/g, ' ').slice(0, 200), '-m', trailers];
}
/** The modes of the files in the base tree, by path: `<mode> <type> <oid>\t<path>` per `ls-tree -r -z` entry. */
function baseModes(workspace, base) {
    const modes = new Map();
    for (const entry of run(workspace, ['ls-tree', '-r', '-z', base]).split('\0')) {
        const tab = entry.indexOf('\t');
        if (tab < 0)
            continue; // a tree entry always has a tab; nothing to take a mode from
        modes.set(entry.slice(tab + 1), entry.slice(0, entry.indexOf(' ')));
    }
    return modes;
}
function sameFile(a, b) {
    return a.dev === b.dev && a.ino === b.ino;
}
/** The bytes of a changed regular file, read through a descriptor that is still the file `lstat` saw. */
function readChecked(file, rel) {
    const before = fs.lstatSync(file, { throwIfNoEntry: false });
    if (before === undefined || !before.isFile())
        throw new ResultRefused('the file changed while reading', [rel]);
    const noFollow = fs.constants.O_NOFOLLOW ?? 0;
    let fd;
    try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
    }
    catch {
        throw new ResultRefused('the file changed while reading', [rel]);
    }
    try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || !sameFile(opened, before)) {
            throw new ResultRefused('the file changed while reading', [rel]);
        }
        return { bytes: fs.readFileSync(fd), stat: opened };
    }
    finally {
        fs.closeSync(fd);
    }
}
function fileMode(stat, baseMode) {
    if (process.platform !== 'win32' && (stat.mode & 0o111) !== 0)
        return '100755';
    if (baseMode === '100644' || baseMode === '100755')
        return baseMode;
    return '100644';
}
/** The `update-index --index-info` line of one snapshot entry; a deleted path has mode 0 and the zero id. */
function indexLine(input, entry, modes, zero) {
    if (entry.kind === 'deleted')
        return `0 ${zero}\t${entry.path}`;
    const { bytes, stat } = readChecked(path.join(input.workspace.dir, entry.path), entry.path);
    const oid = run(input.workspace, ['hash-object', '-w', '--stdin', `--path=${entry.path}`], undefined, bytes);
    return `${fileMode(stat, modes.get(entry.path))} ${oid}\t${entry.path}`;
}
/** Put the snapshot's changes into the temporary index that `read-tree <base>` filled. */
function stageSnapshot(input, env) {
    let entries;
    try {
        entries = workspaceSnapshot(input.workspace);
    }
    catch (error) {
        if (error instanceof SnapshotRefused)
            throw new ResultRefused(error.reason, error.paths);
        throw error;
    }
    if (entries.length === 0)
        return;
    const modes = baseModes(input.workspace, input.base);
    const zero = '0'.repeat(input.base.length);
    const lines = entries.map((entry) => indexLine(input, entry, modes, zero));
    run(input.workspace, ['update-index', '-z', '--index-info'], env, Buffer.from(`${lines.join('\0')}\0`, 'utf8'));
}
/** Build the result commit on `branch` with a compare-and-swap from `base`; the workspace index follows it. */
export function commitResult(input) {
    const workspace = input.workspace;
    const index = path.join(os.tmpdir(), `sdlc-a2a-${crypto.randomBytes(8).toString('hex')}.index`);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    try {
        assertBaseWithoutSubmodules(workspace, input.base);
        run(workspace, ['read-tree', input.base], env);
        stageSnapshot(input, env);
        const staged = stagedEntries(run(workspace, ['diff', '--cached', '--raw', '-z', '--no-renames', input.base], env));
        const refused = refusals(input, staged);
        if (refused)
            throw refused;
        const tree = run(workspace, ['write-tree'], env);
        const sha = run(workspace, ['commit-tree', tree, '-p', input.base, ...message(input)], {
            ...env, GIT_AUTHOR_NAME: input.author.name, GIT_AUTHOR_EMAIL: input.author.email,
        });
        const moved = !workspaceGit(workspace, ['update-ref', `refs/heads/${input.branch}`, sha, input.base]).ok;
        if (moved)
            throw new ResultRefused('the task branch moved', [input.branch]);
        if (workspaceGit(workspace, ['symbolic-ref', '--quiet', 'HEAD']).stdout === `refs/heads/${input.branch}`) {
            run(workspace, ['read-tree', 'HEAD']);
        }
        return { sha, files: staged.map((entry) => entry.path) };
    }
    finally {
        fs.rmSync(index, { force: true });
        fs.rmSync(`${index}.lock`, { force: true });
    }
}
