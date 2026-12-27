import { SdlcError } from './errors.js';
import { epicProgress, readBacklog, save } from './backlog.js';
import type { EpicState, EpicStatus } from './backlog-epic-status.js';
import { withBacklogLock } from './backlog-lock.js';

export interface EpicAssessment {
  state: EpicState;
  note?: string;
  /** A person's identity, or the agent's name for an assessment made under a mandate. */
  by: string;
  mandate?: string;
}

/**
 * Appends an assessment to an epic (B383) with the item counts of that moment and saves the backlog. Items, their
 * order and their epics stay as they are; earlier assessments stay as the history.
 */
export function recordEpicStatus(root: string, id: string, input: EpicAssessment, now = new Date()): EpicStatus {
  return withBacklogLock(root, () => recordLocked(root, id, input, now));
}

function recordLocked(root: string, id: string, input: EpicAssessment, now: Date): EpicStatus {
  const backlog = readBacklog(root);
  const progress = epicProgress(backlog).find((entry) => entry.epic.id === id);
  if (!progress) {
    throw new SdlcError('unknown_epic', { key: 'error.unknown_epic_x', params: { id } });
  }
  const { open, inProgress, done, dropped } = progress;
  const status: EpicStatus = {
    state: input.state,
    at: now.toISOString(),
    by: input.by,
    ...(input.mandate !== undefined ? { mandate: input.mandate } : {}),
    counts: { open, inProgress, done, dropped },
    ...(input.note !== undefined ? { note: input.note } : {}),
  };
  progress.epic.statusHistory = [...(progress.epic.statusHistory ?? []), status];
  save(root, backlog);
  return status;
}
