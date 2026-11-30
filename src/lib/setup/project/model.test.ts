import { describe, expect, it } from 'vitest';
import type { ApprovalItem, SetupRoute } from '#lib/api/types.js';
import {
  aliasFor,
  aliasOf,
  approveKeys,
  dropHost,
  editLanded,
  fieldTextOf,
  hasWeb,
  landed,
  removedFrom,
  withProposedWeb,
  portOf,
  publicAddressSentence,
  routeRows,
  shownAddress,
  webRoute,
  withHost,
  withRole,
  withoutHost,
} from './model.js';

describe('aliasFor', () => {
  it('makes the .test alias the core makes from a name', () => {
    expect(aliasFor('storefront')).toBe('storefront.test');
    expect(aliasFor('  My Shop_2 ')).toBe('my-shop-2.test');
    expect(aliasFor('--')).toBe('project.test');
  });
});

describe('the Address field', () => {
  it('shows a .test alias without its .test, and any other domain whole', () => {
    expect(fieldTextOf('storefront.test')).toBe('storefront');
    expect(fieldTextOf('shop.example.com')).toBe('shop.example.com');
  });

  it('gives a label .test and keeps a domain as typed', () => {
    expect(aliasOf('storefront')).toBe('storefront.test');
    expect(aliasOf(' shop ')).toBe('shop.test');
    expect(aliasOf('shop.example.com')).toBe('shop.example.com');
    expect(aliasOf('')).toBe('');
  });

  it('shows a .test alias under the domain the overview uses', () => {
    expect(shownAddress('storefront.test', 'test')).toBe('storefront.test');
    expect(shownAddress('storefront.test', 'lab.example.dev')).toBe('storefront.lab.example.dev');
    expect(shownAddress('shop.example.com', 'lab.example.dev')).toBe('shop.example.com');
  });
});

describe('routeRows', () => {
  const routes: SetupRoute[] = [
    { port: 80, role: 'web', hosts: [] },
    { port: 8025, role: 'web', label: 'mail', hosts: ['mail.storefront.test'] },
    { port: 5432, role: 'loopback', hosts: null },
    { port: 9000, role: 'ignore', hosts: null },
    { port: 5173, role: 'web', hosts: ['vite.storefront.test', '*.vite.test'] },
  ];

  it('shows web routes by host and port, loopback ones on the machine, and leaves ignored ones out', () => {
    expect(routeRows(routes, 'storefront.test', 'test', 'leto')).toEqual([
      { kind: 'web', host: 'storefront.test', port: 80 },
      { kind: 'web', host: 'mail.storefront.test', port: 8025 },
      { kind: 'loopback', text: '5432, on leto only', port: 5432 },
      { kind: 'web', host: 'vite.storefront.test', port: 5173 },
      { kind: 'web', host: '*.vite.test', port: 5173 },
    ]);
  });

  it('gives the first web route the alias, shown under the overview domain, besides its hosts', () => {
    const rows = routeRows(
      [{ port: 3000, role: 'web', hosts: ['www.shop.test'] }],
      'shop.test',
      'lab.example.dev',
      'leto',
    );
    expect(rows).toEqual([
      { kind: 'web', host: 'shop.lab.example.dev', port: 3000 },
      { kind: 'web', host: 'www.shop.test', port: 3000 },
    ]);
  });

  it('shows a web route with no host by its label', () => {
    const rows = routeRows(
      [
        { port: 3000, role: 'web', hosts: [] },
        { port: 4000, role: 'web', label: 'admin', hosts: [] },
      ],
      'shop.test',
      'test',
      'leto',
    );
    expect(rows[1]).toEqual({ kind: 'web', host: 'admin', port: 4000 });
  });

  it('has no rows for no routes', () => {
    expect(routeRows(null, 'shop.test', 'test', 'leto')).toEqual([]);
  });
});

