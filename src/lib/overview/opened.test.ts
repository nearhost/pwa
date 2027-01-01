import { describe, expect, it } from 'vitest';
import { state } from '#lib/api/testing.js';
import type { Tree } from '#lib/documents/model.js';
import { filesList, type Collection } from '#lib/files/model.js';
import type { State } from '#lib/api/types.js';
import { openedEntries } from './opened.js';

type Pass = NonNullable<State['passthroughs']>[number];
function pass(id: string, opened: string, over: Partial<Pass> = {}): Pass {
  return {
    ID: id,
    Server: 'build-box',
    Requester: 'claude-code',
    Session: '',
    Label: 'Storybook',
    Remote: 6006,
    Local: 40001,
    Opened: opened,
    NetworkURL: `https://${id}.leto.example`,
    ...over,
  };
}

function tree(
  id: string,
  server: string,
  docs: [string, string][],
  requester = 'claude-code',
): Tree {
  return {
    ID: id,
    Server: server,
    Root: `/src/${id}`,
    Requester: requester,
    RootHandle: '',
    Docs: docs.map(([Path, Opened]) => ({ Path, Opened })),
    Opened: docs.at(-1)?.[1] ?? '',
    Hidden: false,
  };
}

const none = () => undefined;

describe('openedEntries', () => {
  it('is empty without a state or documents', () => {
    expect(openedEntries(undefined, 'leto', none)).toEqual([]);
    expect(openedEntries(state(1), 'leto', none)).toEqual([]);
  });

  it('gives one entry per tree, its newest document, newest first', () => {
    const s = state(1, {
      documents: [
        tree('A', 'local', [
          ['docs/new.md', '2026-11-27T10:00:00Z'],
          ['docs/old.md', '2026-11-26T10:00:00Z'],
        ]),
        tree('B', 'local', [['b.md', '2026-11-27T12:00:00Z']], 'codex'),
      ],
    });
    const entries = openedEntries(s, 'leto', none);
    expect(entries.map((e) => e.key)).toEqual(['B', 'A']);
    expect(entries[1]).toEqual({
      key: 'A',
      kind: 'document',
      href: '/files/d/A/docs/new.md',
      path: 'docs/new.md',
      title: 'new.md',
      inSentence: 'new.md',
      where: 'leto',
      requester: 'Claude Code',
      opened: '2026-11-27T10:00:00Z',
    });
    expect(entries[0]!.requester).toBe('Codex');
  });

  it('reads where as the server for a tree on a server', () => {
    const s = state(1, { documents: [tree('A', 'build-box', [['a.md', '2026-11-27T10:00:00Z']])] });
    expect(openedEntries(s, 'leto', none)[0]!.where).toBe('build-box');
  });

  it('compares times, not strings, so fractional seconds do not reorder', () => {
    const s = state(1, {
      documents: [
        tree('A', 'local', [['a.md', '2026-11-27T10:00:00.5Z']]),
        tree('B', 'local', [['b.md', '2026-11-27T10:00:00.25Z']]),
      ],
    });
    expect(openedEntries(s, 'leto', none).map((e) => e.key)).toEqual(['A', 'B']);
    // "…00Z" sorts after "…00.5Z" as a string, but is earlier as a time.
    expect(
      openedEntries(s, 'leto', (id) => (id === 'A' ? '2026-11-27T10:00:00.5Z' : undefined)).map(
        (e) => e.key,
      ),
    ).toEqual(['B']);
    expect(
      openedEntries(s, 'leto', (id) => (id === 'A' ? '2026-11-27T10:00:00.40Z' : undefined)).map(
        (e) => e.key,
      ),
    ).toEqual(['A', 'B']);
  });

  it('leaves out a dismissed tree until a newer document opens in it', () => {
    const s = state(1, { documents: [tree('A', 'local', [['a.md', '2026-11-27T10:00:00Z']])] });
    expect(openedEntries(s, 'leto', () => '2026-11-27T10:00:00Z')).toEqual([]);
    expect(openedEntries(s, 'leto', () => '2026-11-27T11:00:00Z')).toEqual([]);
    expect(openedEntries(s, 'leto', () => '2026-11-27T09:00:00Z')).toHaveLength(1);
  });

  it('skips trees with no documents', () => {
    expect(openedEntries(state(1, { documents: [tree('A', 'local', [])] }), 'leto', none)).toEqual(
      [],
    );
  });

  it('gives a document entry its kind and reader href', () => {
    const s = state(1, {
      documents: [tree('A', 'local', [['docs/a.md', '2026-11-27T10:00:00Z']])],
    });
    const e = openedEntries(s, 'leto', none)[0]!;
    expect(e.kind).toBe('document');
    expect(e.href).toBe('/files/d/A/docs/a.md');
  });
});

describe('openedEntries with passthroughs', () => {
  it('lists a passthrough with a network URL, merged newest first', () => {
    const s = state(1, {
      documents: [tree('A', 'local', [['a.md', '2026-11-27T10:00:00Z']])],
      passthroughs: [pass('P1', '2026-11-27T11:00:00Z')],
    });
    const entries = openedEntries(s, 'leto', none);
    expect(entries.map((e) => e.key)).toEqual(['P1', 'A']);
    expect(entries[0]).toEqual({
      key: 'P1',
      kind: 'passthrough',
      href: 'https://P1.leto.example',
      path: '',
      title: 'Storybook',
      inSentence: 'Storybook',
      where: 'build-box',
      requester: 'Claude Code',
      opened: '2026-11-27T11:00:00Z',
    });
  });

  it('titles an unlabelled passthrough by its port, and names the core machine', () => {
    const s = state(1, {
      passthroughs: [pass('P1', '2026-11-27T11:00:00Z', { Label: '', Server: 'local' })],
    });
    const e = openedEntries(s, 'leto', none)[0]!;
    expect(e.title).toBe('Port 6006');
    expect(e.inSentence).toBe('port 6006');
    expect(e.where).toBe('leto');
  });

  it('leaves out a passthrough with no network URL', () => {
    const s = state(1, { passthroughs: [pass('P1', '2026-11-27T11:00:00Z', { NetworkURL: '' })] });
    expect(openedEntries(s, 'leto', none)).toEqual([]);
  });

  it('leaves out a dismissed passthrough', () => {
    const s = state(1, { passthroughs: [pass('P1', '2026-11-27T11:00:00Z')] });
    expect(openedEntries(s, 'leto', () => '2026-11-27T11:00:00Z')).toEqual([]);
    expect(openedEntries(s, 'leto', () => '2026-11-27T10:00:00Z')).toHaveLength(1);
  });
});

