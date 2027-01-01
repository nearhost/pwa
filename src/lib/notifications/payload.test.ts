import { describe, expect, it } from 'vitest';
import { parsePush, shown, sourceLabel, type PushPayload } from './payload.js';

const full: PushPayload = {
  v: 1,
  id: 'n1',
  title: 'Backup failed',
  body: 'backup exited 1',
  cut: true,
  link: 'https://example.com/run/1',
  priority: 'high',
  app: 'disk-check',
  key: 'backup',
  source: { kind: 'machine', name: 'mini' },
  core: 'core-1',
  approval: 'a1',
  created: '2026-12-31T09:14:00.123456789+03:00',
};

const push = (fields: object) => parsePush(JSON.stringify({ ...full, ...fields }));

describe('parsePush', () => {
  it('keeps everything the core sends', () => {
    expect(parsePush(JSON.stringify(full))).toEqual(full);
  });

  it('gives a title and a random ID for a push it can’t read', () => {
    const ids = new Set<string>();
    for (const text of [undefined, '', '{', 'null', '7', '"text"', '[]', '{"v":1}']) {
      const n = parsePush(text);
      expect(n.title, String(text)).toBe('Nearhost has a notification');
      expect(n.link).toBeUndefined();
      expect(n.priority).toBe('normal');
      expect(n.source).toEqual({ kind: 'machine', name: '' });
      expect(shown(n).options.body).toBe('Unknown sender');
      expect(Date.parse(n.created)).not.toBeNaN();
      expect(n.id).toMatch(/^[0-9a-f-]{36}$/);
      ids.add(n.id);
    }
    expect(ids.size).toBe(8);
  });

  it('shows the title of a newer version’s payload', () => {
    expect(parsePush('{"v":9,"title":"Backup failed","new":1}')).toMatchObject({
      v: 9,
      title: 'Backup failed',
    });
    expect(push({ new: 1 })).not.toHaveProperty('new');
  });

  it('drops the fields of the wrong type', () => {
    const before = Date.now();
    const n = push({
      v: '1',
      id: 5,
      title: ['x'],
      body: {},
      cut: 'yes',
      link: 9,
      priority: 'urgent',
      app: 1,
      key: null,
      source: 'mini',
      core: false,
      approval: 3,
      created: 'yesterday',
    });
    expect(n).toEqual({
      v: 1,
      id: expect.any(String),
      title: 'Nearhost has a notification',
      priority: 'normal',
      source: { kind: 'machine', name: '' },
      core: '',
      created: expect.any(String),
    });
    // A time it can't read is the time it arrived.
    expect(Date.parse(n.created)).toBeGreaterThanOrEqual(before);
  });

  it('takes the default title for an empty or blank one', () => {
    expect(push({ title: '' }).title).toBe('Nearhost has a notification');
    expect(push({ title: '  ' }).title).toBe('Nearhost has a notification');
  });

  it('calls a sender of Nearhost’s own kind Nearhost, with or without a name', () => {
    expect(sourceLabel(push({ source: { kind: 'nearhost', name: '' } }))).toBe('Nearhost');
    expect(sourceLabel(push({ source: { kind: 'nearhost' } }))).toBe('Nearhost');
    expect(sourceLabel(push({ source: { kind: 'nearhost', name: 'leto' } }))).toBe(
      'Nearhost on leto',
    );
  });

  it.each([
    ['a nameless token', { kind: 'token', name: '' }],
    ['a nameless machine', { kind: 'machine' }],
    ['a kind it doesn’t know', { kind: 'core', name: 'Nearhost' }],
    ['no kind', { name: 'mini' }],
    ['no source', undefined],
    ['a source that is no object', 'nearhost'],
  ])('never takes %s for Nearhost', (_, source) => {
    const n = push({ source, app: undefined });
    expect(n.source).toEqual({ kind: 'machine', name: '' });
    expect(sourceLabel(n)).toBe('Unknown sender');
  });

  it('names no sender for a title with no source', () => {
    const n = parsePush('{"title":"Sign in again"}');
    expect(shown(n)).toMatchObject({
      title: 'Sign in again',
      options: { body: 'Unknown sender' },
    });
  });

  it('keeps http, https and app-path links', () => {
    for (const link of ['http://example.com', 'HTTPS://example.com/a?b=1', '/approve/a1', '/']) {
      expect(push({ link }).link, link).toBe(link);
    }
  });

  it('drops every other link', () => {
    for (const link of [
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///etc/passwd',
      'x-safari-https://example.com',
      '//evil.dev',
      '/\\evil.dev',
      '/\t/evil.dev',
      'https:evil.dev',
      'https://',
      'https://user@example.com',
      'https://example.com\\@evil.dev',
      ' https://example.com',
      'approve/a1',
      '',
    ]) {
      expect(push({ link }).link, JSON.stringify(link)).toBeUndefined();
    }
  });

  it('keeps cut when the link was left out', () => {
    expect(push({ link: undefined, cut: true }).cut).toBe(true);
  });
});

