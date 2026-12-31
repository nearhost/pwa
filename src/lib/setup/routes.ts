// The routes of the setup forms. They are full-screen: the shell shows no sections beside or
// below them, as in the canvas.
export const setupRoutes: ReadonlySet<string> = new Set([
  '/add/server',
  '/add/project',
  '/servers/[name]/edit',
  '/projects/[name]/edit',
]);

/** Whether routeId (SvelteKit's `page.route.id`) is a setup form. */
export function isSetupRoute(routeId: string | null | undefined): boolean {
  return !!routeId && setupRoutes.has(routeId);
}
