import { describe, expect, it } from 'vitest';
import { sshHostOf, splitSSHHost } from './ssh-host.js';

const cases: [string, Parameters<typeof sshHostOf>[0], string][] = [
  ['user and host', { user: 'dev', host: 'build.lan', port: 22 }, 'dev@build.lan'],
  ['no user', { user: '', host: 'build.lan', port: 22 }, 'build.lan'],
  ['another port', { user: 'dev', host: 'build.lan', port: 2222 }, 'ssh://dev@build.lan:2222'],
  ['IPv6 on another port', { user: '', host: '::1', port: 2222 }, 'ssh://[::1]:2222'],
  ['an empty port is 22', { user: 'dev', host: 'build.lan', port: '' }, 'dev@build.lan'],
  ['an alias', { alias: 'build-box', user: 'dev', host: 'build.lan', port: 2222 }, 'build-box'],
];

describe('sshHostOf', () => {
  it.each(cases)('%s', (_, form, want) => {
    expect(sshHostOf(form)).toBe(want);
  });
});

describe('splitSSHHost', () => {
  it('reverses what sshHostOf joins', () => {
    expect(splitSSHHost('dev@build.lan')).toEqual({ user: 'dev', host: 'build.lan', port: '' });
    expect(splitSSHHost('build.lan')).toEqual({ user: '', host: 'build.lan', port: '' });
    expect(splitSSHHost('ssh://dev@build.lan:2222')).toEqual({
      user: 'dev',
      host: 'build.lan',
      port: 2222,
    });
    expect(splitSSHHost('ssh://[::1]:2222')).toEqual({ user: '', host: '::1', port: 2222 });
  });

  it('takes a bare alias as a host', () => {
    expect(splitSSHHost('build-box')).toEqual({ host: 'build-box', user: '', port: '' });
  });

  it('takes a URI without a port, with a trailing slash, or with a port that is not a number', () => {
    expect(splitSSHHost('ssh://dev@build.lan/')).toEqual({
      user: 'dev',
      host: 'build.lan',
      port: '',
    });
    expect(splitSSHHost('ssh://[::1]')).toEqual({ user: '', host: '::1', port: '' });
    expect(splitSSHHost('ssh://build.lan:ssh')).toEqual({
      user: '',
      host: 'build.lan:ssh',
      port: '',
    });
  });

  it('keeps an explicit port 22 of a URI', () => {
    expect(splitSSHHost('ssh://build.lan:22').port).toBe(22);
  });
});
