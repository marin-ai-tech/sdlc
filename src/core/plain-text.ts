import { SdlcError } from './errors.js';

/**
 * Plain text for values a person or an agent types into a record (D173, B387): no C0 or C1 control character
 * (tab excepted), no line or paragraph separator, no bidi control and no invisible format character, so files and
 * messages show what was typed.
 * Letters of any script and inner spaces are kept.
 */
const NOT_PLAIN_RANGES = [
  '\\u0000-\\u0008', // C0 controls before tab
  '\\u000a-\\u001f', // C0 controls after tab, line feed and carriage return among them
  '\\u007f-\\u009f', // delete and the C1 controls, next line among them
  '\\u2028\\u2029', // line and paragraph separators
  '\\u061c\\u200e\\u200f', // bidi marks
  '\\u202a-\\u202e', // bidi embeddings and overrides
  '\\u2066-\\u2069', // bidi isolates
  // Invisible format characters (B387, review F3); the joiners U+200C and U+200D that scripts need are kept.
  '\\u00ad\\u180e\\u200b\\ufeff', // soft hyphen, Mongolian vowel separator, zero-width space, byte order mark
  '\\u2060-\\u2064', // word joiner and invisible operators
  '\\u206a-\\u206f', // deprecated format controls (B387 review F7)
  '\\ufff9-\\ufffb', // interlinear annotation controls
  '\\u{e0000}-\\u{e007f}', // tag characters
];
// Letters that look blank (the Hangul fillers U+3164 and U+FFA0) stay: they are letters, not format characters.
const NOT_PLAIN = new RegExp(`[${NOT_PLAIN_RANGES.join('')}]`, 'u');
const NOT_PLAIN_RUNS = new RegExp(`[${NOT_PLAIN_RANGES.join('')}]+`, 'gu');

export function isPlainText(value: string): boolean {
  return !NOT_PLAIN.test(value);
}

/**
 * Text from outside (an issue title, an alert) made plain: every run of characters that are not plain text becomes
 * one space, whitespace runs collapse and the ends are trimmed (B387 review F1, F8). A crafted title then imports
 * as readable text instead of refusing the whole import.
 */
export function plainText(value: string): string {
  return value.replace(NOT_PLAIN_RUNS, ' ').replace(/\s+/g, ' ').trim();
}

/** Refuses `value` with `invalid_option` naming `name` when it is not plain text. */
export function assertPlainText(name: string, value: string): void {
  if (isPlainText(value)) return;
  throw new SdlcError('invalid_option', { key: 'error.x_must_be_plain_text', params: { name } });
}
