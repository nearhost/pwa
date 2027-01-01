import { describe, expect, it } from 'vitest';
import { failedCount, failureOf, failureText, loadsAgain } from './problems.js';

describe('failureOf', () => {
  it.each([
    [404, true, 'gone'],
    [404, false, 'gone'],
    [200, true, 'unshown'],
    [206, true, 'unshown'],
    [503, false, 'disconnected'],
    // Also a file that is still being written.
    [503, true, 'unreadable'],
    [500, true, 'unreadable'],
    [502, true, 'unreadable'],
    [undefined, true, 'unreadable'],
    [undefined, false, 'unreadable'],
  ] as const)('%s, connected: %s, is %s', (status, connected, failure) => {
    expect(failureOf(status, connected, undefined)).toBe(failure);
  });

  it.each([
    [200, true, 'unreadable'],
    [206, false, 'unreadable'],
    [404, true, 'gone'],
    [503, false, 'disconnected'],
  ] as const)('%s, connected: %s, of one whose transfer broke, is %s', (status, connected, is) => {
    expect(failureOf(status, connected, 'broke')).toBe(is);
  });

  it.each([
    [200, true, 'unplayable'],
    [206, false, 'unplayable'],
    [404, true, 'gone'],
    [503, false, 'disconnected'],
  ] as const)('%s, connected: %s, of one that can’t be decoded, is %s', (status, connected, is) => {
    expect(failureOf(status, connected, 'undecodable')).toBe(is);
  });
});

describe('failureText', () => {
  it('says a file is gone, and from where', () => {
    expect(failureText('gone', 'image', 'leto')).toEqual({
      title: 'This file isn’t there any more',
      hint: 'It was moved or deleted on leto.',
      retry: false,
    });
  });

  it.each([
    ['video', 'This device can’t play this video', 'Ask the agent for an MP4 instead.'],
    ['audio', 'This device can’t play this sound', 'Ask the agent for an MP3 instead.'],
    ['image', 'This device can’t show this image', 'Ask the agent for a PNG instead.'],
  ] as const)('says what to ask for instead of %s it can’t decode', (kind, title, hint) => {
    expect(failureText('unplayable', kind, 'leto')).toEqual({ title, hint, retry: false });
    // It may be the link's fault, which another go would show.
    expect(failureText('unshown', kind, 'leto')).toEqual({ title, hint, retry: true });
  });

  it('says which server isn’t connected', () => {
    expect(failureText('disconnected', 'video', 'build-box')).toEqual({
      title: 'build-box isn’t connected',
      hint: 'Connect it to see this file.',
      retry: false,
    });
  });

  it('offers to try again for anything else', () => {
    expect(failureText('unreadable', 'audio', 'leto')).toEqual({
      title: 'Nearhost couldn’t read this file',
      retry: true,
    });
  });
});

describe('loadsAgain', () => {
  it.each([
    [200, undefined, false, true],
    [206, 2, false, true],
    [200, 1, false, true],
    [200, 3, false, false],
    [206, 4, false, true],
    [200, 4, true, false],
    [200, undefined, true, false],
    [404, undefined, false, false],
    [503, 2, false, false],
    [undefined, 2, false, false],
  ])('%s with code %s, second: %s, is %s', (status, code, second, again) => {
    expect(loadsAgain(status, code, second)).toBe(again);
  });
});

describe('failedCount', () => {
  it('counts files, and says nothing of none', () => {
    expect([0, 1, 3].map(failedCount)).toEqual([
      '',
      '1 file can’t be shown',
      '3 files can’t be shown',
    ]);
  });
});