describe('approvals', () => {
  const items: ApprovalItem[] = [
    { key: 'host:api.example.com', kind: 'host', host: 'api.example.com', text: 'Serve it' },
    { key: 'loopback:5432', kind: 'loopback', port: 5432, text: 'Forward 5432' },
  ];

  it('approves each item by its key', () => {
    expect(approveKeys(items)).toEqual(['host:api.example.com', 'loopback:5432']);
    expect(approveKeys(null)).toEqual([]);
  });

  it('says what serving a host with a public address hides', () => {
    expect(publicAddressSentence({ ...items[0], publicAddress: '203.0.113.7' }, 'leto')).toBe(
      'api.example.com also has a public address, 203.0.113.7. Serving it here hides that site on leto.',
    );
    expect(publicAddressSentence(items[0], 'leto')).toBeUndefined();
    expect(publicAddressSentence(items[1], 'leto')).toBeUndefined();
  });
});

describe('landed', () => {
  it('counts a save as made when the project is there on that machine', () => {
    const state = (sites: Record<string, { server?: string }>) =>
      ({
        sites: Object.fromEntries(Object.entries(sites).map(([k, v]) => [k, { ...v, routes: [] }])),
      }) as never;
    expect(landed(state({ shop: {} }), 'shop', 'local')).toBe(true);
    expect(landed(state({ shop: { server: 'build-box' } }), 'shop', 'build-box')).toBe(true);
    expect(landed(state({ shop: { server: 'build-box' } }), 'shop', 'local')).toBe(false);
    expect(landed(state({ shop: {} }), 'shop', 'build-box')).toBe(false);
    expect(landed(state({}), 'shop', 'local')).toBe(false);
  });
});

describe('route edits', () => {
  const routes = (): SetupRoute[] => [
    { port: 80, role: 'web', label: 'web', hosts: [] },
    { port: 8025, role: 'web', label: 'mail', hosts: ['mail.shop.test'] },
    { port: 5432, role: 'loopback', label: 'db', hosts: null },
  ];

  it('keeps the hosts of a route made other than web aside, and gives them back', () => {
    const away = withRole(routes(), {}, 1, 'loopback');
    expect(away.routes[1]).toMatchObject({ role: 'loopback', hosts: null });
    expect(away.aside).toEqual({ 8025: ['mail.shop.test'] });
    const back = withRole(away.routes, away.aside, 1, 'web');
    expect(back.routes[1]).toMatchObject({ role: 'web', hosts: ['mail.shop.test'] });
    expect(back.aside).toEqual({});
  });

  it('does not give back a host another route has taken since', () => {
    const away = withRole(routes(), {}, 1, 'ignore');
    const taken = withHost(away.routes, 0, 'mail.shop.test');
    const back = withRole(taken, away.aside, 1, 'web');
    expect(back.routes.find((r) => r.port === 8025)?.hosts).toEqual([]);
  });

  it('makes a web route without hosts the primary', () => {
    const made = withRole(routes(), {}, 2, 'web');
    expect(made.routes.map((r) => r.port)).toEqual([5432, 80, 8025]);
  });

  it('does not change the routes it was given', () => {
    const given = routes();
    withRole(given, {}, 1, 'ignore');
    withHost(given, 0, 'x.test');
    expect(given).toEqual(routes());
  });

  it('adds a host once across all routes, and removes it', () => {
    const added = withHost(routes(), 0, ' Blog.shop.test ');
    expect(added[0].hosts).toEqual(['Blog.shop.test']);
    expect(withHost(added, 1, 'blog.SHOP.test')).toBe(added);
    expect(withHost(added, 1, '   ')).toBe(added);
    expect(withoutHost(added, 0, 'Blog.shop.test')[0].hosts).toEqual([]);
  });

  it('reads a port from 1 to 65535 only', () => {
    expect(portOf('3000')).toBe(3000);
    expect(portOf(' 65535 ')).toBe(65535);
    expect(portOf('0')).toBeUndefined();
    expect(portOf('65536')).toBeUndefined();
    expect(portOf('80a')).toBeUndefined();
    expect(portOf('')).toBeUndefined();
    expect(webRoute(3000)).toEqual({ port: 3000, role: 'web', label: 'web', hosts: [] });
  });

  it('needs a web route', () => {
    expect(hasWeb(routes())).toBe(true);
    expect(
      hasWeb(withRole(withRole(routes(), {}, 0, 'ignore').routes, {}, 1, 'ignore').routes),
    ).toBe(false);
  });

  it('refuses a host the alias has, and says nothing changed', () => {
    const given = routes();
    expect(withHost(given, 0, 'Shop.Test', 'shop.test')).toBe(given);
  });

  it('refuses taking the last host off a web route when another web route has none', () => {
    const given = routes();
    const refused = dropHost(given, 1, 'mail.shop.test');
    expect(refused.routes).toBe(given);
    expect(refused.refused).toBe('Only one web route can go without names.');
  });

  it('makes a web route the primary when its last host goes and no other is bare', () => {
    const given: SetupRoute[] = [
      { port: 80, role: 'web', hosts: ['shop.test'] },
      { port: 8025, role: 'web', hosts: ['mail.shop.test'] },
    ];
    const done = dropHost(given, 1, 'mail.shop.test');
    expect(done.refused).toBeUndefined();
    expect(done.routes.map((r) => r.port)).toEqual([8025, 80]);
    expect(done.routes[0].hosts).toEqual([]);
    expect(given[1].hosts).toEqual(['mail.shop.test']);
  });

  it('takes a host off when others remain, or the route is not web', () => {
    const two = withHost(routes(), 1, 'b.shop.test');
    expect(dropHost(two, 1, 'b.shop.test').routes[1].hosts).toEqual(['mail.shop.test']);
    expect(dropHost(two, 1, 'b.shop.test').refused).toBeUndefined();
  });
});

