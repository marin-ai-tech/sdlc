import * as path from 'node:path';
import { isFile, readText } from './fs-utils.js';
import { readWorkingChangedPaths } from './changed-paths.js';
import { stripProvenance } from './license.js';
import { filesThatChange, matchesPlanFile } from './plan-files.js';
export function changedFiles(root, base, exclude = ['openspec/']) {
    return readWorkingChangedPaths(root, base).filter((file) => !exclude.some((prefix) => file.startsWith(prefix)));
}
/**
 * @param ignore files that are not part of the change's own work, such as the
 *   agent integration files the harness generated (tracked in its manifest)
 */
export function computePlanDrift(root, changeDir, base, ignore = []) {
    const planFile = path.join(changeDir, 'plan.md');
    const plan = isFile(planFile) ? stripProvenance(readText(planFile) ?? '') : '';
    const planned = filesThatChange(plan, true);
    const ignored = new Set(ignore);
    const changed = changedFiles(root, base).filter((f) => !ignored.has(f));
    const unplanned = planned.length > 0 ? changed.filter((f) => !planned.some((p) => matchesPlanFile(p, f))) : [];
    // Plain paths only (no globs, braces or folders), as before.
    // The change's own openspec/ files are never changed files.
    const untouched = filesThatChange(plan).filter((p) => !p.endsWith('/') && p.includes('/') && !p.startsWith('openspec/') &&
        !changed.some((f) => matchesPlanFile(p, f)));
    return { ...(base ? { base } : {}), changedFiles: changed, plannedPaths: planned, unplanned, untouched };
}
