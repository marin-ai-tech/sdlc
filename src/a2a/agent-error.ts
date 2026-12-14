import { SdlcError } from '../core/errors.js';

/**
 * E2E run 2 (B362): a JSON-RPC error from an A2A agent is shown to the person with its code and wording, so a
 * refused request can be diagnosed. The wording is agent text, so it is data: the token is cut out (the agent holds
 * it and could echo it), control characters and line breaks become spaces, and at most MESSAGE_LIMIT characters are
 * kept. Callers record only the error code in the log, never this text.
 */

export const MESSAGE_LIMIT = 300;
// C0 and C1 controls and the two Unicode line separators (built from code points, not source text).
const CONTROL = new RegExp(`[\\x00-\\x1f\\x7f-\\x9f${String.fromCharCode(0x2028, 0x2029)}]+`, 'g');

function clean(text: string, token: string): string {
  const redacted = token.length > 0 ? text.split(token).join('[token]') : text;
  const flat = redacted.replace(CONTROL, ' ').replace(/ {2,}/g, ' ').trim();
  return flat.length > MESSAGE_LIMIT ? `${flat.slice(0, MESSAGE_LIMIT)}…` : flat;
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
