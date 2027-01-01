import { describe, expect, it } from 'vitest';
import { isQuietPage } from './quiet-pages.js';

// The app's real routes, by their SvelteKit IDs.
const routes = Object.keys(import.meta.glob('/src/routes/**/+page.svelte'))
  .map((file) => file.slice('/src/routes'.length, -'/+page.svelte'.length) || '/')
  .sort();
/** An address the route answers. */
const addressOf = (id: string) =>
  id.replace('[...path]', 'plans/a.md').replace(/\[\w+\]/g, 'a%2Fb');

describe('the pages without banners', () => {
  // A new route fails this until it is put with one or the other: does the person approve, fill in
  // or save something there?
  it('are those where something is decided, of all there are', () => {
    const quiet = [
      '/add/project',
      '/add/server',
      '/approve/[id]',
      '/change/[name]',
      '/projects/[name]/edit',
      '/servers/[name]/edit',
    ];
    const others = [
      '/',
      '/files',
      '/files/d/[...path]',
      '/files/m/[id]',
      '/files/m/[id]/[n]',
      '/machine',
      '/notifications',
      '/projects/[name]',
      '/waiting',
    ];
    expect(routes).toEqual([...quiet, ...others].sort());
    expect(routes.filter((id) => isQuietPage(addressOf(id)))).toEqual(quiet);
  });

  it('are known by the path alone', () => {
    expect(isQuietPage('/add/project?proposal=r1')).toBe(true);
    expect(isQuietPage('/waiting?from=/approve/r1')).toBe(false);
    expect(isQuietPage('/approve')).toBe(false);
  });
});
