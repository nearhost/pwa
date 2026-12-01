import { describe, expect, it } from 'vitest';
import { countdown } from '../wait.svelte.js';
import { account, afterAdd, deviceOf, keyTypeOf, makesKeyAt, needsCheck, portOf } from './model.js';

describe('deviceOf', () => {
  const ipad = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const ipados = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
  const android =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36';
  const tablet = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Safari/537.36';
  const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36';

  it('names an iPad, also one that says it is a Mac but has a touch screen', () => {
    expect(deviceOf(ipad, 5)).toBe('iPad');
    expect(deviceOf(ipados, 5)).toBe('iPad');
  });

  it('names a phone', () => {
    expect(deviceOf(iphone, 5)).toBe('phone');
    expect(deviceOf(android, 5)).toBe('phone');
  });

  it('calls anything else a device', () => {
    expect(deviceOf(ipados, 0)).toBe('device');
    expect(deviceOf(tablet, 5)).toBe('device');
    expect(deviceOf(linux, 0)).toBe('device');
    expect(deviceOf('', 0)).toBe('device');
  });
});

describe('countdown', () => {
  it('is minutes and two-digit seconds, rounded up, never below 0:00', () => {
    expect(countdown(30)).toBe('0:30');
    expect(countdown(65)).toBe('1:05');
    expect(countdown(600)).toBe('10:00');
    expect(countdown(0.2)).toBe('0:01');
    expect(countdown(-3)).toBe('0:00');
  });
});

describe('keyTypeOf', () => {
  it('drops ssh- and writes it as ssh does', () => {
    expect(keyTypeOf('ssh-ed25519')).toBe('ED25519');
    expect(keyTypeOf('ssh-rsa')).toBe('RSA');
    expect(keyTypeOf('ecdsa-sha2-nistp256')).toBe('ECDSA-SHA2-NISTP256');
    expect(keyTypeOf('')).toBe('');
  });
});

describe('account', () => {
  it('is user@host, or the host alone without a user', () => {
    expect(account('dev', 'build.lan')).toBe('dev@build.lan');
    expect(account('', 'build.lan')).toBe('build.lan');
  });
});

describe('portOf', () => {
  it('takes a whole number from 1 to 65535, or empty for 22', () => {
    expect(portOf('')).toBe('');
    expect(portOf(' 2222 ')).toBe(2222);
    expect(portOf('22')).toBe(22);
    expect(portOf('0')).toBeUndefined();
    expect(portOf('65536')).toBeUndefined();
    expect(portOf('22a')).toBeUndefined();
    expect(portOf('2.5')).toBeUndefined();
  });
});

describe('afterAdd', () => {
  it('goes to the server on the overview, or back to the project form', () => {
    expect(afterAdd('build-box', null)).toEqual({ path: '/', hash: '#machine-build-box' });
    expect(afterAdd('build-box', 'project')).toEqual({
      path: '/add/project',
      search: '?server=build-box',
    });
  });
});

describe('makesKeyAt', () => {
  it('compares with the path the core gave, else with ~/.ssh/id_ed25519 in any home', () => {
    expect(makesKeyAt('/home/ecs/.ssh/id_ed25519')).toBe(true);
    expect(makesKeyAt('~/.ssh/id_ed25519')).toBe(true);
    expect(makesKeyAt('/home/ecs/.ssh/id_rsa')).toBe(false);
    expect(makesKeyAt('')).toBe(false);
    expect(makesKeyAt('C:\\Users\\ecs\\.ssh\\id_ed25519')).toBe(true);
    expect(makesKeyAt('c:\\Users\\ecs\\.SSH\\id_ed25519')).toBe(true);
    expect(makesKeyAt('C:\\Users\\ecs\\.ssh\\id_rsa')).toBe(false);
    expect(makesKeyAt('/home/ecs/.ssh/id_ed25519', '/Users/ecs/.ssh/id_ed25519')).toBe(false);
    expect(makesKeyAt('/Users/ecs/.ssh/id_ed25519', '/Users/ecs/.ssh/id_ed25519')).toBe(true);
  });
});

describe('needsCheck', () => {
  it('checks every add, unless the connection to that place already signed in', () => {
    expect(needsCheck('add', undefined, 'dev@build.lan', false)).toBe(true);
    expect(needsCheck('add', undefined, 'dev@build.lan', true)).toBe(false);
  });

  it('checks an edit only when the SSH host moved', () => {
    expect(needsCheck('edit', 'dev@build.lan', 'dev@build.lan', false)).toBe(false);
    expect(needsCheck('edit', 'dev@build.lan', 'dev@other.lan', false)).toBe(true);
    expect(needsCheck('edit', 'dev@build.lan', 'dev@other.lan', true)).toBe(false);
  });
});
