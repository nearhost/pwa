import { describe, expect, it } from 'vitest';
import type { NotificationSource, PushSettings } from '#lib/api/types.js';
import {
  leftOut,
  muteChoices,
  muted,
  muteLabel,
  muteParts,
  rowLabel,
  senderKind,
  unmuted,
  withRow,
} from './mutes.js';
import { textOf } from './payload.js';

const mini: NotificationSource = { kind: 'machine', name: 'mini' };
const token: NotificationSource = { kind: 'token', name: 'mini' };
const settings = (muted: PushSettings['muted'] = []): PushSettings => ({ off: [], muted });
const said = (s: PushSettings, n: Parameters<typeof muteChoices>[1]) =>
  muteChoices(s, n).map((c) => textOf(c.parts));

describe('the rows', () => {
  it('have the words for each, and an unknown one its own name', () => {
    expect(
      ['requests', 'opened', 'projects', 'problems', 'devices', 'tides'].map(rowLabel),
    ).toEqual([
      'Requests waiting for you',
      'Documents, media and ports opened without asking',
      'New projects',
      'Projects, servers and linked machines with problems',
      'New devices and linked machines',
      'tides',
    ]);
  });

  it('are turned off once, and on again, leaving the rest', () => {
    const odd = { off: ['tides'], muted: [], quiet: 1 } as unknown as PushSettings;
    const off = withRow(withRow(odd, 'devices', false), 'devices', false);
    expect(off).toEqual({ ...odd, off: ['tides', 'devices'] });
    expect(withRow(off, 'devices', true)).toEqual(odd);
  });
});

describe('what a notification’s menu offers', () => {
  it('is its app there, or everything from there', () => {
    expect(said(settings(), { source: mini, app: 'backup' })).toEqual([
      'Mute backup on mini',
      'Mute everything from mini',
    ]);
    expect(said(settings(), { source: token, app: 'backup' })).toEqual([
      'Mute backup via mini',
      'Mute everything from mini',
    ]);
  });

  it('names what comes without an app', () => {
    expect(said(settings(), { source: mini })[0]).toBe('Mute what mini sends without an app');
  });

  it('is to unmute what is muted, by the same sender alone', () => {
    const app = settings([{ source: mini, app: 'backup' }]);
    expect(said(app, { source: mini, app: 'backup' })).toEqual([
      'Unmute backup on mini',
      'Mute everything from mini',
    ]);
    expect(said(app, { source: mini })[0]).toMatch(/^Mute/);
    expect(said(app, { source: token, app: 'backup' })[0]).toBe('Mute backup via mini');
    const all = settings([{ source: mini, all: true }]);
    expect(said(all, { source: mini, app: 'backup' })).toEqual(['Unmute everything from mini']);
    const both = settings([
      { source: mini, app: 'backup' },
      { source: mini, all: true },
    ]);
    expect(said(both, { source: mini, app: 'backup' })).toEqual([
      'Unmute backup on mini',
      'Unmute everything from mini',
    ]);
  });

  it('is nothing for Nearhost’s own or an unknown sender', () => {
    expect(said(settings(), { source: { kind: 'nearhost', name: 'leto' } })).toEqual([]);
    expect(said(settings(), { source: { kind: 'machine', name: '' }, app: 'x' })).toEqual([]);
  });
});

describe('muting', () => {
  it('adds a sender once and takes out only it, others as they came', () => {
    const other = { source: token, app: 'backup', until: 5 } as PushSettings['muted'][number];
    const mute = { source: mini, app: 'backup' };
    const s = muted(muted(settings([other]), mute), mute);
    expect(s.muted).toEqual([other, mute]);
    expect(unmuted(s, mute).muted).toEqual([other]);
    // All of a source isn't one app of it.
    expect(unmuted(s, { source: mini, all: true }).muted).toEqual([other, mute]);
  });

  it('sets each name in it apart', () => {
    const names = (mute: PushSettings['muted'][number]) =>
      muteParts(mute)
        .filter((p) => p.name)
        .map((p) => p.text);
    expect(names({ source: mini, app: 'backup' })).toEqual(['backup', 'mini']);
    expect(names({ source: mini, all: true })).toEqual(['mini']);
    expect(names({ source: mini })).toEqual(['mini']);
  });

  it('tells two of the same name apart by their kind, once', () => {
    expect(senderKind(mini)).toBe('a machine');
    expect(senderKind(token)).toBe('a token');
    expect(senderKind({ kind: 'token', name: 'nearhost' })).toBe('');
    expect(senderKind({ kind: 'nearhost', name: 'leto' })).toBe('');
  });

  it('is shown apart from a row that is off', () => {
    const s: PushSettings = { off: ['devices'], muted: [{ source: mini, all: true }] };
    const own = { kind: 'nearhost', name: 'leto' } as const;
    expect(leftOut(s, { source: own, event: 'devices' })).toBe('Off');
    expect(leftOut(s, { source: mini, app: 'backup' })).toBe('Muted');
    expect(leftOut(s, { source: own, event: 'projects' })).toBe('');
    expect(leftOut(undefined, { source: mini })).toBe('');
  });

  it('is said by who is muted', () => {
    expect(muteLabel({ source: mini, all: true })).toBe('everything from mini');
    expect(muteLabel({ source: { kind: 'token', name: 'nearhost' }, all: true })).toBe(
      'everything from nearhost (a token)',
    );
    expect(muteLabel({ source: mini, app: 'backup' })).toBe('backup on mini');
  });
});
