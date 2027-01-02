# Nearhost web app

The web app for [Nearhost](https://nearhost.dev): Nearhost on a tablet, a phone, or any browser, served by a Nearhost core on your network. It does what the terminal interface does, shaped for touch: your projects and their previews, agents' requests waiting for you, the files they show you (documents, images, video and audio), and setting up projects and servers.

The core embeds the built app as the Go module `github.com/nearhost/pwa` and serves it from its page; this repository holds its source.

Work in progress: setup, development and release notes land here as the app takes shape.

## Developing

You need Node 22 (see `.nvmrc`) and npm.

```sh
npm ci            # install, and set up the pre-commit hook
npm run dev       # serve the app with hot reload
npm run verify    # format, lint, type check, unit and end-to-end tests, then build
```

`npm run build` writes the single-page app to `dist/`, which the core embeds. The end-to-end tests run in Chromium and WebKit; install them once with `npx playwright install chromium webkit`.

`static/documents.css` ends up at `dist/documents.css`, where the core reads it: it inlines the file into a document asked for at `/d/…?theme=paper` or `?theme=app`. Every selector is wholly inside `:where(:root[data-nh-theme…] …)`, so it weighs nothing and an HTML document's own styles always win (within the file, a later rule wins over an earlier one), and it loads nothing (a themed Markdown page's policy is `default-src 'none'`), so system fonts only and `data:` images only. `src/lib/documents/css.test.ts` holds those rules.

