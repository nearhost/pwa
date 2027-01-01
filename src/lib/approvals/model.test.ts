import { describe, expect, it } from 'vitest';
import { state } from '#lib/api/testing.js';
import type { State } from '#lib/api/types.js';
import {
  baseName,
  changeView,
  contextOf,
  docView,
  mediaView,
  originName,
  passView,
  plain,
  proposalView,
  requesterName,
  rootWords,
  shownDocTarget,
  waitingList,
  waitsText,
  type Change,
  type DocRequest,
  type Field,
  type MediaRequest,
  type PassRequest,
  type Proposal,
  type Segment,
} from './model.js';

const now = Date.parse('2026-11-27T12:00:00Z');
const inMinutes = (m: number) => new Date(now + m * 60_000).toISOString();
const ctx = { machine: 'leto', servers: ['build-box'], now };

const proposal = (p: Partial<Proposal> = {}): Proposal => ({
  ID: 'p1',
  Origin: 'local',
  Path: '/home/ecs/Code/billing',
  Name: 'billing',
  Web: 8000,
  Expires: inMinutes(4),
  ...p,
});

const pass = (p: Partial<PassRequest> = {}): PassRequest => ({
  ID: 'r1',
  Origin: 'build-box',
  Requester: 'claude-code',
  Session: '',
  Label: 'vite',
  Remote: 5173,
  LocalTaken: false,
  CanAlways: true,
  Expires: inMinutes(2),
  ...p,
});

const doc = (p: Partial<DocRequest> = {}): DocRequest => ({
  ID: 'd1',
  Origin: 'local',
  Requester: 'codex',
  Session: '',
  Label: 'the plan',
  Root: '/home/ecs/Code/shop/docs',
  Doc: 'plans/checkout.md',
  CanAlways: true,
  NewRoot: false,
  Expires: inMinutes(1),
  ...p,
});

const files = (...paths: string[]): MediaRequest['Files'] =>
  paths.map((Path) => ({ Name: Path.split('/').at(-1)!, Caption: '', Kind: 'image', Path }));

const heroes = files(
  ...['linen', 'stack', 'split', 'type', 'dusk', 'plain'].map((n) => `/srv/shop/hero-${n}.jpg`),
);

const media = (m: Partial<MediaRequest> = {}): MediaRequest => ({
  ID: 'm1',
  Origin: 'local',
  Requester: 'claude-code',
  Session: '',
  Title: 'Homepage hero options',
  Files: heroes,
  CanAlways: true,
  Expires: inMinutes(10),
  ...m,
});

describe('words', () => {
  it('names the tools people know, and an unknown one as an agent', () => {
    expect(requesterName('claude-code')).toBe('Claude Code');
    expect(requesterName('codex')).toBe('Codex');
    expect(requesterName('agent')).toBe('An agent');
    expect(requesterName('aider')).toBe('aider');
  });

  it("names a request's machine: this one for local or none, else the server", () => {
    expect(originName('local', ctx)).toBe('leto');
    expect(originName('', ctx)).toBe('leto');
    expect(originName(undefined as unknown as string, ctx)).toBe('leto');
    expect(originName('build-box', ctx)).toBe('build-box');
  });

  it('says how long the asker still waits', () => {
    expect(waitsText(inMinutes(4), now)).toBe('Waits 4 more minutes.');
    expect(waitsText(inMinutes(0.9), now)).toBe('Waits under a minute more.');
    expect(waitsText(inMinutes(1.2), now)).toBe('Waits 2 more minutes.');
    expect(waitsText(inMinutes(-1), now)).toBe('Its time is up.');
    expect(waitsText('not a time', now)).toBe('');
  });

  it("takes a folder's name from a path of either kind", () => {
    expect(baseName('/home/ecs/Code/billing/')).toBe('billing');
    expect(baseName('C:\\Users\\ecs\\shop')).toBe('shop');
    expect(baseName('')).toBe('');
  });
});

