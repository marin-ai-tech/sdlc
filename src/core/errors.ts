/**
 * A failure the CLI reports as a diagnostic instead of a stack trace.
 *
 * `code` is a stable snake_case identifier agents can branch on, `fix` is one
 * actionable sentence or command. The shape mirrors OpenSpec's diagnostic
 * envelope (severity/code/message/fix) so agents that already parse OpenSpec
 * JSON can read ours the same way.
 * Backlog additions use `duplicate_item` when an active item has the same source, and `duplicate_epic` when an
 * open epic has the same source.
 *
 * Message and fix may be plain strings or { key, params } locale refs. English
 * (via t(..., 'en')) is always stored on message/fix for JSON and
 * toDiagnostic; text output uses localizedMessage()/localizedFix().
 */
import { t, type MessageParams } from './i18n.js';

export type LocParams = MessageParams;
export type LocText = string | { key: string; params?: LocParams };

function englishText(text: LocText): string {
  if (typeof text === 'string') return text;
  return t(text.key, text.params, 'en');
}

function localizedText(text: LocText | undefined): string | undefined {
  if (text === undefined) return undefined;
  if (typeof text === 'string') return text;
  return t(text.key, text.params);
}

export class SdlcError extends Error {
  readonly code: string;
  readonly fix?: string;
  private readonly messageLoc: LocText;
  private readonly fixLoc?: LocText;

  constructor(code: string, message: LocText, fix?: LocText) {
    super(englishText(message));
    this.name = 'SdlcError';
    this.code = code;
    this.messageLoc = message;
    if (fix !== undefined) {
      this.fixLoc = fix;
      this.fix = englishText(fix);
    }
  }

  localizedMessage(): string {
    return localizedText(this.messageLoc) ?? this.message;
  }

  localizedFix(): string | undefined {
    return localizedText(this.fixLoc) ?? this.fix;
  }
}

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  fix?: string;
}

export function toDiagnostic(error: unknown): Diagnostic {
  if (error instanceof SdlcError) {
    return {
      severity: 'error',
      code: error.code,
      message: error.message,
      ...(error.fix ? { fix: error.fix } : {}),
    };
  }
  return {
    severity: 'error',
    code: 'unexpected_error',
    message: error instanceof Error ? error.message : String(error),
  };
}