The app talks to the core only through `src/lib/api/`, with the types from [`@nearhost/api`](https://www.npmjs.com/package/@nearhost/api), pinned to the version of the core it is built for. `src/lib/api/types.ts` is the one file that imports them.

### End-to-end tests and the fake API

The Playwright tests in `tests/` run the built app (`vite preview`) against a fake core of their own, `tests/fake-api.ts`, one per page, so tests share nothing and run in parallel in both browsers:

- **HTTP** is answered by Playwright route mocks on `**/api/**`: `GET /api/v1/session` and `GET /api/v1/state` answer by default (the state is `api.state`, a test may change it before the app reads it again), `api.on('POST /api/v1/projects/shop/start', handler)` answers any other request, and anything else gets a 404 problem (`control.not-found`) that names the route. As the core's gate does, a write (any method but GET and HEAD) without the session's `X-Nearhost-CSRF` token or without `Content-Type: application/json` gets a 403 `proxy.api-write-refused`. `api.requests` records every request with its parsed body. `fakeApi(page, { signedOut: true })` answers 401 everywhere.
- **This machine** reads `GET /api/v1/status`, answered with `api.state.info` over version 0.17.0 and the `network` option (by default serving at `https://nearhost.lab.example.dev` with Let's Encrypt's certificates; `network: null` for a core that doesn't serve the network), and the `link` option over a link with mini that answers (without it, none), and `GET /api/v1/devices`, answered from `api.devices` (by default the session's device, seen now, and a Phone seen three days ago; the `devices` option replaces them). `DELETE /api/v1/devices/{name}` takes one out, or answers 404 `device.unknown`; unpairing the session's own device sets `api.signedOut`, so from then on every request is answered 401, as the core does once the device's credential is gone. Without networked mode both answer 409 `network.off`.
- **Push** (`push` option): without it the core is one from before notifications, whose push routes are 404. With it, `GET /api/v1/push` answers `api.push.info` (by default a networked core this device takes no pushes from), and subscribing, unsubscribing and saving settings change it. With `through` in it the core has joined another: it refuses a subscription without `anyway` (409 `notify.through-link`), and remembers one with it until it is turned off. `api.push.refuse` answers every push route instead, `api.push.test` is what a test push comes to, and `api.push.sent` records every write. The history is the `notifications` option (without it, 404 too): `GET /api/v1/notifications` answers `api.notifications`, marking as read changes it, and a test sends the envelopes itself. `keepPushes(page, pushes)` keeps pushes on the device as the service worker does, and `watchLeaving(page)` records each address outside the app that it goes to, instead of going there. `fakePush(page)` in `tests/fake-push.ts` stands in for the browser's side, its permission, prompt and subscription, which headless browsers don't have.
- **Documents** below `/d/` are answered from `api.documents`, by path without the query: `{ markdown, title }` is wrapped in the core's Markdown page (a home link and the body in `<article>`), `{ html }` is served as it is. As the core does, `?theme=paper` or `?theme=app` (with `&scheme=light|dark`) marks `<html>` with `data-nh-theme` (and `data-nh-scheme`) and inlines `static/documents.css`, and each answer carries the core's policy for it (an as-written HTML document's lets its scripts run, as the core's does, so the reader's sandbox is what stops them). `api.documentRequests` records each `/d/` request with its query. `tests/fixtures.ts` has `trees` (Codex's HTML spec on build-box, Claude Code's two Markdown documents on this machine), `checkoutPlan` (a Markdown body with code, a table, a task list and an image) and `scriptedDocument` (an HTML document whose script would say if it ran).
- **Media**: a file of a collection in `api.state.media`, at `/d/<id>/<n>/<name>`, is answered from the small files in `tests/media/` (one of the same type stands in for a name that isn't there), with byte ranges, `HEAD` and 416 as the core gives them. `api.mediaStatus['/d/C1/2/hero-stack.jpg'] = 404` answers one with a status instead. `api.documentRequests` records these requests too. `heroes` in `tests/fixtures.ts` is a collection of four images, a video and a sound.
- **Setup** (`setup` option, `tests/fake-setup.ts`): an in-memory core that answers every setup route in the schema (`/v1/setup/*`, `POST /v1/servers`, `PUT`/`DELETE /v1/servers/{name}`, `POST /v1/projects`, `PUT`/`DELETE /v1/projects/{name}`) as the core's `internal/setup` does. It takes `servers` and `projects` (saved in the config, besides `local`), `sshHosts` (the SSH config's hosts; those a server uses are left out), `folders` (the folders in each folder, by server and absolute path; `''` is a remote home), `homes` (each server's home folder, which its home listing answers with, and `~/` means, in listings and detect), `draft(server, path)` (what detecting a folder finds, merged over a plain web project; a folder outside the home folder on `local` is 403 `setup.folder-outside-home`, as listing it is; `needsApproval` makes a save without the item's `key` in `approve` answer 409 `setup.needs-approval`), `hostKeys` (by SSH host, merged over an unknown key; `{ known: 'changed' }` or `{ direct: false }` for the harder cases), `key` (the core machine's key, or `null` for none), `password` (the one that works) with `needsPassword` (hosts that refuse the key until a password installs it), and `overrides` (`'METHOD /api/v1/...'` handlers that answer over it, like `api.on`). Three refused passwords for an account answer 429 `ssh.password-attempts` with `Retry-After: 30`. A save updates `api.state` and sends a `config` envelope. `api.setup` holds the servers, projects, trusted host keys and installed keys now. The password sent to `install-key` is replaced with `"•"` in `api.requests`, so no test output shows it. `tests/setup-fake.spec.ts` checks the fake itself.
- **The event stream** is a stand-in `EventSource` an init script puts on the page before the app loads. It opens on its own unless the test passes `open: false` (then `await api.open()`); `api.send(envelope(6, { kind: 'config' }))`, `api.heartbeat()` and `api.drop()` drive it from the test. `api.send` moves `api.state.seq` up to the envelopes it sends (a reset sets it), as the core's state seq follows its stream, so a state the app reads afterwards never leaves a gap behind it.

```ts
import { envelope, fakeApi } from './fake-api.js';

test('a project starts', async ({ page }) => {
  const api = await fakeApi(page, { state: { projects: { shop } } }); // shop: a stopped ProjectStatus
  api.on('POST /api/v1/projects/shop/start', () => ({ status: 204 }));
  await page.goto('/');
  // ...
  await api.send(
    envelope(2, {
      event: { Time: '', Project: 'shop', Server: '', State: 'running', Message: 'state: running' },
    }),
  );
});
```

The states and sessions come from the same builders as the unit tests' (`src/lib/api/testing.ts`); `fakeApi` copies the state it is given, so a test that changes `api.state` never changes a shared fixture. `tests/fixtures.ts` has the canvas's projects (`canvas`: storefront with three routes, docs-site and a stopped admin on leto; api and a starting worker on the server build-box), and `serveSites(page, { hang })` answers the projects' own addresses (`https://*.lab.example.dev`) in the preview's frame with a small page, except the hosts in `hang`, which never answer. `requests` builds what waits for the user as the core's state lists it: `requests.proposal(id)`, `requests.pass(id)`, `requests.doc(id)` and `requests.media(id)` (each takes fields to change) and `requests.change`, a project's pending `.nearhostrc` change; a test ends a request as the core does by taking it out of `api.state.approvals` and sending `envelope(n, { kind: 'ended', id })`, and holds an answer open by giving `api.on` a handler that resolves later. The preview's 8 s load timeout is driven with Playwright's clock (`page.clock.install()`, then `page.clock.fastForward(8_000)` once the frame is there). Journeys run at the canvas's three sizes (`tests/sizes.ts`) in both colour schemes. Locally, run Chromium with `npx playwright test --project=chromium --workers=2`; WebKit runs on a Mac.

### Offline and the service worker

The build has a service worker, `service-worker.js` (from `src/service-worker/`, type checked against its own `tsconfig.json`, as SvelteKit asks), which SvelteKit registers for the whole app. The core serves it from the page host with the rest of the build, and the release test fails without it. It keeps the app's shell and nothing else:

- **Precached:** `index.html`, the build's files (`immutable` from `$app/manifest`) and the static ones (`assets`), in the cache `nearhost-app-<version>` (`version` from `$app/env`).
- **Navigations** go to the network first, so the core always serves the app it has now. When the network gives no answer, or none within 4 s (a VPN with no route swallows requests rather than failing them), the cached `index.html` is served, and the app shows the offline view. A tap on a pushed notification that goes on to its link (`/notifications?…&go`) gets the cached one at once: the link may be another machine's, while this one is down. So it opens the build that is cached, though the core may have a newer one; the update bar offers that, as in any page that was open.
- **Never touched:** the API (`/api`), the files agents show (`/d/`), pairing (`/pair`, `/pair.js`), `/auth`, `/profile.mobileconfig`, `/.well-known/`, `/.nearhost/`, the page key's `/?k=`, other origins (the projects' sites) and anything but a GET. These go to the network as if there were no worker, so nothing the core says is ever served from a cache. `src/lib/offline/requests.ts` decides which request is whose, and its unit tests hold the list.
- **Updates:** a new build is a new worker with a new cache. It doesn't skip waiting: a page that is open keeps the worker and cache it loaded with, so its route chunks still load offline after the core was updated, and a reload, network first, already gets the new app. The new worker takes over once no page uses the old one, and only then deletes the old caches. Its first install claims the open page.
- **A new version, offered:** so an installed app needn't be closed for a release (on iOS, swiped away), a page whose worker has a newer one waiting shows a bar below the header, "A new version of Nearhost is ready.", with Reload and Not now (which hides it for the session, kept in `sessionStorage` under `nearhost.updateDismissed`). Reload posts `{ type: 'skip-waiting' }` to the waiting worker, which skips waiting, and the page reloads once on the controller changing, only when it asked: the first install's claim and the takeover from the old page's `/sw.js` reload nothing, and under the old page's worker no bar shows. Another tab's Reload moves this page's worker to the new build too, under a page still running the old one: a hidden tab reloads at once, and a visible one, which may hold what someone typed, says "Nearhost was updated in another tab." with Reload. The bar sits in an always-present `role="status"` region, so screen readers announce it. The app also checks for a release (`registration.update()`) each time it becomes visible again, at most every 5 minutes. `src/lib/offline/update.ts` decides, and its unit tests cover it. Builds from before the bar have no bar, so moving from one of them to the first build with it still needs the app closed once.

The offline view (`src/lib/shell/Offline.svelte`, the canvas's Offline screen) takes the place of every route when the core can't be reached: at once when the core hasn't answered since the app loaded (a shell from the cache, or a core that is down), and after 10 s of a lost connection otherwise, while the screen says how old it is. It stays while Try again connects, and goes once the connection is live. So that a shell from the cache can still name the machine and say when it last answered, the app keeps both in `localStorage` under `nearhost.lastAnswered` (`{ "machine", "at" }`), written at most once a minute.

`tests/offline.spec.ts` checks it in a real browser: it waits for the worker to activate, then takes the network away with `context.setOffline(true)` and makes every `/api` request fail (a route added after `fakeApi`, which wins), since Playwright's route mocks would otherwise still answer. Every other spec runs with the worker blocked (`serviceWorkers: 'block'` in `playwright.config.ts`): Playwright's WebKit doesn't hand the requests of a page a worker controls to the route mocks, even those the worker leaves to the network, so the fake core would be bypassed. Chromium does hand them over, so the `chromium-sw` project runs the specs its `testMatch` lists (approvals, files, the viewer, pairing, links from outside and others) with the worker in charge: their `test` comes from `tests/test.ts`, which, under that project, loads the app once in the test's context and waits for the worker to activate, then after the test checks that every app page left open was controlled by it (a test that ends outside the app, on a document or another origin, says so with `outsideTheApp(why)`). For the same reason, the two offline tests that follow the fake core under the worker run in Chromium only; registration, the offline shell and what the cache holds run in both. The new-version tests get a next build (this build's worker with a line more) from a small server of their own, as Chromium also asks for the worker by itself, past Playwright's routes, and they check for it with `registration.update()`, as the app does. Two pages in one context stand in for two tabs; headless Chromium shows every page, so the hidden-tab test overrides `document.visibilityState`. That there's no bar on a first install runs in both.

### Developing against a running core

The app calls the core's API at `/api` on its own origin. The dev server proxies `/api` to a core when `NEARHOST_CORE` names the core's page. Two things stand in the way of a browser on the dev server, and the proxy handles both:

- **The page cookie.** The core lets the API in with its page cookie, `__Host-nearhost`, which is Secure and host-only at `nearhost.localhost`. A browser on `http://localhost:5173` never has it. With `NEARHOST_PAGE_SECRET_FILE` set to the core's `page-secret` file, the proxy adds the cookie to every `/api` request. Without it, the app shows "Not paired", which is how you check that screen.
- **The origin.** The core takes a write only when `Origin` is exactly its page's own, so the proxy sends the core's origin in place of the dev server's.

Run a scratch core, so your own Nearhost and its config are untouched. From a checkout of [nearhost/nearhost](https://github.com/nearhost/nearhost):

```sh
go build -o ~/.nht/nearhost-dev ./cmd/nearhost
mkdir -p ~/.nht/nh-dev/{home,config,data,state}
HOME=~/.nht/nh-dev/home XDG_CONFIG_HOME=~/.nht/nh-dev/config \
  XDG_DATA_HOME=~/.nht/nh-dev/data XDG_STATE_HOME=~/.nht/nh-dev/state \
  ~/.nht/nearhost-dev daemon --no-hosts --https-port 9443 --http-port 9080 --web-port 9444
```

The core keeps its page secret in `~/.nht/nh-dev/data/nearhost/page-secret` and logs to `~/.nht/nh-dev/config/nearhost/core.log`. Then, in this repository:

```sh
NEARHOST_CORE=https://nearhost.localhost:9444 \
NEARHOST_PAGE_SECRET_FILE=~/.nht/nh-dev/data/nearhost/page-secret \
  npm run dev
```

and open `http://localhost:5173`. The header shows the machine and "Live". Stop the core and it shows "Can't reach this machine", and "Live" again soon after the core is back. To check from a terminal:

```sh
curl http://localhost:5173/api/v1/session          # 200, with the csrf token
curl http://localhost:5173/api/v1/state            # 200, the state and its seq
curl -N 'http://localhost:5173/api/v1/events?after=0'   # the stream, one data: line per envelope
```

The proxy signs in anyone who can reach the dev server, so keep it on `localhost` (no `--host`) and use it only with a scratch core. The proxy does not verify the scratch core's certificate, which comes from its own local CA.

## Releases and the Go module

This repository is also the Go module `github.com/nearhost/pwa`. `package pwa` has `FS() fs.FS` (the built app), `Built() bool` (true when `dist/index.html` is present) and `const Version`. On `main` `dist/` holds only `.gitkeep`, so `Built()` is false and `Version` is `"dev"`.

Releases and betas need no tags pushed by hand; [release-please](https://github.com/googleapis/release-please) makes them from the conventional commits on `main`:

- **A release.** release-please keeps a release PR open on `main` that bumps `package.json`, `package-lock.json` and `.release-please-manifest.json` and writes `CHANGELOG.md`. Merge it to release that version, X.Y.Z: release-please tags the merge commit `build/vX.Y.Z` and publishes its GitHub release.
- **A beta.** Every push to the release PR's branch (`release-please--branches--main--components--build`) publishes the next beta of its version, X.Y.Z-beta.N, as the GitHub prerelease `build/vX.Y.Z-beta.N` (the `beta` workflow). Running `beta` by hand on that branch publishes another.

Each published release of a `build/v` tag starts the `release` workflow, which:

1. checks the tag out, runs `npm ci && npm run build`, writes `version.go` and runs `go test -tags release`,
2. commits `dist/` and `version.go` as "release vVERSION" on a detached HEAD (it is not on `main`),
3. pushes only the tag `vVERSION`, which is the Go module version, and
4. adds `go get github.com/nearhost/pwa@vVERSION` to the release's notes.

A beta's module version, `vX.Y.Z-beta.N`, is a Go prerelease: `go get github.com/nearhost/pwa@latest` passes over it, so the core takes a beta only by naming it. The beta's GitHub release stays a prerelease.

Run the `release` workflow by hand (Actions, release) with a `build/v` tag and `dry_run` on to build and test without pushing a tag; with `dry_run` off it releases a tag whose GitHub release exists, when the run the release started failed. Locally, `scripts/release.sh VERSION --dry-run` (X.Y.Z or X.Y.Z-beta.N) in a clean clone does the same, prints the commit and tag it would push, then deletes the tag and returns to where it started. Without `--dry-run` the script refuses unless `build/vVERSION` exists, HEAD is that tag's commit, and that commit is on `origin/main` (a release) or on the release PR's branch (a beta), so a GitHub release made by hand on another commit publishes nothing. If `vVERSION` is already on the release commit built from that tag, as when a rerun follows a failed notes step, it says so and exits without building. `scripts/release_test.sh` checks these guards, and `.github/scripts/beta-version_test.sh` the beta numbering; CI runs both.

### One-time setup

release-please and `beta` act with the token of the CI GitHub App the core repository uses (nearhost-ci), because a release or PR made with the workflows' own `GITHUB_TOKEN` starts no other workflow. The app must be installed on this repository with read and write access to contents and pull requests, and the repository (or the organisation) needs:

- the variable `NH_APP_CLIENT_ID`, the app's client ID, and
- the secret `NH_APP_PRIVATE_KEY`, a private key of the app.

The core picks a release up with `go get github.com/nearhost/pwa@vX.Y.Z` and serves `pwa.FS()` when `pwa.Built()` is true.

## Security

Security scanning is provided by [Snyk](https://snyk.io/) through its open source programme.

## License

MIT
