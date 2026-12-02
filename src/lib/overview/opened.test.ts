import { describe, expect, it } from 'vitest';
import { state } from '#lib/api/testing.js';
import type { Tree } from '#lib/documents/model.js';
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
      href: '/documents/A/docs/new.md',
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
    expect(e.href).toBe('/documents/A/docs/a.md');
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
