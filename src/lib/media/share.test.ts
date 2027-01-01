import { afterEach, expect, it, vi } from 'vitest';
import { sharesFile, typeOf } from './share.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['hero.JPG', 'image/jpeg'],
  ['a.b.mp4', 'video/mp4'],
  ['clip.mov', 'video/quicktime'],
  ['ding.m4a', 'audio/mp4'],
  ['what', ''],
])('the type of %s is %s', (name, type) => {
  expect(typeOf(name)).toBe(type);
});

it('asks the browser about the file by its name and type', () => {
  vi.stubGlobal('navigator', {});
  expect(sharesFile('a.png')).toBe(false);
  const canShare = vi.fn(({ files }: { files: File[] }) => files[0].type === 'image/png');
  vi.stubGlobal('navigator', { canShare });
  expect([sharesFile('a.png'), sharesFile('a.svg')]).toEqual([true, false]);
  expect(canShare.mock.calls[0][0].files[0].name).toBe('a.png');
});