describe('landed saves of an edit', () => {
  const state = (sites: Record<string, { server?: string }>) =>
    ({
      sites: Object.fromEntries(Object.entries(sites).map(([k, v]) => [k, { ...v, routes: [] }])),
    }) as never;

  it('counts a rename that is in the state with the old name gone', () => {
    expect(editLanded(state({ store: {} }), 'store', 'shop', 'local')).toBe(true);
    expect(editLanded(state({ shop: {}, store: {} }), 'store', 'shop', 'local')).toBe(false);
    expect(editLanded(state({ store: { server: 'box' } }), 'shop', 'store', 'local')).toBe(false);
  });

  it('cannot tell a save without a rename from the state', () => {
    expect(editLanded(state({ shop: {} }), 'shop', 'shop', 'local')).toBe(false);
  });

  it('counts a removal gone from the sites, when the project was seen there before', () => {
    expect(removedFrom(state({ other: {} }), 'shop', true)).toBe(true);
    expect(removedFrom(state({ shop: {} }), 'shop', true)).toBe(false);
  });

  it('does not count a removal for a project never seen, or without sites to read', () => {
    expect(removedFrom(state({ other: {} }), 'shop', false)).toBe(false);
    expect(removedFrom({} as never, 'shop', true)).toBe(false);
  });
});

describe('the web port an agent proposed', () => {
  const web = (port: number, extra = {}) => ({ port, role: 'web' as const, hosts: [], ...extra });

  it('becomes one web route when the folder has none', () => {
    expect(withProposedWeb([], 8000)).toEqual([web(8000, { label: 'web' })]);
    const loop = { port: 5432, role: 'loopback' as const, hosts: null };
    expect(withProposedWeb([loop], 8000)).toEqual([web(8000, { label: 'web' }), loop]);
  });

  it('makes a route found on that port web, keeping its label', () => {
    const ignored = { port: 8000, role: 'ignore' as const, label: 'app', hosts: null };
    expect(withProposedWeb([ignored], 8000)).toEqual([web(8000, { label: 'app' })]);
  });

  it('leaves routes alone when there is a web route, or no port was proposed', () => {
    const routes = [web(80)];
    expect(withProposedWeb(routes, 8000)).toBe(routes);
    expect(withProposedWeb([], 0)).toEqual([]);
  });
});
