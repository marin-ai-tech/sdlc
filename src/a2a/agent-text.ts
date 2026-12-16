/**
 * 0.39.1: text written by an A2A agent, its card or the team registry is shown to people only as one plain, bounded
 * line, so it cannot hide or forge what a person reads before answering, accepting or approving.
 */

// Every control (Cc) and format (Cf) character, every default-ignorable code point and every unassigned (Cn) code
// point, plus the line and paragraph separators, the combining grapheme joiner, the Hangul fillers, the variation
// selectors and the blank braille pattern, which are invisible but in other categories.
const CONTROL_OR_FORMAT = /\p{Cc}|\p{Cf}|\p{Default_Ignorable_Code_Point}|\p{Cn}/u;
const UNSAFE_RANGES: Array<[number, number]> = [
  [0x2028, 0x2029], [0x034f, 0x034f], [0x115f, 0x1160], [0x3164, 0x3164], [0xffa0, 0xffa0],
  [0xfe00, 0xfe0f], [0xe0100, 0xe01ef], [0x2800, 0x2800],
];

function unsafe(char: string): boolean {
  if (CONTROL_OR_FORMAT.test(char)) return true;
  const code = char.codePointAt(0) ?? 0;
  return UNSAFE_RANGES.some(([from, to]) => code >= from && code <= to);
}

/** Whether the text holds a character that `agentLine` replaces, so identity text can be refused instead. */
export function hasUnsafeText(value: string): boolean {
  return [...value].some((char) => unsafe(char));
}

function spaced(value: string): string {
  return [...value].map((char) => unsafe(char) ? ' ' : char).join('');
}

/** The longest prefix of `value` within `maxBytes` UTF-8 bytes that ends on a whole character. */
function cutBytes(value: string, maxBytes: number): string {
  let out = '';
  let used = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char, 'utf8');
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return out;
}

/** One plain line of agent text: unsafe characters become spaces, whitespace collapses, cut to `maxBytes` bytes. */
export function agentLine(value: string, maxBytes: number): string {
  const flat = spaced(value).replace(/\s+/g, ' ').trim();
  return cutBytes(flat, Math.max(0, maxBytes));
}
