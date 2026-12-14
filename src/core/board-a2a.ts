import { SdlcError } from './errors.js';

/**
 * E30 wave 2: the A2A task a board claim is bound to. `sdlc board send` writes it, `sdlc board sync` keeps it in step
 * with the agent. It is board state (git-ignored), parsed here at the boundary; an older sdlc drops it and sees a
 * plain held claim that expires with its lease.
 */

export const A2A_STATES = [
  'SUBMITTED', 'WORKING', 'INPUT_REQUIRED', 'COMPLETED', 'FAILED', 'REJECTED', 'CANCELED',
] as const;
export type A2aState = (typeof A2A_STATES)[number];
export const TERMINAL_STATES: readonly A2aState[] = ['COMPLETED', 'FAILED', 'REJECTED', 'CANCELED'];

/** An A2A task id is used as a folder name for evidence: a safe file name that never starts with a dot. */
export const A2A_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export interface A2aAttempt {
  task: string;
  state: A2aState;
  reasons: string[];
}

/** An agent's question waiting for a person (B359); `key` is its id, or a hash of its text when it has none. */
export interface A2aQuestion {
  key: string;
  text: string;
  options: string[];
  suggested?: string;
}

export interface A2aBinding {
  task: string;
  context: string;
  skill: string;
  /** The project commit the workspace branch started from; the result commit's parent. */
  base: string;
  /** Absolute, real path of the executor's workspace. */
  workspace: string;
  branch: string;
  /** The last state sync applied; absent until the first sync. */
  state?: A2aState;
  waiting?: boolean;
  /** Set under the board lock by the one sync that saw COMPLETED, so a result lands once. */
  landing?: boolean;
  /** Set when sdlc asked the agent to cancel, so it is asked once. */
  canceled?: boolean;
  attempts: A2aAttempt[];
  /** The question waiting for a person's `sdlc task answer`. */
  question?: A2aQuestion;
  /** Keys of the questions already put to a person, so each reaches the inbox once. */
  asked?: string[];
}

function invalid(detail: string): never {
  throw new SdlcError('board_invalid',
    { key: 'error.the_board_file_x_is_broken_x', params: { file: 'openspec/.sdlc/board.json', detail } });
}

function text(raw: Record<string, unknown>, name: string): string {
  if (typeof raw[name] !== 'string' || raw[name] === '') invalid(`claims[].a2a.${name} must be a nonempty string`);
  return raw[name] as string;
}

function stateOf(value: unknown, where: string): A2aState {
  if (!A2A_STATES.includes(value as A2aState)) invalid(`${where} is not an A2A state`);
  return value as A2aState;
}

function attemptOf(value: unknown): A2aAttempt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('claims[].a2a.attempts[] must be a mapping');
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.reasons) || raw.reasons.some((reason) => typeof reason !== 'string')) {
    invalid('claims[].a2a.attempts[].reasons must be a list of strings');
  }
  return { task: text(raw, 'task'), state: stateOf(raw.state, 'claims[].a2a.attempts[].state'),
    reasons: raw.reasons as string[] };
}

function strings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    invalid(`${where} must be a list of strings`);
  }
  return value as string[];
}

function questionOf(value: unknown): A2aQuestion {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('claims[].a2a.question must be a mapping');
  const raw = value as Record<string, unknown>;
  const question: A2aQuestion = { key: text(raw, 'key'), text: text(raw, 'text'),
    options: strings(raw.options, 'claims[].a2a.question.options') };
  if (raw.suggested !== undefined) question.suggested = text(raw, 'suggested');
  return question;
}

function flag(raw: Record<string, unknown>, name: 'waiting' | 'landing' | 'canceled'): boolean | undefined {
  if (raw[name] === undefined) return undefined;
  if (typeof raw[name] !== 'boolean') invalid(`claims[].a2a.${name} must be a boolean`);
  return raw[name] as boolean;
}

export function parseA2aBinding(value: unknown): A2aBinding | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('claims[].a2a must be a mapping');
  const raw = value as Record<string, unknown>;
  const task = text(raw, 'task');
  if (!A2A_TASK_ID.test(task)) invalid('claims[].a2a.task is not a safe A2A task id');
  if (!Array.isArray(raw.attempts)) invalid('claims[].a2a.attempts must be a list');
  const binding: A2aBinding = {
    task, context: text(raw, 'context'), skill: text(raw, 'skill'), base: text(raw, 'base'),
    workspace: text(raw, 'workspace'), branch: text(raw, 'branch'), attempts: raw.attempts.map(attemptOf),
  };
  if (raw.state !== undefined) binding.state = stateOf(raw.state, 'claims[].a2a.state');
  for (const name of ['waiting', 'landing', 'canceled'] as const) {
    const value = flag(raw, name);
    if (value !== undefined) binding[name] = value;
  }
  if (raw.question !== undefined) binding.question = questionOf(raw.question);
  if (raw.asked !== undefined) binding.asked = strings(raw.asked, 'claims[].a2a.asked');
  return binding;
}

/** A bound claim whose A2A task can still change: held, and not yet in a final state. */
export function inProgress(binding: A2aBinding | undefined): boolean {
  return binding !== undefined && !(binding.state !== undefined && TERMINAL_STATES.includes(binding.state));
}

/** The last finished A2A attempt on a task, shown by `board list` while the task is open again. */
export function lastA2aAttempt(claims: Array<{ item: string; a2a?: A2aBinding }>,
  item: string): A2aAttempt | undefined {
  const bound = claims.filter((claim) => claim.item === item && (claim.a2a?.attempts.length ?? 0) > 0);
  return bound.at(-1)?.a2a?.attempts.at(-1);
}
