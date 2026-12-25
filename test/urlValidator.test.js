import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isBlockedIPv4,
  isBlockedIPv6,
  isBlockedHostname,
  normalizeAndValidateUrl,
  validateAndResolveUrl,
  UrlValidationError,
} from '../src/security/urlValidator.js';

describe('urlValidator — SSRF protection', () => {
  it('blocks private, loopback, link-local, CGNAT, and reserved IPv4 addresses', () => {
    const blocked = [
      '0.0.0.0',
      '10.0.0.1',
      '10.255.255.254',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.2.1',
      '192.168.0.1',
      '192.168.1.100',
      '198.18.0.1',
      '203.0.113.5',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIPv4(ip), true, `Expected IPv4 ${ip} to be blocked`);
    }
  });

  it('allows public IPv4 addresses', () => {
    const allowed = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.15.255.255', '172.32.0.1'];
    for (const ip of allowed) {
      assert.equal(isBlockedIPv4(ip), false, `Expected IPv4 ${ip} to be allowed`);
    }
  });

  it('blocks loopback, link-local, ULA, IPv4-mapped private, and scoped IPv6 addresses', () => {
    const blocked = [
      '::',
      '::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%eth0',
      'ff02::1',
      '2001:db8::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:192.168.1.1',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '2002:7f00:0001::1',
    ];
    for (const ip of blocked) {
      assert.equal(isBlockedIPv6(ip), true, `Expected IPv6 ${ip} to be blocked`);
    }
  });

  it('allows public IPv6 addresses', () => {
    assert.equal(isBlockedIPv6('2606:2800:220:1:248:1893:25c8:1946'), false);
    assert.equal(isBlockedIPv6('::ffff:93.184.216.34'), false);
  });

  it('blocks localhost, internal hostnames, single-label names, and numeric IPs', () => {
    const blockedHosts = [
      'localhost',
      'LOCALHOST.',
      'api.localhost',
      'printer.local',
      'metadata.google.internal',
      'service.internal',
      'intranet',
      '2130706433',
      '0x7f000001',
    ];
    for (const host of blockedHosts) {
      assert.equal(isBlockedHostname(host), true, `Expected hostname ${host} to be blocked`);
    }
  });

  it('rejects unsafe schemes, credentials, backslashes, and blocked ports', () => {
    const invalidUrls = [
      '',
      '   ',
      'file:///etc/passwd',
      'ftp://example.com',
      'javascript:alert(1)',
      'https://user:pass@example.com',
      'https://example.com:22',
      'https://example.com:6379',
      'http://127.0.0.1:3000',
      'http://[::1]:8080',
      'http://169.254.169.254/latest/meta-data/',
      'https://example.com\\@evil.com',
    ];
    for (const url of invalidUrls) {
      assert.throws(() => normalizeAndValidateUrl(url), UrlValidationError, `Expected ${url} to throw`);
    }
  });

  it('normalizes domain without scheme to https:// and strips hash fragments', () => {
    const parsed = normalizeAndValidateUrl('example.com/about#section');
    assert.equal(parsed.href, 'https://example.com/about');
  });

  it('blocks domain that resolves via DNS to a private IP', async () => {
    await assert.rejects(
      () =>
        validateAndResolveUrl('https://sneaky.example.com', {
          dnsLookup: async () => [{ address: '10.0.0.5', family: 4 }],
        }),
      (err) => err instanceof UrlValidationError && err.code === 'SSRF_BLOCKED'
    );
  });

  it('allows domain resolving only to public IPs', async () => {
    const result = await validateAndResolveUrl('https://example.com', {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    assert.equal(result.address, '93.184.216.34');
    assert.equal(result.family, 4);
  });
});
