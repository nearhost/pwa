import { describe, expect, it } from 'vitest';
import { displayPath } from './paths.js';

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
