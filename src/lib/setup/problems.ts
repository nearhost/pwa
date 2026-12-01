// Which form field a problem is about, so the form can show it beside the field, and the problem
// a failed request comes to.
import { ApiError } from '#lib/api/client.js';
import type { Problem } from '#lib/api/types.js';

const noAnswer: Problem = {
  error: 'No answer',
  title: 'No answer came back. Check the connection and try again.',
};

/** The problem a failed request was answered with, or one that says no answer came. */
export function problemOf(error: unknown): Problem {
  return error instanceof ApiError ? error.problem : noAnswer;
}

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
