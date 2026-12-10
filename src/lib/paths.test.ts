import { describe, expect, it } from 'vitest';
import { displayPath, storedPath } from './paths.js';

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
