// The pages that no banner is shown on: those where the person decides something. A banner's text
// is its sender's, and it would lie over what they decide by, or move the buttons they answer with.
// A notification that comes meanwhile is pushed instead, and what was opened is told once they have
// answered, or leave. A new page to approve something on goes here; a new setup form is here once
// it is one of the setup routes.
import { setupRoutes } from '#lib/setup/routes.js';

const quiet = ['/approve/[id]', '/change/[name]', ...setupRoutes].map(
  (id) => new RegExp(`^${id.replace(/\[\w+\]/g, '[^/]+')}$`),
);

/** Whether the page at address, a path with or without its query, is one of them. */
export function isQuietPage(address: string): boolean {
  const [path] = address.split('?');
  return quiet.some((page) => page.test(path));
}