describe('a proposal', () => {
  it('on this machine shows what it asks, and that the app can only decline it yet', () => {
    const v = proposalView(proposal(), ctx);
    expect(v.removed).toBe(false);
    expect(plain(v.title)).toBe('Add billing to Nearhost?');
    expect(plain(v.intro)).toBe('An agent, working in /home/ecs/Code/billing on leto, asked.');
    expect(v.fields.map((f) => [f.label, plain(f.value)])).toEqual([
      ['Folder', '/home/ecs/Code/billing'],
      ['Serves', 'port 8000'],
      ['Runs on', 'leto, this machine'],
    ]);
    expect(v.canAdd).toBe(true);
    expect(v.notes).toEqual([]);
    expect(v.waits).toBe('Waits 4 more minutes.');
  });

  it('left to discovery is named after its folder, its port found when it starts', () => {
    const v = proposalView(proposal({ Name: '', Web: 0 }), ctx);
    expect(plain(v.title)).toBe('Add billing to Nearhost?');
    expect(plain(v.fields[1].value)).toBe('The port it finds when it starts');
  });

  it('on a server Nearhost has is a project there', () => {
    const v = proposalView(proposal({ Origin: 'build-box', Name: 'api' }), ctx);
    expect(v.removed).toBe(false);
    expect(v.canAdd).toBe(true);
    expect(plain(v.intro)).toBe('An agent, working in /home/ecs/Code/billing on build-box, asked.');
  });

  it('from a server no longer in Nearhost says so, and can only be declined', () => {
    const v = proposalView(proposal({ Origin: 'mini', Name: 'api' }), ctx);
    expect(v.removed).toBe(true);
    expect(v.canAdd).toBe(false);
    expect(plain(v.intro)).toBe(
      'An agent, working in /home/ecs/Code/billing on mini, which is no longer in Nearhost, asked.',
    );
    expect(plain(v.fields[2].value)).toBe('mini, which is no longer in Nearhost');
    expect(v.notes.map(plain)).toEqual([
      'mini is no longer in Nearhost, so this project can’t be added. Decline it to tell the agent.',
    ]);
  });

  it("keeps what the agent wrote apart from the app's words", () => {
    const v = proposalView(proposal({ Name: '<img src=x onerror=alert(1)>' }), ctx);
    expect(v.title[1]).toEqual({ text: '<img src=x onerror=alert(1)>' });
  });
});

describe('a passthrough request', () => {
  it('says who asks for which port, from where, and offers Always allow when it may', () => {
    const v = passView(pass(), ctx);
    expect(v.title).toBe('Open port 5173?');
    expect(plain(v.intro)).toBe('Claude Code on build-box wants to open port 5173 on leto (vite).');
    expect(v.fields.map((f) => [f.label, plain(f.value)])).toEqual([
      ['Port', '5173'],
      ['From', 'build-box'],
      ['For', 'vite'],
    ]);
    expect(v.canAlways).toBe(true);
    expect(v.notes.map(plain)).toEqual([
      'Always allow lets Claude Code on build-box open more ports without asking.',
    ]);
  });

  it('says when the port is taken here, and never offers Always allow to an unknown tool', () => {
    const v = passView(
      pass({ LocalTaken: true, CanAlways: false, Requester: 'agent', Label: '' }),
      ctx,
    );
    expect(plain(v.intro)).toBe('An agent on build-box wants to open port 5173 on leto.');
    expect(v.canAlways).toBe(false);
    expect(v.notes.map(plain)).toEqual([
      'Port 5173 is in use on leto, so it will open on another port.',
    ]);
  });
});

