import { describe, expect, it } from 'vitest';
import type { ApprovalItem, SetupRoute } from '#lib/api/types.js';
import {
  aliasFor,
  aliasOf,
  approveKeys,
  fieldTextOf,
  landed,
  publicAddressSentence,
  routeRows,
  shownAddress,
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
