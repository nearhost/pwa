import { describe, expect, it } from 'vitest';
import { isAppPath, isSafeLink, linkHost, safariLink, wayOut, withoutGo } from './links.js';

describe('isAppPath', () => {
  it.each([
    '/',
    '/approve/a1',
    '/notifications?open=a',
    '/d/a//b',
    '/a?u=https://example.com',
    // The two format characters the core keeps, and the text of other scripts.
    '/a\u200Cb\u200Dc',
    '/caf\u00E9\u00A0\u{1F600}',
  ])('takes %s', (link) => expect(isAppPath(link)).toBe(true));

  it.each([
    '',
    'approve/a1',
    '//evil.dev',
    '/\\evil.dev',
    '/a\\b',
    '/\t/evil.dev',
    '/\n/evil.dev',
    'https://example.com',
    'javascript:alert(1)',
    ' /approve',
    '/a\u202Eb',
    '/a\u200Bb',
    '/a\u2028b',
    '/a\uE000b',
    '/a\uFFFFb',
    '/a\uD800b',
  ])('refuses %j', (link) => expect(isAppPath(link)).toBe(false));
});

describe('safariLink', () => {
  it.each([
    ['https://a', 'x-safari-https://a'],
    ['http://a', 'x-safari-http://a'],
    ['https://example.com:8443/a?b=1#c', 'x-safari-https://example.com:8443/a?b=1#c'],
    ['HTTPS://Example.com/A', 'x-safari-https://Example.com/A'],
    ['https://xn--gthub-2of.com', 'x-safari-https://xn--gthub-2of.com'],
    ['https://a.dev/caf\u00E9\u200D', 'x-safari-https://a.dev/caf\u00E9\u200D'],
    ['https://a.dev/@b?q=100%', 'x-safari-https://a.dev/@b?q=100%'],
    ['https://[::1]:8443/a', 'x-safari-https://[::1]:8443/a'],
  ])('turns %s into %s', (link, safari) => expect(safariLink(link)).toBe(safari));

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    'x-safari-https://example.com',
    '//evil.dev',
    '/approve/a1',
    'https:evil.dev',
    'https://',
    'https://user@example.com',
    'https://example.com\\@evil.dev',
    ' https://example.com',
    '',
    // A look-alike host, as it is and percent-encoded.
    'https://g\u0456thub.com',
    'https://g%D1%96thub.com',
    // The core takes no escape in a host.
    'https://ex%41mple.com',
    'https://@a.dev',
    'https://:@a.dev',
    'https:///evil.dev',
    'https://:443/a',
    'https://a.dev ',
    'https://a.dev/\u202Egpj.exe',
    'https://a.dev/\u200B',
    'https://a.dev/100%',
    'https://a.dev/#%zz',
    'https://a{b}.dev',
    'https://a}.dev',
    'https://a`b.dev',
    'https://a.dev/#a\nb',
  ])('gives nothing for %j', (link) => expect(safariLink(link)).toBeUndefined());
});

describe('withoutGo', () => {
  it.each([
    ['/notifications?open=B&go', '/notifications?open=B'],
    ['/notifications?go&open=B&go=1&%67o', '/notifications?open=B'],
    ['/notifications/?open=B&go=1', '/notifications?open=B'],
    ['/%6eotifications?open=B&go', '/notifications?open=B'],
    ['/a/../notifications?open=B&go#x', '/notifications?open=B#x'],
    ['/notifications?go', '/notifications'],
    // Never an address of another site's.
    ['/.//notifications?open=B&go', '/notifications?open=B'],
  ])('turns %s into %s', (link, safe) => expect(withoutGo(link)).toBe(safe));

  it.each([
    '/notifications?open=B',
    '/approve/a1?go',
    '/notifications/more?go',
    '/%zz?go',
    '/?go#/notifications',
  ])('leaves %s as it is', (link) => expect(withoutGo(link)).toBe(link));
});

describe('wayOut', () => {
  it('is through Safari’s scheme, or the link itself', () => {
    expect(wayOut('https://a.dev/b', 'safari')).toBe('x-safari-https://a.dev/b');
    expect(wayOut('https://a.dev/b', 'direct')).toBe('https://a.dev/b');
  });

  it.each([undefined, '', '/approve/a1', 'javascript:alert(1)', 'https://user@a.dev'])(
    'is none for %j',
    (link) => {
      expect(wayOut(link, 'safari')).toBeUndefined();
      expect(wayOut(link, 'direct')).toBeUndefined();
    },
  );
});

describe('linkHost and isSafeLink', () => {
  it('refuses a long link with a line break after # without going over it again and again', () => {
    const link = `https://a.dev/${'a'.repeat(100_000)}#\n`;
    const before = performance.now();
    expect(linkHost(link)).toBeUndefined();
    expect(performance.now() - before).toBeLessThan(500);
  });

  it('names the host of an external link only', () => {
    expect(linkHost('https://example.com:8443/a')).toBe('example.com:8443');
    expect(linkHost('/approve/a1')).toBeUndefined();
  });

  it('takes app paths and external links, and nothing else', () => {
    expect(isSafeLink('/approve/a1')).toBe(true);
    expect(isSafeLink('https://example.com')).toBe(true);
    expect(isSafeLink('//evil.dev')).toBe(false);
    expect(isSafeLink('javascript:alert(1)')).toBe(false);
  });
});