describe('openedEntries with collections', () => {
  const collection = (names: string[], over: Partial<Collection> = {}): Collection => ({
    ID: 'C1',
    Server: 'local',
    Requester: 'claude-code',
    Title: 'Homepage hero options',
    Files: names.map((Name) => ({ Name, Caption: '', Kind: 'image', Path: `/a/${Name}` })),
    Opened: '2026-11-27T14:20:00Z',
    ...over,
  });
  const six = ['hero-linen.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg'];
  const entries = (media: Collection[], dismissed: (key: string) => string | undefined = none) =>
    openedEntries(state(1, { media }), 'leto', dismissed);

  it('lists one by its title, with the number of its files in a sentence', () => {
    expect(entries([collection(six)])).toEqual([
      {
        key: 'C1',
        kind: 'collection',
        href: '/files/m/C1',
        path: '',
        title: 'Homepage hero options',
        inSentence: 'Homepage hero options, 6 files',
        count: '6 files',
        where: 'leto',
        requester: 'Claude Code',
        opened: '2026-11-27T14:20:00Z',
      },
    ]);
    expect(entries([collection(['a.jpg'])])[0]!.inSentence).toBe('Homepage hero options, 1 file');
  });

  it('calls an untitled one by its first file, with no count after it', () => {
    const [many] = entries([collection(six, { Title: '' })]);
    expect(many!.title).toBe('hero-linen.jpg and 5 more');
    expect(many!.inSentence).toBe('hero-linen.jpg and 5 more');
    expect(many!.count).toBeUndefined();
    const [one] = entries([collection(['hero-linen.jpg'], { Title: '' })]);
    expect(one!.inSentence).toBe('hero-linen.jpg');
    expect(one!.count).toBeUndefined();
  });

  it('shows what is hidden in a name', () => {
    const [e] = entries([collection(['a\u202egnp.exe.jpg'], { Title: '' })]);
    expect(e!.title).toBe('a<U+202E>gnp.exe.jpg');
  });

  it('merges them with the documents and passthroughs, newest first', () => {
    const s = state(1, {
      media: [collection(six)],
      documents: [tree('A', 'local', [['a.md', '2026-11-27T15:00:00Z']])],
      passthroughs: [pass('P1', '2026-11-27T11:00:00Z')],
    });
    expect(openedEntries(s, 'leto', none).map((e) => e.key)).toEqual(['A', 'C1', 'P1']);
  });

  it('come before a document opened at the same time, as in the Files list', () => {
    const at = '2026-11-27T14:20:00Z';
    const s = state(1, {
      media: [collection(six)],
      documents: [tree('A', 'local', [['a.md', at]])],
    });
    expect(openedEntries(s, 'leto', none).map((e) => e.key)).toEqual(['C1', 'A']);
    expect(filesList(s, 'leto').map((e) => e.kind)).toEqual(['collection', 'tree']);
  });

  it('leaves out a dismissed one until it is shown again', () => {
    const mark = () => '2026-11-27T14:20:00Z';
    expect(entries([collection(six)], mark)).toEqual([]);
    expect(entries([collection(six, { Opened: '2026-11-27T14:20:01Z' })], mark)).toHaveLength(1);
  });

  it('has none from a core that has no media', () => {
    const s = state(1, { documents: [tree('A', 'local', [['a.md', '2026-11-27T15:00:00Z']])] });
    delete (s as Partial<State>).media;
    expect(openedEntries(s, 'leto', none).map((e) => e.key)).toEqual(['A']);
  });
});

describe('openedEntries with an agent’s words', () => {
  it('shows what a document’s name hides, and leaves its path, key and address as they are', () => {
    const path = 'docs/a\u202eb.md';
    const s = state(1, { documents: [tree('A', 'local', [[path, '2026-11-27T10:00:00Z']])] });
    expect(openedEntries(s, 'leto', none)[0]).toMatchObject({
      key: 'A',
      title: 'a<U+202E>b.md',
      inSentence: 'a<U+202E>b.md',
      path,
      href: '/files/d/A/docs/a%E2%80%AEb.md',
    });
  });

  it('shows what a passthrough’s label hides, and names one with only spaces by its port', () => {
    const passes = [
      pass('P1', '2026-11-27T11:00:00Z', { Label: 'Story\u200bbook', Requester: 'x\u202ey' }),
      pass('P2', '2026-11-27T10:00:00Z', { Label: '  ' }),
    ];
    const [one, two] = openedEntries(state(1, { passthroughs: passes }), 'leto', none);
    expect(one).toMatchObject({
      title: 'Story<U+200B>book',
      inSentence: 'Story<U+200B>book',
      requester: 'x<U+202E>y',
      href: 'https://P1.leto.example',
    });
    expect(two).toMatchObject({ title: 'Port 6006', inSentence: 'port 6006' });
  });
});
