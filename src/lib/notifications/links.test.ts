import { describe, expect, it } from 'vitest';
import { isAppPath, isSafeLink, linkHost, safariLink } from './links.js';

describe('isAppPath', () => {
  it.each(['/', '/approve/a1', '/notifications?open=a', '/d/a//b', '/a?u=https://example.com'])(
    'takes %s',
    (link) => expect(isAppPath(link)).toBe(true),
  );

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
  ])('refuses %j', (link) => expect(isAppPath(link)).toBe(false));
});

describe('safariLink', () => {
  it.each([
    ['https://a', 'x-safari-https://a'],
    ['http://a', 'x-safari-http://a'],
    ['https://example.com:8443/a?b=1#c', 'x-safari-https://example.com:8443/a?b=1#c'],
    ['HTTPS://Example.com/A', 'x-safari-https://Example.com/A'],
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
  ])('gives nothing for %j', (link) => expect(safariLink(link)).toBeUndefined());
});

describe('linkHost and isSafeLink', () => {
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
