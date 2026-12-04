import type { DoctorCheck } from './doctor.js';
import { loopChecks } from './doctor-loops.js';
import { t } from './i18n.js';
import { readPace } from './pace.js';

export function paceChecks(root: string): DoctorCheck[] {
  return readPace(root).invalid.map((key) => ({
    check: `pace ${key}`,
    status: 'error',
    message: t('doctor.paceInvalid', { key }),
    fix: t('doctor.fix.paceInvalid', { key }),
  }));
}

/** The soft-parsed budget blocks of sdlc.yaml (`loops:` and `pace:`): one error per bad key, never a failed load. */
export function budgetSettingChecks(root: string): DoctorCheck[] {
  return [...loopChecks(root), ...paceChecks(root)];
}
