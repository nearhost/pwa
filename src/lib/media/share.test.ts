import { afterEach, describe, expect, it, vi } from 'vitest';
import { readUpTo, sharesFile, typeOf } from './share.js';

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

describe('reading up to a limit', () => {
  const answer = (sizes: number[], ended = () => {}, headers = {}) => {
    const parts = sizes.map((n) => new Uint8Array(n));
    return new Response(
      new ReadableStream({
        pull(stream) {
          const part = parts.shift();
          if (part) stream.enqueue(part);
          else stream.close();
        },
        cancel: ended,
      }),
      { headers },
    );
  };

  it('has all of a file that is no larger', async () => {
    const body = await readUpTo(answer([4, 6], undefined, { 'Content-Type': 'image/x' }), 10);
    expect([body?.size, body?.type]).toEqual([10, 'image/x']);
    expect((await readUpTo(new Response(null), 10))?.size).toBe(0);
  });

  it('stops at once where a larger one is known, or as it comes', async () => {
    const ended = vi.fn();
    expect(await readUpTo(answer([4, 6, 1, 50, 50], ended), 10)).toBeUndefined();
    expect(await readUpTo(answer([4], ended, { 'Content-Length': '11' }), 10)).toBeUndefined();
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('fails as the answer breaks off', async () => {
    const broken = new Response(
      new ReadableStream({ pull: (stream) => stream.error(new Error('gone')) }),
    );
    await expect(readUpTo(broken, 10)).rejects.toThrow('gone');
  });
});
