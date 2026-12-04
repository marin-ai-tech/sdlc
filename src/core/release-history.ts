import { statePath } from './change-state.js';
import { listArchivedChanges } from './changes.js';
import { git, isGitRepo } from './git.js';
import type { ProjectPaths } from './project.js';
import { readYamlObject } from './yaml-io.js';

export interface ReleaseEvent {
  name: string;
  at: string;
}

/**
 * Tags matching the pattern, plus archived changes whose release gate has an approval.
 * Ordered by time, oldest first. A git failure or no repository yields the gate releases only.
 */
export function readReleases(root: string, paths: ProjectPaths, tagPattern: string): ReleaseEvent[] {
  const releases = [...gitTagReleases(root, tagPattern), ...gateReleases(paths)];
  return releases.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function gitTagReleases(root: string, tagPattern: string): ReleaseEvent[] {
  if (!isGitRepo(root)) return [];
  const format = '%(refname:short)%09%(creatordate:iso-strict)';
  const result = git(root, ['for-each-ref', `--format=${format}`, `refs/tags/${tagPattern}`]);
  if (!result.ok) return [];
  const releases: ReleaseEvent[] = [];
  for (const line of result.stdout.split('\n')) {
    const parsed = parseTagLine(line);
    if (parsed) releases.push(parsed);
  }
  return releases;
}

function parseTagLine(line: string): ReleaseEvent | undefined {
  const tab = line.indexOf('\t');
  if (tab <= 0) return undefined;
  const name = line.slice(0, tab);
  const date = new Date(line.slice(tab + 1));
  if (Number.isNaN(date.getTime())) return undefined;
  return { name, at: date.toISOString() };
}

function gateReleases(paths: ProjectPaths): ReleaseEvent[] {
  const releases: ReleaseEvent[] = [];
  for (const change of listArchivedChanges(paths)) {
    const at = latestReleaseApproval(change.dir);
    if (at) releases.push({ name: change.id, at });
  }
  return releases;
}

/**
 * Hand-written archive records may omit fields a live approval carries (for example digest).
 * Release history keys off `approvals[].at`, so this reads the record file rather than the
 * parsed state, which drops an approval that is missing those fields.
 */
function latestReleaseApproval(changeDir: string): string | undefined {
  try {
    const raw = readYamlObject(statePath(changeDir)) as Record<string, unknown> | undefined;
    const times = releaseApprovalTimes(raw?.gates);
    if (times.length === 0) return undefined;
    const latest = times.reduce((best, at) => Date.parse(at) > Date.parse(best) ? at : best);
    return new Date(latest).toISOString();
  } catch {
    return undefined;
  }
}

function releaseApprovalTimes(gates: unknown): string[] {
  if (!gates || typeof gates !== 'object' || Array.isArray(gates)) return [];
  const release = (gates as Record<string, unknown>).release;
  if (!release || typeof release !== 'object' || Array.isArray(release)) return [];
  const approvals = (release as Record<string, unknown>).approvals;
  if (!Array.isArray(approvals)) return [];
  const times: string[] = [];
  for (const entry of approvals) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const at = (entry as Record<string, unknown>).at;
    if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) times.push(at);
  }
  return times;
}