describe('a document request', () => {
  it('says which document and the folder that will be served', () => {
    const v = docView(doc(), ctx);
    expect(v.title).toBe('Show a document?');
    expect(plain(v.intro)).toBe('Codex on leto wants to show plans/checkout.md (the plan).');
    expect(v.fields.map((f) => [f.label, plain(f.value)])).toEqual([
      ['Document', 'plans/checkout.md'],
      ['Folder', '/home/ecs/Code/shop/docs'],
      ['On', 'leto'],
    ]);
    expect(v.notes.map(plain)).toEqual([
      'Nearhost will serve the files in /home/ecs/Code/shop/docs, except dotfiles.',
      'Always allow lets Codex on leto show documents from this folder without asking.',
    ]);
  });

  it('says Always allow adds a new folder to a grant the requester has', () => {
    const v = docView(doc({ NewRoot: true }), ctx);
    expect(plain(v.notes[1])).toBe(
      'Codex has Always allow on leto, but not for this folder. Always allow adds it.',
    );
  });

  // D: alone is easy to miss.
  it.each([
    ['local', 'D:', 'drive D:'],
    ['local', 'D:/', 'drive D:'],
    ['build-box', '/D:', 'drive D:'],
    ['local', '//srv/share', 'the share \\\\srv\\share'],
  ])('from %s for %s says that it is everything on it', (Origin, Root, whole) => {
    const on = Origin === 'local' ? 'leto' : Origin;
    const v = docView(doc({ Origin, Root }), ctx);
    expect(plain(v.fields[1].value)).toBe(`Everything on ${whole}`);
    expect(v.notes.map(plain)).toEqual([
      `Nearhost will serve everything on ${whole}, except dotfiles.`,
      `Always allow lets Codex on ${on} show documents from the top of ${whole} without asking.`,
    ]);
    expect(plain(docView(doc({ Origin, Root, NewRoot: true }), ctx).notes[1])).toBe(
      `Codex has Always allow on ${on}, but not for the top of ${whole}. Always allow adds it.`,
    );
    expect(plain(rootWords(Root))).toBe(`the top of ${whole}`);
    const [waiting] = waitingList(
      state(1, { approvals: [{ id: '1', doc: doc({ Origin, Root }) }] }),
      ctx,
    );
    expect(plain(waiting.detail)).toBe(`Would serve everything on ${whole}. Waits 1 more minute.`);
  });

  it('for a folder on a drive names the folder', () => {
    const v = docView(doc({ Origin: 'build-box', Root: '/D:/plans' }), ctx);
    expect(plain(v.fields[1].value)).toBe('D:\\plans');
    expect(plain(v.notes[0])).toBe('Nearhost will serve the files in D:\\plans, except dotfiles.');
    expect(plain(rootWords('/D:/plans'))).toBe('this folder');
  });
});

describe('a media request', () => {
  it('says how many files, who asks and what the agent calls them', () => {
    const v = mediaView(media(), ctx);
    expect(v.title).toBe('Show 6 files?');
    expect(plain(v.intro)).toBe('Claude Code on leto wants to show Homepage hero options.');
    expect(v.intro).toContainEqual({ text: 'Homepage hero options' });
    expect(v.canAlways).toBe(true);
    expect(v.waits).toBe('Waits 10 more minutes.');
  });

  it('with one file asks about a file', () => {
    const v = mediaView(media({ Files: heroes.slice(0, 1) }), ctx);
    expect(v.title).toBe('Show a file?');
    expect(plain(v.notes[0])).toBe('Nearhost will serve this file and nothing else in the folder.');
  });

  it('untitled is named after its only file, or by how many there are', () => {
    const one = mediaView(media({ Title: '', Files: heroes.slice(0, 1) }), ctx);
    expect(plain(one.intro)).toBe('Claude Code on leto wants to show hero-linen.jpg.');
    expect(one.intro).toContainEqual({ text: 'hero-linen.jpg', mono: true });
    const six = mediaView(media({ Title: '' }), ctx);
    expect(plain(six.intro)).toBe('Claude Code on leto wants to show 6 files.');
    // The count is the app's own words, not the agent's.
    expect(six.intro.at(-1)).toBe(' wants to show 6 files.');
    // A title with nothing to read is no title.
    expect(plain(mediaView(media({ Title: ' \u00a0 ' }), ctx).intro)).toContain('show 6 files.');
  });

  it('files in one folder are listed by name under it', () => {
    const v = mediaView(media(), ctx);
    expect(v.folder).toBe('/srv/shop');
    expect(v.files).toEqual(heroes.map((f) => f.Name));
    expect(plain(v.notes[0])).toBe(
      'Nearhost will serve these 6 files and nothing else in the folder.',
    );
    expect(mediaView(media({ Files: files('/a.png') }), ctx).folder).toBe('/');
  });

  it('files in several folders are listed by their whole paths, with no folder', () => {
    const v = mediaView(media({ Files: files('/srv/a/x.png', '/srv/b/x.png') }), ctx);
    expect(v.folder).toBeUndefined();
    expect(v.files).toEqual(['/srv/a/x.png', '/srv/b/x.png']);
    expect(plain(v.notes[0])).toBe(
      'Nearhost will serve these 2 files and nothing else in their folders.',
    );
  });

  it("shows a Windows server's paths as people there write them", () => {
    const one = mediaView(media({ Files: files('/C:/Users/ecs/art/a.png') }), ctx);
    expect(one.folder).toBe('C:\\Users\\ecs\\art');
    expect(one.files).toEqual(['a.png']);
    expect(mediaView(media({ Files: files('/C:/a.png') }), ctx).folder).toBe('C:\\');
    const two = mediaView(media({ Files: files('/C:/art/a.png', '/D:/b.png') }), ctx);
    expect(two.folder).toBeUndefined();
    expect(two.files).toEqual(['C:\\art\\a.png', 'D:\\b.png']);
  });

  it('says what Always allow covers only when it may be given', () => {
    expect(plain(mediaView(media(), ctx).notes[1])).toBe(
      'Always allow lets Claude Code on leto show any image, video or audio file it can read there, without asking.',
    );
    const v = mediaView(media({ CanAlways: false }), ctx);
    expect(v.canAlways).toBe(false);
    expect(v.notes).toHaveLength(1);
  });

  it('shows hidden characters in names, folders and titles', () => {
    const v = mediaView(
      media({ Title: 'Lo\u202ego', Files: files('/srv/a\u2060rt/he\u200bro\n.png') }),
      ctx,
    );
    expect(plain(v.intro)).toContain('show Lo<U+202E>go.');
    expect(v.folder).toBe('/srv/a<U+2060>rt');
    expect(v.files).toEqual(['he<U+200B>ro<U+000A>.png']);
    const two = mediaView(media({ Files: files('/a\u202e/x.png', '/b/y.png') }), ctx);
    expect(two.files[0]).toBe('/a<U+202E>/x.png');
  });
});

