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

  // A decoded %2F makes segments of its own, and the browser would resolve a dot one.
  it('is the list for a path that would step elsewhere', () => {
    expect(redirectTarget('../../machine', '?x=1')).toBe('/files?x=1');
    expect(redirectTarget('T1/../../machine', '')).toBe('/files');
    expect(redirectTarget('T1/./a.md', '')).toBe('/files');
    expect(redirectTarget('..', '')).toBe('/files');
  });

  it('is the list for a path with an empty segment, which the core refuses too', () => {
    expect(redirectTarget('T1/a//b.md', '')).toBe('/files');
  });

  it('keeps names that only start with or hold dots', () => {
    expect(redirectTarget('T1/.../..a.md', '')).toBe('/files/d/T1/.../..a.md');
  });
});
