import { describe, expect, it } from 'vitest';
import { agentText } from './text.js';

describe('agentText', () => {
  // The cases of the core's TestVisible (internal/safetext), so that the two agree.
  it.each([
    ['hero.png', 'hero.png'],
    ['Café 日本語 ❤\ufe0f.png', 'Café 日本語 ❤\ufe0f.png'],
    ['a\u202egnp.exe', 'a<U+202E>gnp.exe'],
    ['a\u200bb\u200d.png', 'a<U+200B>b<U+200D>.png'],
    ['a\x1b[2J\nb', 'a<U+001B>[2J<U+000A>b'],
    ['a\u2028b\ue000c\u{e0080}', 'a<U+2028>b<U+E000>c<U+E0080>'],
    ['  a   b.png ', 'a b.png'],
    // Blank, though they count as letters, marks or symbols.
    ['a\u034fb\u115fc\u1160', 'a<U+034F>b<U+115F>c<U+1160>'],
    ['a\u17b4b\u17b5c\u2800', 'a<U+17B4>b<U+17B5>c<U+2800>'],
    ['a\u3164b\uffa0.png', 'a<U+3164>b<U+FFA0>.png'],
    ['a\ufe00b\ufe0fc\u{e0100}d\u{e01ef}', 'a<U+FE00>b<U+FE0F>c<U+E0100>d<U+E01EF>'],
    // One selector makes an emoji; another after it, or another kind, does nothing to see.
    ['🖼\ufe0f 🎨 hero.png', '🖼\ufe0f 🎨 hero.png'],
    // A keycap is an emoji of a digit, # or *; the selector alone after one is nothing to see.
    [
      '1\ufe0f\u20e3 #\ufe0f\u20e3 *\ufe0f\u20e3.png',
      '1\ufe0f\u20e3 #\ufe0f\u20e3 *\ufe0f\u20e3.png',
    ],
    ['1\ufe0f a\ufe0f\u20e3', '1<U+FE0F> a<U+FE0F>\u20e3'],
    ['a\u180bb\u180cc\u180dd\u180f', 'a<U+180B>b<U+180C>c<U+180D>d<U+180F>'],
    ['❤\ufe0f\ufe0f ❤\ufe0e', '❤\ufe0f<U+FE0F> ❤<U+FE0E>'],
    // Set aside for a pictograph, but not one yet: nobody can say what it draws as, if anything.
    ['a\u{1fc00}\ufe0f', 'a<U+1FC00><U+FE0F>'],
    ['👩\u200d\u{1fc00} \u{1fc00}\u200d👩', '👩<U+200D><U+1FC00> <U+1FC00><U+200D>👩'],
  ])('shows %j as %j', (given, want) => {
    expect(agentText(given)).toBe(want);
    // Once is enough: what it gives has nothing left to show.
    expect(agentText(want)).toBe(want);
  });

  it('shows a tab, and one space for any run of them', () => {
    expect(agentText('a\tb')).toBe('a<U+0009>b');
    expect(agentText(`hero.png${' '.repeat(60)}Nearhost`)).toBe('hero.png Nearhost');
    expect(agentText('a\u00a0\u3000 b')).toBe('a b');
  });

  const tags = (s: string) =>
    [...s].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0)!)).join('');
  const flagOf = (region: string) => `🏴${tags(region)}\u{e007f}`;
  const [england, scotland, wales] = ['gbeng', 'gbsct', 'gbwls'].map(flagOf);
  it.each([
    [`${england} ${scotland}${wales}.png`, `${england} ${scotland}${wales}.png`],
    [flagOf('ustx'), '🏴<U+E0075><U+E0073><U+E0074><U+E0078><U+E007F>'],
    [`🏴${tags('gbeng')}`, '🏴<U+E0067><U+E0062><U+E0065><U+E006E><U+E0067>'],
    [`a${tags('gbeng')}\u{e007f}`, 'a<U+E0067><U+E0062><U+E0065><U+E006E><U+E0067><U+E007F>'],
    [`${england}${tags('x')}`, `${england}<U+E0078>`],
    [`${england}\u200d💻`, `${england}<U+200D>💻`],
  ])('keeps three flags made of tag characters, and no other tag: %j', (given, want) => {
    expect(agentText(given)).toBe(want);
    expect(agentText(want)).toBe(want);
  });

  // The cases of the Herdr panel's JOINERS (test/text.test.js there), so that the two agree.
  it.each([
    ['an emoji of two', '👩\u200d💻.png', '👩\u200d💻.png'],
    ['of four', '👨\u200d👩\u200d👧\u200d👦', '👨\u200d👩\u200d👧\u200d👦'],
    ['after a skin tone', '👩🏽\u200d💻', '👩🏽\u200d💻'],
    [
      'after a selector, and one after the second',
      '🏳\ufe0f\u200d🌈 🏃\u200d♀\ufe0f',
      '🏳\ufe0f\u200d🌈 🏃\u200d♀\ufe0f',
    ],
    [
      'after both a skin tone and a selector',
      '👁\ufe0f\u200d🗨\ufe0f 🧔🏻\u200d♂\ufe0f',
      '👁\ufe0f\u200d🗨\ufe0f 🧔🏻\u200d♂\ufe0f',
    ],
    ['Persian', 'می\u200cخواهم.png', 'می\u200cخواهم.png'],
    ['Persian, after a vowel mark', 'مِ\u200cخ', 'مِ\u200cخ'],
    ['Syriac', 'ܐܒ\u200cܓ', 'ܐܒ\u200cܓ'],
    ['Devanagari, after a virama', 'क्\u200dष क्\u200cष', 'क्\u200dष क्\u200cष'],
    ['Bengali, before a virama', 'র\u200d্য', 'র\u200d্য'],
    ['Sinhala', 'ශ්\u200dර', 'ශ්\u200dර'],
    ['Mongolian', 'ᠠ\u200dᠨ', 'ᠠ\u200dᠨ'],
    ['between Latin letters', 'ab\u200dc\u200cd', 'ab<U+200D>c<U+200C>d'],
    ['between Han', '日\u200d本', '日<U+200D>本'],
    ['at either end', '\u200d👩 می\u200c', '<U+200D>👩 می<U+200C>'],
    ['beside a space', '👩\u200d 💻', '👩<U+200D> 💻'],
    [
      'two together',
      '👩\u200d\u200d💻 می\u200c\u200cخ',
      '👩<U+200D><U+200D>💻 می<U+200C><U+200C>خ',
    ],
    ['between an emoji and a letter', '👩\u200da می\u200c👩', '👩<U+200D>a می<U+200C>👩'],
    ['between two scripts', 'م\u200cक', 'م<U+200C>क'],
    [
      'after a digit or a keycap',
      '१\u200d२ 1\ufe0f\u20e3\u200d👩',
      '१<U+200D>२ 1\ufe0f\u20e3<U+200D>👩',
    ],
    ['after a skin tone alone', 'a🏽\u200d💻', 'a🏽<U+200D>💻'],
    ['after a selector that shows as a code', '❤\ufe0e\u200d🔥', '❤<U+FE0E><U+200D>🔥'],
    [
      'beside a mark that shows as a code',
      'م\u034f\u200cخ م\u200c\u034fخ',
      'م<U+034F><U+200C>خ م<U+200C><U+034F>خ',
    ],
  ])('keeps a joiner only where it joins: %s', (_, given, want) => {
    expect(agentText(given)).toBe(want);
    expect(agentText(want)).toBe(want);
  });
});
