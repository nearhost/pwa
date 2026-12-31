import { describe, expect, it } from 'vitest';
import { redirectTarget } from './model.js';

describe('where an old /documents address leads', () => {
  it('is /files for the list itself', () => {
    expect(redirectTarget('', '')).toBe('/files');
    expect(redirectTarget('', '?x=1')).toBe('/files?x=1');
  });

  it('is the reader under /files/d for a document, escaped, with the query', () => {
    expect(redirectTarget('T5/plans/a b.md', '?x=1')).toBe('/files/d/T5/plans/a%20b.md?x=1');
    expect(redirectTarget('T5/plans/a#b?.md', '')).toBe('/files/d/T5/plans/a%23b%3F.md');
  });
});
