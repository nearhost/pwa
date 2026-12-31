import { describe, expect, it } from 'vitest';
import { state } from '#lib/api/testing.js';
import type { State } from '#lib/api/types.js';
import {
  addressDomain,
  addressOf,
  unservedReason,
  documentCount,
  servedCount,
  filterGroups,
  groupByMachine,
  machineHash,
  machineId,
  previewLink,
  runningWarning,
  stateLabel,
  waitingCount,
} from './model.js';

type Project = NonNullable<State['projects']>[string];
type Site = NonNullable<State['sites']>[string];

function project(State: Project['State'], extra: Partial<Project> = {}): Project {
  return {
    State,
    Message: '',
    Alias: '',
    WebLocalPort: 0,
    WebLocalPorts: null,
    Notice: '',
    Waiting: '',
    ...extra,
  };
}

function site(host: string, server?: string, networkUrl?: string): Site {
  return {
    ...(server ? { server } : {}),
    routes: [{ host, port: 80, url: `https://${host}`, ...(networkUrl ? { networkUrl } : {}) }],
  };
}

const fixture = state(3, {
  projects: {
    storefront: project('running'),
    admin: project('stopped'),
    api: project('running'),
    worker: project('starting', { Message: 'waiting for port 9000 to answer' }),
    docs: project('running'),
  },
  sites: {
    storefront: site('storefront.test'),
    admin: site('admin.test'),
    api: site('api.test', 'build-box'),
    worker: site('worker.test', 'build-box'),
    docs: site('docs.test', 'artemis'),
  },
  servers: {},
});

describe('groupByMachine', () => {
  it('puts this machine first, named for it, then each server by name', () => {
    const groups = groupByMachine(fixture, 'leto');
    expect(groups.map((g) => [g.name, g.local, g.projects.map((p) => p.name)])).toEqual([
      ['leto', true, ['admin', 'storefront']],
      ['artemis', false, ['docs']],
      ['build-box', false, ['api', 'worker']],
    ]);
  });

  it('counts what runs in each group', () => {
    const groups = groupByMachine(fixture, 'leto');
    expect(groups.map((g) => g.running)).toEqual([1, 1, 1]);
  });

  it('calls this machine "This machine" when the core gives no name', () => {
    expect(groupByMachine(fixture, '')[0].name).toBe('This machine');
  });

  it('keeps a project with no site on this machine, and its primary route undefined', () => {
    const s = state(1, { projects: { bare: project('stopped') }, sites: {} });
    const [local] = groupByMachine(s, 'leto');
    expect(local.projects[0].name).toBe('bare');
    expect(local.projects[0].primary).toBeUndefined();
  });

  it('has a group, with no projects, for each configured server', () => {
    const server = { health: {} as never, status: 'disconnected' as const, message: '' };
    const s = state(1, {
      projects: { storefront: project('running'), api: project('running') },
      sites: { storefront: site('storefront.test'), api: site('api.test', 'build-box') },
      servers: { 'build-box': server, athena: server, apollo: server },
    });
    const groups = groupByMachine(s, 'leto');
    expect(groups.map((g) => [g.key, g.local, g.projects.map((p) => p.name), g.running])).toEqual([
      ['', true, ['storefront'], 1],
      ['apollo', false, [], 0],
      ['athena', false, [], 0],
      ['build-box', false, ['api'], 1],
    ]);
  });

  it('adds no local group for servers alone', () => {
    const server = { health: {} as never, status: 'connected' as const, message: '' };
    const s = state(1, { projects: null, sites: null, servers: { athena: server } });
    expect(groupByMachine(s, 'leto').map((g) => g.key)).toEqual(['athena']);
  });

  it('has no groups when nothing is served', () => {
    expect(groupByMachine(state(1, { projects: null, sites: null }), 'leto')).toEqual([]);
  });
});

describe('machine anchors', () => {
  it('names this machine local and encodes a server in the fragment only', () => {
    expect(machineId('')).toBe('machine-local');
    expect(machineHash('')).toBe('#machine-local');
    expect(machineId('my box')).toBe('machine-my box');
    expect(machineHash('my box')).toBe('#machine-my%20box');
  });
});

describe('filterGroups', () => {
  const groups = groupByMachine(fixture, 'leto');

  it('keeps the projects whose name has the text, ignoring case and spaces around it', () => {
    const found = filterGroups(groups, '  OR ');
    expect(found.map((g) => [g.name, g.projects.map((p) => p.name)])).toEqual([
      ['leto', ['storefront']],
      ['build-box', ['worker']],
    ]);
  });

  it('keeps everything for an empty search', () => {
    expect(filterGroups(groups, '')).toBe(groups);
    expect(filterGroups(groups, '   ')).toBe(groups);
  });

  it('drops every group when nothing matches', () => {
    expect(filterGroups(groups, 'zzz')).toEqual([]);
  });
});