describe("a project's change", () => {
  const change: Change = {
    SHA256: 'abc',
    Project: {
      Name: 'shop',
      Server: '',
      Path: '/p',
      Alias: 'shop.test',
      Enabled: true,
      Routes: [
        { Port: 80, Role: 'web', Label: '', Hosts: ['shop.com'] },
        { Port: 8025, Role: 'web', Label: 'mail', Hosts: ['mail.shop.test'] },
        { Port: 3306, Role: 'loopback', Label: 'mysql', Hosts: null },
        { Port: 9000, Role: 'ignore', Label: '', Hosts: null },
      ],
    },
    Items: [
      { Port: 80, Host: 'shop.com', Why: 'a real domain', Option: '' },
      { Port: 3306, Host: '', Why: 'binds localhost on this machine', Option: 'loopback' },
      { Port: 0, Host: '', Why: 'opens the project to containers', Option: 'docker_clients' },
    ],
  };
  const current = [
    { host: 'shop.test', port: 80, url: 'https://shop.test' },
    { host: 'vite.shop.test', port: 5173, url: 'https://vite.shop.test' },
  ];

  it('lists what needs approval and why', () => {
    const v = changeView('shop', change, current);
    expect(v.sha).toBe('abc');
    expect(v.items.map((i) => [plain(i.what), i.why])).toEqual([
      ['shop.com on port 80', 'a real domain'],
      ['localhost:3306', 'binds localhost on this machine'],
      ['Docker clients', 'opens the project to containers'],
    ]);
    expect(plain(v.intro)).toBe(
      'Its .nearhostrc changed. Until you approve it, shop keeps serving what was approved before.',
    );
    expect(v.intro).toContainEqual({ text: 'shop' });
  });

  it('marks only what is sure: hosts no longer served, and new ports or approved hosts', () => {
    expect(changeView('shop', change, current).diff).toEqual([
      { sign: '-', text: 'vite.shop.test → port 5173' },
      { sign: ' ', text: 'shop.test → port 80' },
      { sign: '+', text: 'shop.com → port 80' },
      { sign: '+', text: 'mail.shop.test → port 8025' },
      { sign: '+', text: 'localhost:3306 (loopback, mysql)' },
    ]);
  });

  it("leaves unmarked what the state can't tell is new: another host on a port served now", () => {
    const quiet = {
      ...change,
      Project: {
        ...change.Project,
        Routes: [
          { Port: 80, Role: 'web' as const, Label: '', Hosts: ['www.shop.test'] },
          { Port: 3307, Role: 'loopback' as const, Label: '', Hosts: null },
        ],
      },
      Items: [],
    };
    expect(changeView('shop', quiet, current.slice(0, 1)).diff).toEqual([
      { sign: ' ', text: 'shop.test → port 80' },
      { sign: ' ', text: 'www.shop.test → port 80' },
      { sign: ' ', text: 'localhost:3307 (loopback)' },
    ]);
  });
});

