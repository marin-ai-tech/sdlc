import { SdlcError } from './errors.js';
import { assertPlainText } from './plain-text.js';

/**
 * How an epic is going (B383, spec backlog-epic-status): a person's or a mandated agent's assessment, kept as
 * `Status:` lines under the epic heading in `openspec/backlog.md`, oldest first; the last line is the one shown.
 * Each line names the state, the time, the author, the mandate it was made under (an agent's only), the item
 * counts at that moment and an optional note. Author and note are JSON strings, so any text stays on one line.
 * A line that does not parse is not an assessment and is kept as the person wrote it.
 */
export const EPIC_STATES = ['on-track', 'at-risk', 'blocked'] as const;
export type EpicState = (typeof EPIC_STATES)[number];

export interface EpicCounts {
  open: number;
  inProgress: number;
  done: number;
  dropped: number;
}

export interface EpicStatus {
  state: EpicState;
  at: string;
  by: string;
  mandate?: string;
  counts: EpicCounts;
  note?: string;
}

const QUOTED = '("(?:[^"\\\\]|\\\\.)*")';
const STATUS_LINE = new RegExp([
  '^Status: (on-track|at-risk|blocked)',
  ' at (\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d+)?Z)',
  ` by ${QUOTED}`,
  '(?: mandate (M[1-9]\\d*))?',
  ' counts open (\\d+), in-progress (\\d+), done (\\d+), dropped (\\d+)',
  `(?: note ${QUOTED})?$`,
].join(''));

function quoted(value: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The assessment a `Status:` line holds, or undefined when the line is not one. */
export function parseEpicStatusLine(line: string): EpicStatus | undefined {
  const match = STATUS_LINE.exec(line);
  if (!match) return undefined;
  const by = quoted(match[3]);
  const note = match[9] === undefined ? undefined : quoted(match[9]);
  if (by === undefined || (match[9] !== undefined && note === undefined)) return undefined;
  const counts = { open: Number(match[5]), inProgress: Number(match[6]), done: Number(match[7]),
    dropped: Number(match[8]) };
  const status: EpicStatus = {
    state: match[1] as EpicState,
    at: match[2],
    by,
    ...(match[4] !== undefined ? { mandate: match[4] } : {}),
    counts,
    ...(note !== undefined ? { note } : {}),
  };
  // Only the form sdlc writes is an assessment, so a save never rewrites a line a person wrote another way.
  return renderEpicStatusLine(status) === line ? status : undefined;
}

export function renderEpicStatusLine(status: EpicStatus): string {
  const { open, inProgress, done, dropped } = status.counts;
  return [
    `Status: ${status.state} at ${status.at} by ${JSON.stringify(status.by)}`,
    status.mandate !== undefined ? ` mandate ${status.mandate}` : '',
    ` counts open ${open}, in-progress ${inProgress}, done ${done}, dropped ${dropped}`,
    status.note !== undefined ? ` note ${JSON.stringify(status.note)}` : '',
  ].join('');
}

/** The state from `--state`: one of on-track, at-risk, blocked. */
export function parseEpicState(value: string | undefined): EpicState {
  if (value !== undefined && (EPIC_STATES as readonly string[]).includes(value)) return value as EpicState;
  throw new SdlcError('invalid_option', {
    key: 'error.epic_state_x', params: { state: value ?? '', states: EPIC_STATES.join(', ') },
  });
}

/** The note from `--note`: trimmed, empty is no note, and what is left must be plain text. */
export function parseEpicStatusNote(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const note = value.trim();
  if (note === '') return undefined;
  assertPlainText('--note', note);
  return note;
}