describe('addressOf', () => {
  const route = {
    host: 'shop.test',
    port: 80,
    url: 'https://shop.test',
    networkUrl: 'https://shop.lab.example.dev',
  };

  it('is the network address on a networked core', () => {
    expect(addressOf(route, true)).toBe('https://shop.lab.example.dev');
  });

  it('is the local address on a core that does not serve the network', () => {
    expect(addressOf(route, false)).toBe('https://shop.test');
  });

  it('is undefined on a networked core when the route has no network address', () => {
    // The device can't reach the local .test name; never a dead link.
    expect(addressOf({ ...route, networkUrl: undefined }, true)).toBeUndefined();
    expect(addressOf({ ...route, networkUrl: '' }, true)).toBeUndefined();
  });

  it('is undefined for an address that is not http or https', () => {
    expect(addressOf({ ...route, networkUrl: 'javascript:alert(1)' }, true)).toBeUndefined();
    expect(addressOf({ ...route, url: 'data:text/html,x' }, false)).toBeUndefined();
    expect(addressOf({ ...route, url: 'not a url' }, false)).toBeUndefined();
    expect(addressOf({ ...route, url: 'http://shop.test' }, false)).toBe('http://shop.test');
  });

  it('is undefined without a route', () => {
    expect(addressOf(undefined, true)).toBeUndefined();
  });
});

describe('unservedReason', () => {
  const route = { host: 'shop.test', port: 80, url: 'https://shop.test' };
  const served = { ...route, networkUrl: 'https://shop.lab.example.dev' };

  it('is undefined for a route the network has, or off a networked core', () => {
    expect(unservedReason(served, true, 'running')).toBeUndefined();
    expect(unservedReason(route, false, 'running')).toBeUndefined();
    expect(unservedReason(route, false, 'stopped')).toBeUndefined();
  });

  it('is undefined without a route', () => {
    expect(unservedReason(undefined, true, 'running')).toBeUndefined();
  });

  it('says to start a stopped project, on a networked core, to open it here', () => {
    expect(unservedReason(route, true, 'stopped')).toBe('Start it to open it here');
    expect(unservedReason(route, true, 'error')).toBe('Start it to open it here');
  });

  it('says a running or starting one is not on the network yet', () => {
    expect(unservedReason(route, true, 'running')).toBe('Not on the network yet');
    expect(unservedReason(route, true, 'starting')).toBe('Not on the network yet');
    expect(unservedReason(route, true, 'degraded')).toBe('Not on the network yet');
  });
});

describe('previewLink', () => {
  const address = 'https://shop.lab.example.dev';

  it('opens the preview in the app by default', () => {
    expect(previewLink('shop', address, { openIn: 'app', always: false })).toEqual({
      href: '/projects/shop',
      browser: false,
    });
  });

  it('escapes the name in the path', () => {
    expect(previewLink('my shop', address, { openIn: 'app', always: false }).href).toBe(
      '/projects/my%20shop',
    );
  });

  it('opens in the browser when the device says so', () => {
    expect(previewLink('shop', address, { openIn: 'browser', always: false })).toEqual({
      href: address,
      browser: true,
    });
  });

  it('opens in the browser when the project is always opened there', () => {
    expect(previewLink('shop', address, { openIn: 'app', always: true })).toEqual({
      href: address,
      browser: true,
    });
  });

  it('stays in the app when there is no address to open', () => {
    expect(previewLink('shop', undefined, { openIn: 'browser', always: true }).browser).toBe(false);
  });
});

describe('labels and counts', () => {
  it('names each state in a word', () => {
    expect(
      ['running', 'starting', 'stopped', 'error', 'degraded'].map((s) =>
        stateLabel(s as Project['State']),
      ),
    ).toEqual(['Running', 'Starting', 'Stopped', 'Error', 'Degraded']);
  });

  it("counts what waits: the approvals and the projects' changes", () => {
    const s = state(1, {
      approvals: [{ id: 'a1' }, { id: 'a2' }] as State['approvals'],
      projects: {
        shop: project('running', { Pending: { SHA256: 'x' } as Project['Pending'] }),
        blog: project('running'),
      },
    });
    expect(waitingCount(s)).toBe(3);
    expect(waitingCount(undefined)).toBe(0);
  });

  it('counts the documents the Files list shows, hidden folders’ included', () => {
    const s = state(1, {
      documents: [
        { Hidden: false, Docs: [{}, {}] },
        { Hidden: true, Docs: [{}] },
        { Hidden: false, Docs: null },
      ] as State['documents'],
    });
    expect(documentCount(s)).toBe(3);
  });

  it('counts a collection as one beside the documents, and none from a core without media', () => {
    const documents = [{ Docs: [{}, {}] }] as State['documents'];
    const s = state(1, { documents, media: [{}, {}] as State['media'] });
    expect(servedCount(s)).toBe(4);
    delete (s as Partial<State>).media;
    expect(servedCount(s)).toBe(2);
    expect(servedCount(undefined)).toBe(0);
  });
});

describe('addressDomain', () => {
  it('is the network domain on the network page, else test', () => {
    expect(addressDomain('nearhost.lab.example.dev')).toBe('lab.example.dev');
    expect(addressDomain('localhost')).toBe('test');
    expect(addressDomain('nearhost.localhost')).toBe('localhost');
  });
});

describe('runningWarning', () => {
  const status = (State: string, level?: string) =>
    ({ State, Message: 'm', ...(level ? { Problem: { level } } : {}) }) as never;

  it('is true only for a running project whose problem is a warning', () => {
    expect(runningWarning(status('running', 'warning'))).toBe(true);
    expect(runningWarning(status('running', 'error'))).toBe(false);
    expect(runningWarning(status('running', 'info'))).toBe(false);
    expect(runningWarning(status('running'))).toBe(false);
    expect(runningWarning(status('starting', 'warning'))).toBe(false);
    expect(runningWarning(status('error', 'warning'))).toBe(false);
  });
});