describe('what hides in a change', () => {
  it('is shown, wherever the file or the project says it', () => {
    const bad = 'a\u202eb';
    const v = changeView(
      bad,
      {
        SHA256: 'abc',
        Project: {
          Name: bad,
          Server: '',
          Path: '/p',
          Alias: `${bad}.test`,
          Enabled: true,
          Routes: [
            { Port: 80, Role: 'web', Label: '', Hosts: [`${bad}.com`] },
            { Port: 3306, Role: 'loopback', Label: bad, Hosts: null },
          ],
        },
        Items: [{ Port: 80, Host: `${bad}.com`, Why: `a real domain, ${bad}`, Option: '' }],
      },
      [{ host: `old.${bad}`, port: 1, url: '' }],
    );
    const texts = [plain(v.intro), ...v.items.flatMap((i) => [plain(i.what), i.why])];
    for (const text of [...texts, ...v.diff.map((d) => d.text)]) {
      expect(text).toContain('a<U+202E>b');
      expect(text).not.toContain('\u202e');
    }
    expect(v.diff).toHaveLength(4);
  });
});

describe('what waits', () => {
  const p = (extra: object = {}) =>
    ({
      State: 'running',
      Message: '',
      Alias: '',
      WebLocalPort: 0,
      WebLocalPorts: null,
      Notice: '',
      Waiting: '',
      ...extra,
    }) as NonNullable<State['projects']>[string];

  it("lists agents' requests oldest first, then projects' changes by name", () => {
    const s = state(1, {
      approvals: [
        { id: 'a1', proposal: proposal() },
        { id: 'a2', pass: pass() },
        { id: 'a3', doc: doc() },
        { id: 'a4', proposal: proposal({ Origin: 'mini', Name: 'api' }) },
      ],
      projects: {
        shop: p({ Pending: { SHA256: 'x', Items: [{}, {}] } }),
        blog: p({ Pending: { SHA256: 'y', Items: [{}] } }),
        docs: p(),
      },
      servers: { 'build-box': {} as never },
    });
    const list = waitingList(s, contextOf(s, 'leto', now));
    expect(list.map((w) => [w.key, w.href, w.kind, plain(w.headline), plain(w.detail)])).toEqual([
      [
        'a1',
        '/approve/a1',
        'proposal',
        'An agent wants to add billing on leto',
        'From /home/ecs/Code/billing, serving port 8000. Waits 4 more minutes.',
      ],
      [
        'a2',
        '/approve/a2',
        'pass',
        'Claude Code on build-box wants to open port 5173',
        'vite · opens on leto. Waits 2 more minutes.',
      ],
      [
        'a3',
        '/approve/a3',
        'doc',
        'Codex on leto wants to show checkout.md',
        'From /home/ecs/Code/shop/docs. Waits 1 more minute.',
      ],
      [
        'a4',
        '/approve/a4',
        'proposal',
        'An agent wants to add api from mini, which is no longer in Nearhost',
        'From /home/ecs/Code/billing, serving port 8000. Waits 4 more minutes.',
      ],
      [
        'change blog',
        '/change/blog',
        'change',
        'blog’s .nearhostrc asks for 1 change that needs approval',
        'Until you approve it, blog keeps serving what was approved before.',
      ],
      [
        'change shop',
        '/change/shop',
        'change',
        'shop’s .nearhostrc asks for 2 changes that need approval',
        'Until you approve it, shop keeps serving what was approved before.',
      ],
    ]);
  });

  it('lists a request to show media by its title or count, and where the files are', () => {
    const texts = (r: MediaRequest) => {
      const [w] = waitingList(state(1, { approvals: [{ id: 'm1', media: r }] }), ctx);
      return [w.kind, w.href, plain(w.headline), plain(w.detail)];
    };
    expect(texts(media())).toEqual([
      'media',
      '/approve/m1',
      'Claude Code on leto wants to show Homepage hero options',
      '6 files from /srv/shop. Waits 10 more minutes.',
    ]);
    expect(texts(media({ Title: '' })).slice(2)).toEqual([
      'Claude Code on leto wants to show 6 files',
      'From /srv/shop. Waits 10 more minutes.',
    ]);
    expect(texts(media({ Files: files('/a/x.png', '/b/y.png') }))[3]).toBe(
      '2 files from several folders. Waits 10 more minutes.',
    );
  });

  it('links an id that needs escaping safely', () => {
    const s = state(1, { approvals: [{ id: 'a/b c', pass: pass() }] });
    expect(waitingList(s, ctx)[0].href).toBe('/approve/a%2Fb%20c');
  });

  it('is empty before the state', () => {
    expect(waitingList(undefined, ctx)).toEqual([]);
  });
});