describe('sourceLabel', () => {
  it.each([
    ['disk-check on studio', 'machine', 'studio', 'disk-check'],
    ['studio', 'machine', 'studio', undefined],
    ['builder via uptime-bot', 'token', 'uptime-bot', 'builder'],
    ['uptime-bot', 'token', 'uptime-bot', undefined],
    ['Nearhost on leto', 'nearhost', 'leto', undefined],
    ['Nearhost', 'nearhost', '', undefined],
    ['Unknown sender', 'machine', '', undefined],
    ['backup from an unknown sender', 'machine', '', 'backup'],
    // Not Nearhost itself, whatever the user called it.
    ['nearhost (a token)', 'token', 'nearhost', undefined],
    ['NearHost (a machine)', 'machine', 'NearHost', undefined],
    ['backup via Nearhost (a token)', 'token', 'Nearhost', 'backup'],
    ['backup on nearhost (a machine)', 'machine', 'nearhost', 'backup'],
    ['nearhost-box', 'machine', 'nearhost-box', undefined],
  ] as const)('says %s', (label, kind, name, app) => {
    expect(sourceLabel({ app, source: { kind, name } })).toBe(label);
  });
});

describe('shown', () => {
  it('puts the source on its own line after the body, with an external link’s host', () => {
    const { title, options } = shown({
      ...full,
      link: 'https://device.sso.eu-west-2.amazonaws.com/?user_code=ABCD',
    });
    expect(title).toBe('Backup failed');
    expect(options.body).toBe(
      'backup exited 1\ndisk-check on mini · device.sso.eu-west-2.amazonaws.com',
    );
  });

  it('names no host for an app path, no link or a link it won’t open', () => {
    for (const link of ['/approve/a1', undefined, 'javascript://evil.dev']) {
      expect(shown({ ...full, link }).options.body).toBe('backup exited 1\ndisk-check on mini');
    }
  });

  it('is the label alone without a body', () => {
    expect(shown({ ...full, body: undefined, link: undefined }).options.body).toBe(
      'disk-check on mini',
    );
  });

  it('tags by source, app and key, so a newer one replaces it', () => {
    expect(shown(full).options.tag).toBe('["machine","mini","disk-check","backup"]');
    expect(shown({ ...full, app: undefined }).options.tag).toBe('["machine","mini","","backup"]');
  });

  it('gives those of one key one tag, whichever of two linked cores sent them', () => {
    expect(shown({ ...full, core: 'core-2' }).options.tag).toBe(shown(full).options.tag);
  });

  it('gives no two senders one tag, whatever their parts hold', () => {
    expect(shown({ ...full, app: 'a:b', key: 'c' }).options.tag).not.toBe(
      shown({ ...full, app: 'a', key: 'b:c' }).options.tag,
    );
  });

  it('tags by sender and ID without a key, so one sent to two linked cores shows once', () => {
    const plain = { ...full, key: undefined };
    const { tag } = shown(plain).options;
    expect(tag).toBe('["machine","mini","disk-check","","n1"]');
    expect(shown({ ...plain, core: 'core-2' }).options.tag).toBe(tag);
  });

  it('shows two with one ID apart when their senders differ, or one has it as its key', () => {
    const plain = { ...full, key: undefined, core: 'core-2' };
    const tags = [
      { ...full, key: undefined },
      { ...plain, app: 'backup' },
      { ...plain, source: { kind: 'token', name: 'mini' } as const },
      { ...plain, source: { kind: 'machine', name: 'apollo' } as const },
      { ...plain, key: 'n1' },
    ].map((n) => shown(n).options.tag);
    expect(new Set(tags).size).toBe(5);
  });

  it('sounds again for a replacement, and only where there is a key', () => {
    expect(shown(full).options.renotify).toBe(true);
    expect(shown({ ...full, key: undefined }).options).not.toHaveProperty('renotify');
  });

  it('carries what a tap needs', () => {
    expect(shown(full).options.data).toEqual({
      id: 'n1',
      core: 'core-1',
      source: { kind: 'machine', name: 'mini' },
      link: full.link,
      approval: 'a1',
      cut: true,
    });
  });
});
