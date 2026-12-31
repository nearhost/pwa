// Documents became Files. What still has an old address (a bookmark, a notification already on a
// device) is sent on for good; the redirect leaves the old one out of the history.
import { redirect } from '@sveltejs/kit';
import { redirectTarget } from '#lib/files/model.js';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params, url }) => {
  // The fragment is read from href: load's url doesn't give url.hash.
  redirect(308, redirectTarget(params.rest, url.search) + new URL(url.href).hash);
};
