import { describe, expect, it } from 'vitest';
import { displayPath, storedPath, wholeOf } from './paths.js';

describe('displayPath', () => {
  it('shows a Windows SFTP path the way the CLI does', () => {
    expect(displayPath('/C:/Users/ecs/proj')).toBe('C:\\Users\\ecs\\proj');
    expect(displayPath('/c:/x/y')).toBe('C:\\x\\y');
    expect(displayPath('/C:/x/')).toBe('C:\\x\\');
  });
  it('shows a drive root as C:\\', () => {
    expect(displayPath('/C:')).toBe('C:\\');
    expect(displayPath('/C:/')).toBe('C:\\');
  });
  it('leaves every other string alone', () => {
    for (const p of [
      '',
      '/',
      '/home/ecs/proj',
      '/Users/ecs',
      'C:\\x',
      '/C:x',
      '/CC:/x',
      '/1:/x',
      '/C',
      '~/proj',
    ])
      expect(displayPath(p)).toBe(p);
  });
});

describe('storedPath', () => {
  it('turns what is typed into the stored form', () => {
    expect(storedPath('C:\\Users\\ecs\\proj')).toBe('/C:/Users/ecs/proj');
    expect(storedPath('C:/x/y')).toBe('/C:/x/y');
    expect(storedPath('c:\\')).toBe('/C:/');
    expect(storedPath('c:/')).toBe('/C:/');
    expect(storedPath('C:\\x\\')).toBe('/C:/x/');
  });
  it('leaves every other string alone', () => {
    for (const p of ['', '/', '/home/ecs', '/C:/x', 'C:', 'C:x', '~/proj', 'proj\\x'])
      expect(storedPath(p)).toBe(p);
  });
  it('round-trips with displayPath', () => {
    for (const p of ['/C:/Users/ecs/proj', '/D:/', '/C:/x/'])
      expect(storedPath(displayPath(p))).toBe(p);
    expect(displayPath(storedPath('C:\\x\\y'))).toBe('C:\\x\\y');
  });
});

describe('wholeOf', () => {
  it.each(['D:', 'D:/', 'D:\\', 'd:', '/D:', '/D:/', '/d:'])('%s is a whole drive', (root) => {
    expect(wholeOf(root)).toEqual({ is: 'drive', name: 'D:' });
  });

  it.each(['//srv/share', '//srv/share/', '\\\\srv\\share'])('%s is a whole share', (root) => {
    expect(wholeOf(root)).toEqual({ is: 'share', name: '\\\\srv\\share' });
  });

  it.each([
    'D:/a',
    '/D:/a',
    'D:\\a',
    '//srv/share/a',
    '//srv',
    '/srv/share',
    '/srv',
    '/',
    '',
    'D:a',
  ])('%j is neither', (root) => {
    expect(wholeOf(root)).toBeUndefined();
  });
});
