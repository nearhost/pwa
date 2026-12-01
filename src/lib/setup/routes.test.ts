import { describe, expect, it } from 'vitest';
import { isSetupRoute } from './routes.js';

describe('isSetupRoute', () => {
  it('is true for the four forms', () => {
    for (const id of [
      '/add/server',
      '/add/project',
      '/servers/[name]/edit',
      '/projects/[name]/edit',
    ]) {
      expect(isSetupRoute(id)).toBe(true);
    }
  });

  it('is false for everything else', () => {
    expect(isSetupRoute('/')).toBe(false);
    expect(isSetupRoute('/projects/[name]')).toBe(false);
    expect(isSetupRoute(null)).toBe(false);
    expect(isSetupRoute(undefined)).toBe(false);
  });
});
