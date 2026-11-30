import { describe, expect, it } from 'vitest';
import type { Problem } from '#lib/api/types.js';
import { fieldOf } from './problems.js';

function p(code: string, data?: Problem['data']): Problem {
  return { error: 'x', title: 'x', code: code as Problem['code'], data };
}

describe('fieldOf', () => {
  it('maps the problems that belong to a field', () => {
    expect(fieldOf(p('setup.name-taken'))).toBe('name');
    expect(fieldOf(p('setup.name-taken', { field: 'alias' }))).toBe('alias');
    expect(fieldOf(p('setup.host-clash'))).toBe('routes');
    expect(fieldOf(p('setup.port-clash'))).toBe('routes');
    expect(fieldOf(p('setup.folder-outside-home'))).toBe('path');
    expect(fieldOf(p('setup.folder-unreadable'))).toBe('path');
    expect(fieldOf(p('control.not-found'), 'folder')).toBe('path');
    expect(fieldOf(p('ssh.password-refused', { attemptsLeft: 2 }))).toBe('password');
  });

  it('does not place a not-found that is not about a folder', () => {
    expect(fieldOf(p('control.not-found'))).toBeUndefined();
  });

  it('has no field for anything else', () => {
    expect(fieldOf(p('ssh.unreachable'))).toBeUndefined();
    expect(fieldOf(p('made.up'))).toBeUndefined();
    expect(fieldOf({ error: 'x', title: 'x' })).toBeUndefined();
  });
});