describe('shownDocTarget', () => {
  type Tree = NonNullable<State['documents']>[number];
  const tree = (t: Partial<Tree> = {}): Tree => ({
    ID: 't1',
    Server: 'local',
    Root: '/home/ecs/Code/shop/docs',
    Requester: 'codex',
    RootHandle: '',
    Docs: [{ Path: 'plans/checkout.md', Opened: inMinutes(0) }],
    Opened: inMinutes(0),
    Hidden: false,
    ...t,
  });
  const withTrees = (...documents: Tree[]) => state(1, { documents });

  it('finds the tree by server, root and path', () => {
    expect(shownDocTarget(withTrees(tree()), doc())).toEqual({
      id: 't1',
      path: 'plans/checkout.md',
    });
  });

  it('ignores the same root on another server', () => {
    const trees = withTrees(tree({ ID: 'other', Server: 'build-box' }), tree({ ID: 'mine' }));
    expect(shownDocTarget(trees, doc())).toEqual({ id: 'mine', path: 'plans/checkout.md' });
    expect(shownDocTarget(withTrees(tree({ Server: 'build-box' })), doc())).toBeUndefined();
  });

  it('is undefined until the doc is in the tree', () => {
    expect(
      shownDocTarget(
        withTrees(tree({ Docs: [{ Path: 'README.md', Opened: inMinutes(0) }] })),
        doc(),
      ),
    ).toBeUndefined();
    expect(shownDocTarget(withTrees(tree({ Docs: null })), doc())).toBeUndefined();
    expect(shownDocTarget(undefined, doc())).toBeUndefined();
  });

  it('finds a document shown before', () => {
    const before = tree({
      Docs: [
        { Path: 'other.md', Opened: inMinutes(-1) },
        { Path: 'plans/checkout.md', Opened: inMinutes(-60) },
      ],
    });
    expect(shownDocTarget(withTrees(before), doc())).toEqual({
      id: 't1',
      path: 'plans/checkout.md',
    });
  });
});

describe('what an agent wrote in a request', () => {
  const bad = 'a\u202eb';
  const good = 'a<U+202E>b';
  const shownBy = (view: {
    title: string | Segment[];
    intro: Segment[];
    fields: Field[];
    notes: Segment[][];
  }) => plain([view.title, view.intro, ...view.fields.map((f) => f.value), ...view.notes].flat());

  it.each([
    ['a document', docView(doc({ Doc: `${bad}.md`, Root: `/srv/${bad}`, Label: bad }), ctx), 5],
    ['a passthrough', passView(pass({ Label: bad, Session: bad, Requester: bad }), ctx), 5],
    ['a proposal', proposalView(proposal({ Name: bad, Path: `/srv/${bad}` }), ctx), 3],
  ])('shows what it hides, in %s', (_, view, times) => {
    const text = shownBy(view);
    expect(text).not.toContain('\u202e');
    expect(text.split(good).length - 1).toBe(times);
  });

  it('shows it in the list of what waits too', () => {
    const list = waitingList(
      state(1, {
        approvals: [
          { id: '1', doc: doc({ Doc: `x/${bad}.md`, Root: `/${bad}` }) },
          { id: '2', pass: pass({ Label: bad }) },
          { id: '3', proposal: proposal({ Name: bad, Path: `/${bad}` }) },
          { id: '4', media: media({ Title: '', Files: files(`/${bad}/${bad}.png`) }) },
        ],
      }),
      ctx,
    );
    expect(list).toHaveLength(4);
    for (const { headline, detail } of list) {
      const text = plain([...headline, ...detail]);
      expect(text).toContain(good);
      expect(text).not.toContain('\u202e');
    }
  });
});
