import { describe, expect, it } from 'vitest';
import { state } from '#lib/api/testing.js';
import type { State } from '#lib/api/types.js';
import type { Tree } from '#lib/documents/model.js';
import {
  agentText,
  collectionHref,
  collectionName,
  collections,
  filesCount,
  filesList,
  findCollection,
  mediaSrc,
  redirectTarget,
  type Collection,
} from './model.js';

const file = (Name: string): Collection['Files'][number] => ({
  Name,
  Caption: '',
  Kind: 'image',
  Path: `/a/${Name}`,
});
const collection = (over: Partial<Collection> = {}): Collection => ({
  ID: 'C1',
  Server: 'local',
  Requester: 'claude-code',
  Title: 'Homepage hero options',
  Files: [file('hero-linen.jpg'), file('hero-stack.jpg')],
  Opened: '2026-11-27T14:20:00Z',
  ...over,
});
const tree = (id: string, opened: string): Tree => ({
  ID: id,
  Server: 'local',
  Root: `/src/${id}`,
  Requester: 'codex',
  RootHandle: '',
  Docs: [{ Path: 'a.md', Opened: opened }],
  Opened: opened,
  Hidden: false,
});

describe('where an old /documents address leads', () => {
  it('is /files for the list itself', () => {
    expect(redirectTarget('', '')).toBe('/files');
    expect(redirectTarget('', '?x=1')).toBe('/files?x=1');
  });

  it('is the reader under /files/d for a document, escaped, with the query', () => {
    expect(redirectTarget('T5/plans/a b.md', '?x=1')).toBe('/files/d/T5/plans/a%20b.md?x=1');
    expect(redirectTarget('T5/plans/a#b?.md', '')).toBe('/files/d/T5/plans/a%23b%3F.md');
  });

  // A decoded %2F makes segments of its own, and the browser would resolve a dot one.
  it('is the list for a path that would step elsewhere', () => {
    expect(redirectTarget('../../machine', '?x=1')).toBe('/files?x=1');
    expect(redirectTarget('T1/../../machine', '')).toBe('/files');
    expect(redirectTarget('T1/./a.md', '')).toBe('/files');
    expect(redirectTarget('..', '')).toBe('/files');
  });

  it('is the list for a path with an empty segment, which the core refuses too', () => {
    expect(redirectTarget('T1/a//b.md', '')).toBe('/files');
  });

  it('keeps names that only start with or hold dots', () => {
    expect(redirectTarget('T1/.../..a.md', '')).toBe('/files/d/T1/.../..a.md');
  });
});

describe('collections', () => {
  it('are the state’s, and none from a core that has no media', () => {
    const old = state(1);
    delete (old as Partial<State>).media;
    expect(collections(undefined)).toEqual([]);
    expect(collections(old)).toEqual([]);
    expect(findCollection(old, 'C1')).toBeUndefined();
    const s = state(1, { media: [collection()] });
    expect(collections(s)).toHaveLength(1);
    expect(findCollection(s, 'C1')?.Title).toBe('Homepage hero options');
    expect(findCollection(s, 'C2')).toBeUndefined();
  });

  // The cases of the core's TestCollectionName.
  it('are named as the core names them', () => {
    const six = ['hero-linen.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg'];
    expect(collectionName('Homepage hero options', six)).toBe('Homepage hero options');
    expect(collectionName('', six.slice(0, 1))).toBe('hero-linen.jpg');
    expect(collectionName('', six.slice(0, 2))).toBe('hero-linen.jpg and 1 more');
    expect(collectionName('', six)).toBe('hero-linen.jpg and 5 more');
    expect(collectionName('', [])).toBe('');
  });

  it('have a page, and one for each file', () => {
    expect(collectionHref('C1')).toBe('/files/m/C1');
    expect(collectionHref('C1', 2)).toBe('/files/m/C1/2');
    expect(collectionHref('a/b')).toBe('/files/m/a%2Fb');
  });

  it('count their files in words', () => {
    expect(filesCount(1)).toBe('1 file');
    expect(filesCount(6)).toBe('6 files');
  });
});

describe('mediaSrc', () => {
  it('is the core’s address for file n, counting from 1, with its name escaped', () => {
    const c = collection({ Files: [file('a.png'), file('my #1 "é" 100%?.png')] });
    const url = new URL(mediaSrc(c, 2), 'https://nearhost.localhost');
    expect(url.pathname).toBe('/d/C1/2/my%20%231%20%22%C3%A9%22%20100%25%3F.png');
    expect(url.hash).toBe('');
    expect([...url.searchParams]).toEqual([['v', '2026-11-27T14:20:00Z']]);
  });

  it('changes when the files are shown again', () => {
    const again = collection({ Opened: '2026-11-27T14:20:01+01:00' });
    expect(mediaSrc(again, 1)).not.toBe(mediaSrc(collection(), 1));
    const { searchParams } = new URL(mediaSrc(again, 1), 'https://nearhost.localhost');
    expect(searchParams.get('v')).toBe('2026-11-27T14:20:01+01:00');
  });
});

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
});

describe('filesList', () => {
  it('is empty without a state', () => {
    expect(filesList(undefined, 'leto')).toEqual([]);
  });

  it('mixes collections and folders, newest first, by time and not by string', () => {
    const s = state(1, {
      // "…00Z" sorts after "…00.5Z" as a string, but is earlier as a time.
      media: [
        collection({ ID: 'C1', Opened: '2026-11-27T10:00:00.5Z' }),
        collection({ ID: 'C2', Opened: '2026-11-27T08:00:00Z' }),
      ],
      documents: [
        tree('T1', '2026-11-27T10:00:00Z'),
        tree('T2', '2026-11-27T10:30:00+01:00'),
        tree('T3', '2026-11-27T07:00:00Z'),
      ],
    });
    const ids = filesList(s, 'leto').map((e) =>
      e.kind === 'collection' ? e.collection.ID : e.tree.id,
    );
    expect(ids).toEqual(['C1', 'T1', 'T2', 'C2', 'T3']);
  });

  it('is the folders alone from a core that has no media', () => {
    const s = state(1, { documents: [tree('T1', '2026-11-27T10:00:00Z')] });
    delete (s as Partial<State>).media;
    const list = filesList(s, 'leto');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: 'tree',
      opened: '2026-11-27T10:00:00Z',
      tree: { id: 'T1', where: 'leto', requester: 'Codex' },
    });
  });
});
