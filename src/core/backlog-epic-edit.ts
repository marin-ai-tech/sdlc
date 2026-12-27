import { SdlcError } from './errors.js';
import { oneLine, readBacklog, save, type BacklogEpic } from './backlog.js';
import { parseEpicGranularity } from './backlog-granularity.js';
import { withBacklogLock } from './backlog-lock.js';

export interface EpicEditInput {
  title?: string;
  goal?: string;
  clearGoal?: boolean;
  granularity?: string;
}

function validateEpicEdit(input: EpicEditInput): void {
  if (input.title === undefined && input.goal === undefined && !input.clearGoal && input.granularity === undefined) {
    throw new SdlcError('invalid_option', { key: 'error.backlog_edit_requires_field' });
  }
  if (input.goal !== undefined && input.clearGoal) {
    throw new SdlcError('invalid_option', { key: 'error.epic_edit_conflicting_goal' });
  }
  if (input.title !== undefined) {
    oneLine(input.title, 'title');
  }
  if (input.goal !== undefined) {
    oneLine(input.goal, 'goal');
  }
  parseEpicGranularity(input.granularity);
}

/** Changes an epic's title or goal; items, their order and the order of epics stay as they are. */
export function editEpic(root: string, id: string, input: EpicEditInput): BacklogEpic {
  return withBacklogLock(root, () => editEpicLocked(root, id, input));
}

function editEpicLocked(root: string, id: string, input: EpicEditInput): BacklogEpic {
  const backlog = readBacklog(root);
  const epic = backlog.epics.find((entry) => entry.id === id);
  if (!epic) {
    throw new SdlcError('unknown_epic', { key: 'error.unknown_epic_x', params: { id } });
  }
  validateEpicEdit(input);
  if (input.granularity !== undefined) epic.granularity = parseEpicGranularity(input.granularity);
  epic.title = input.title ?? epic.title;
  if (input.clearGoal) {
    delete epic.goal;
  } else {
    epic.goal = input.goal ?? epic.goal;
  }
  save(root, backlog);
  return readBacklog(root).epics.find((entry) => entry.id === id)!;
}
