import { agentLine } from './agent-text.js';
import { SdlcError } from '../core/errors.js';

/**
 * E2E run 2 (B362): a JSON-RPC error from an A2A agent is shown to the person with its code and wording, so a
 * refused request can be diagnosed. The wording is agent text, so it is data: the token is cut out (the agent holds
 * it and could echo it), control characters and line breaks become spaces, and at most MESSAGE_LIMIT characters are
 * kept. Callers record only the error code in the log, never this text.
 */

export const MESSAGE_LIMIT = 300;

function redact(text: string, token: string): string {
  return token.length > 0 ? text.split(token).join('[token]') : text;
}

/**
 * One plain line of at most MESSAGE_LIMIT whole characters, with an ellipsis when it was cut. The token is redacted
 * in the raw text and again after cleaning. A message that still holds the token once whitespace is removed (the
 * agent split it with characters cleaning turns into spaces) is not shown at all.
 */
function clean(text: string, token: string): string {
  const shown = redact(agentLine(redact(text, token), Number.MAX_SAFE_INTEGER), token);
  if (token.length > 0 && shown.replace(/\s+/g, '').includes(token)) {
    return '[message hidden: it held the token]';
  }
  const chars = [...shown];
  return chars.length > MESSAGE_LIMIT ? `${chars.slice(0, MESSAGE_LIMIT).join('')}…` : chars.join('');
}

/** The refusal for a JSON-RPC `error` member; a malformed one stays the plain invalid-answer refusal. */
export function agentRefusal(error: unknown, token: string): SdlcError {
  const record = error && typeof error === 'object' && !Array.isArray(error) ? error as Record<string, unknown> : {};
  const { code, message } = record;
  if (!Number.isInteger(code) || typeof message !== 'string') {
    return new SdlcError('a2a_rpc_error', { key: 'error.a2a_rpc_error' });
  }
  return new SdlcError('a2a_agent_refused',
    { key: 'error.a2a_agent_refused', params: { code: String(code), message: clean(message, token) } });
}
