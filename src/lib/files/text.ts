// An agent's words made safe to show. The rules are the Herdr panel's (mods/nearhost/text.js
// there), with its cases in the tests of both: change them together.

// Letters, marks, numbers, punctuation, symbols and spaces. The rest doesn't show: controls, format
// characters such as a right-to-left override, line separators, private and unassigned characters.
const graphic = /^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]$/u;
// These do count as letters, marks or symbols, and draw as blank or not at all. The
// core's safetext and the Herdr panel have the same list.
const blank =
  /^(?:\u034f|[\u17b4\u17b5]|[\u115f\u1160\u2800\u3164\uffa0]|[\u180b-\u180d\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]|[\u{13440}-\u{13442}\u{1d159}]|\u{16fe4})$/u;

// Each of these takes the character at a place, which there may be none of.
type Char = string | undefined;
const shows = (c: Char) => c !== undefined && graphic.test(c) && !blank.test(c);
// Not a code point that is only set aside for one: nobody can say what that draws as.
const isPictograph = (c: Char) => shows(c) && /^\p{Extended_Pictographic}$/u.test(c!);
const isMark = (c: Char) => shows(c) && /^\p{M}$/u.test(c!);
const isSkinTone = (c: Char) => c !== undefined && /^[\u{1f3fb}-\u{1f3ff}]$/u.test(c);

/** Whether the emoji selector at i makes an emoji: of the pictograph before it, or of a keycap. */
function makesEmoji(chars: string[], i: number): boolean {
  if (chars[i] !== '\ufe0f') return false;
  const before: Char = chars[i - 1];
  return isPictograph(before) || (/^[0-9#*]$/.test(before ?? '') && chars[i + 1] === '\u20e3');
}

// England, Scotland and Wales: a black flag, the region in tag characters, and an end.
const flags = ['gbeng', 'gbsct', 'gbwls'].map((region) => [
  '\u{1f3f4}',
  ...[...region].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))),
  '\u{e007f}',
]);

/** Whether the tag character at i is part of one of those flags, whole. */
function inFlag(chars: string[], i: number): boolean {
  if (!/^[\u{e0020}-\u{e007f}]$/u.test(chars[i])) return false;
  return flags.some((flag) =>
    flag.some((_, at) => at > 0 && flag.every((c, n) => chars[i - at + n] === c)),
  );
}

// The letters of each script that U+200C and U+200D join or keep apart.
const joined = [
  'Arabic',
  'Syriac',
  'Mandaic',
  'Nko',
  'Mongolian',
  'Phags_Pa',
  'Adlam',
  'Hanifi_Rohingya',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Khmer',
  'Myanmar',
  'Balinese',
  'Javanese',
].map((script) => new RegExp(`^(?=\\p{L})\\p{Script=${script}}$`, 'u'));

/**
 * Whether the joiner at i, U+200C or U+200D, does what it is for: it is between two pictographs
 * (the first with its skin tone or selector), or between two letters of one script that uses
 * joiners (with their marks). Anywhere else nothing shows that it is there.
 */
function joins(chars: string[], i: number): boolean {
  let [before, after] = [i - 1, i + 1];
  if (isPictograph(chars[after])) {
    if (isSkinTone(chars[before]) || makesEmoji(chars, before)) before--;
    return isPictograph(chars[before]);
  }
  while (isMark(chars[before])) before--;
  while (isMark(chars[after])) after++;
  return joined.some(
    (letter) => letter.test(chars[before] ?? '') && letter.test(chars[after] ?? ''),
  );
}

/**
 * An agent's text made safe to read on one line, as the core's safetext.Visible makes it: each
 * character that doesn't show, such as a zero-width space, a line break or a right-to-left
 * override, is its code point, <U+200B>, and a run of spaces is one. So is one that draws as blank
 * though it counts as a letter, a mark or a symbol. The selectors, joiners and tags that make an
 * emoji or join letters stay. Show it inside <bdi>.
 */
export function agentText(s: string): string {
  const chars = [...s];
  const kept = (c: string, i: number) =>
    c === '\u200c' || c === '\u200d'
      ? joins(chars, i)
      : shows(c) || makesEmoji(chars, i) || inFlag(chars, i);
  return chars
    .map((c, i) =>
      kept(c, i) ? c : `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`,
    )
    .join('')
    .replace(/\p{Zs}+/gu, ' ')
    .trim();
}
