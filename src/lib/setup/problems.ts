// Which form field a problem is about, so the form can show it beside the field.
import type { Problem } from '#lib/api/types.js';

/**
 * The field a problem concerns, or undefined when it is about the form as a whole. A not-found
 * names a field only for the request that listed a folder, which says so with `request`.
 *
 * `setup.name-taken` answers for a project's name and its alias alike and its `data` does not say
 * which (the core's names route does, by member); a client that knows may say so in `data.field`.
 */
export function fieldOf(problem: Problem, request?: 'folder'): string | undefined {
  switch (problem.code as string | undefined) {
    case 'setup.name-taken':
      return problem.data?.field === 'alias' ? 'alias' : 'name';
    case 'setup.host-clash':
    case 'setup.port-clash':
      return 'routes';
    case 'setup.folder-outside-home':
    case 'setup.folder-unreadable':
      return 'path';
    case 'control.not-found':
      return request === 'folder' ? 'path' : undefined;
    case 'ssh.password-refused':
      return 'password';
    default:
      return undefined;
  }
}
