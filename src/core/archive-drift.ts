import { changedBases } from './deltas.js';
import { toDiagnostic } from './errors.js';
import { t } from './i18n.js';
import type { ChangeState } from './change-state.js';
import type { ProjectPaths } from './project.js';

export interface ArchiveDrift {
  printed: string[];
  recorded: string[];
}

function baseDriftText(capability: string, locale?: string): string {
  return t('warn.baseDrift', { capability }, locale);
}

function driftCheckFailed(error: unknown, locale?: string): string {
  return t('warn.baseDriftUnchecked', { code: toDiagnostic(error).code }, locale);
}

/** Printed (interface language) and recorded (English) drift warnings; empty when skipped. */
export function computeArchiveDrift(
  paths: ProjectPaths,
  state: ChangeState,
  skipSpecs = false,
): ArchiveDrift {
  if (skipSpecs) return { printed: [], recorded: [] };
  try {
    const base = state.gates.spec?.approvals?.at(-1)?.base;
    const names = changedBases(paths, base);
    return {
      printed: names.map((capability) => baseDriftText(capability)),
      recorded: names.map((capability) => baseDriftText(capability, 'en')),
    };
  } catch (error) {
    return { printed: [driftCheckFailed(error)], recorded: [driftCheckFailed(error, 'en')] };
  }
}

/** Appends archive drift texts to the history detail; undefined when both are empty. */
export function archiveHistoryDetail(
  detail: string | undefined,
  warnings: string[],
): string | undefined {
  if (warnings.length === 0) return detail;
  const drift = warnings.join(' ');
  if (!detail) return drift;
  return `${detail}; ${drift}`;
}

/** Adds drift warnings to the OpenSpec archive result without inventing an empty list. */
export function withArchiveDrift<T extends { warnings?: string[] }>(
  archive: T,
  driftWarnings: string[],
): T {
  if (driftWarnings.length === 0) return archive;
  const warnings = [...driftWarnings, ...(archive.warnings ?? [])];
  return { ...archive, warnings };
}
