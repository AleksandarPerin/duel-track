import { describe, it, expect } from 'vitest';
import { resolveTrustProxy, trustProxyWarning } from './trustProxy';

// Behind a reverse proxy with TRUST_PROXY unset, every request has the
// proxy's IP, so all players share one rate-limit bucket. Production warns.
describe('trustProxyWarning', () => {
  it('warns in production when no proxy is trusted', () => {
    expect(trustProxyWarning({ NODE_ENV: 'production' })).toMatch(/TRUST_PROXY/);
    expect(trustProxyWarning({ NODE_ENV: 'production', TRUST_PROXY: ' ' })).toMatch(/TRUST_PROXY/);
  });

  it('is silent when a proxy is trusted, or outside production', () => {
    expect(trustProxyWarning({ NODE_ENV: 'production', TRUST_PROXY: '10.0.0.1' })).toBeNull();
    expect(trustProxyWarning({ NODE_ENV: 'development' })).toBeNull();
    expect(trustProxyWarning({ NODE_ENV: 'test' })).toBeNull();
    expect(trustProxyWarning({})).toBeNull();
  });
});

// Fastify's `trustProxy` option, from the environment. Hop counts and `true`
// are refused because they trust X-Forwarded-For from any peer (fastify
// docs, Server.md `trustProxy`); proxies must be named by IP, CIDR or a
// proxy-addr preset.
describe('resolveTrustProxy', () => {
  it('trusts no proxy when TRUST_PROXY is unset or blank', () => {
    expect(resolveTrustProxy({})).toBe(false);
    expect(resolveTrustProxy({ TRUST_PROXY: '' })).toBe(false);
    expect(resolveTrustProxy({ TRUST_PROXY: '   ' })).toBe(false);
  });

  it('returns the listed IPs, CIDR ranges and presets, trimmed', () => {
    expect(resolveTrustProxy({ TRUST_PROXY: ' 10.0.0.1, 172.16.0.0/12 ,::1, fd00::/8,loopback,uniquelocal' }))
      .toEqual(['10.0.0.1', '172.16.0.0/12', '::1', 'fd00::/8', 'loopback', 'uniquelocal']);
  });

  // A /0 range trusts every peer (the same hole as `true`); proxy-addr itself
  // also rejects it, but with an error that does not name TRUST_PROXY.
  it.each(['true', '1', '2', 'false', 'not-an-ip', '10.0.0.0/33', '::1/129', '10.0.0.1/', '10.0.0.1/abc', '999.0.0.1',
    '0.0.0.0/0', '::/0', '10.0.0.0/255.0.0.0'])(
    'refuses %j',
    (value) => {
      expect(() => resolveTrustProxy({ TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
    },
  );

  // @fastify/proxy-addr (index.js, parseipNotation/trustMulti) turns an
  // IPv4-mapped range into an IPv4 one: ::ffff:0:0/96 becomes 0.0.0.0/0 and
  // trusts every IPv4 client; a mapped range shorter than /96 matches no
  // client at all. Checked against the installed proxy-addr 5.1.3.
  it.each(['::ffff:0:0/96', '::ffff:0.0.0.0/96'])('refuses %j, which trusts every IPv4 client', (value) => {
    expect(() => resolveTrustProxy({ TRUST_PROXY: value })).toThrow(/TRUST_PROXY.*every IPv4 client/);
  });

  it.each(['::ffff:0:0/1', '::ffff:0:0/95'])('refuses %j, an IPv4-mapped range that matches no client', (value) => {
    expect(() => resolveTrustProxy({ TRUST_PROXY: value })).toThrow(/TRUST_PROXY.*\/97 or longer/);
  });

  // Broad ranges are accepted on purpose: only single entries that trust
  // every client are refused (typo guard). ::ffff:0:0/97 trusts half of
  // IPv4 (0.0.0.0/1); ::/1 and ::/64 never match an IPv4 client.
  it('accepts narrower IPv4-mapped ranges and plain IPv6 ranges, however broad', () => {
    expect(resolveTrustProxy({ TRUST_PROXY: '::ffff:10.0.0.0/104,::ffff:10.0.0.1,::ffff:0:0/97,::/1,::/64' }))
      .toEqual(['::ffff:10.0.0.0/104', '::ffff:10.0.0.1', '::ffff:0:0/97', '::/1', '::/64']);
  });

  it('refuses an empty entry in the list', () => {
    expect(() => resolveTrustProxy({ TRUST_PROXY: '10.0.0.1,,10.0.0.2' })).toThrow(/TRUST_PROXY/);
  });

  it('refuses the removed TRUST_PROXY_HOPS so a deployment cannot silently change behaviour', () => {
    expect(() => resolveTrustProxy({ TRUST_PROXY_HOPS: '1' })).toThrow(/TRUST_PROXY_HOPS/);
    expect(() => resolveTrustProxy({ TRUST_PROXY_HOPS: '0' })).toThrow(/TRUST_PROXY_HOPS/);
  });
});
