import { BlockList, isIP } from 'node:net';

// Fastify's `trustProxy` option, from the environment.
//
// TRUST_PROXY is a comma-separated list of the reverse proxies allowed to set
// X-Forwarded-For: IPs, CIDR ranges, or the proxy-addr presets below. Unset
// or blank trusts no proxy, so request.ip is the socket address.
//
// Hop counts and `true` are refused: they trust X-Forwarded-For from any
// peer, so a client reaching the server directly could forge its IP and get
// around per-IP rate limits (the installed fastify, 5.12.8, ignores a hop
// count for that reason; see its docs, Server.md `trustProxy`).
//
// The range checks below are typo guards, not a guarantee: they refuse a
// single entry that trusts every client (0.0.0.0/0, ::/0, ::ffff:0:0/96),
// but entries are trusted as written, so a list whose ranges together cover
// everything (0.0.0.0/1,128.0.0.0/1) trusts everyone. Keep the list to the
// proxies themselves.

const PRESETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isValidEntry(entry: string): boolean {
  if (PRESETS.has(entry)) return true;
  const slash = entry.indexOf('/');
  if (slash === -1) return isIP(entry) !== 0;
  const version = isIP(entry.slice(0, slash));
  const prefix = entry.slice(slash + 1);
  if (version === 0 || !/^\d{1,3}$/.test(prefix)) return false;
  // A /0 range would trust every peer, the same hole as `true`.
  return Number(prefix) >= 1 && Number(prefix) <= (version === 4 ? 32 : 128);
}

// @fastify/proxy-addr turns an IPv4-mapped range (base in ::ffff:0:0/96)
// into an IPv4 one by dropping 96 bits of prefix: ::ffff:0:0/96 becomes
// 0.0.0.0/0 and trusts every IPv4 client, and a mapped range shorter than
// /96 matches no client at all. Plain IPv6 ranges never match IPv4 clients.
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

function mappedRangeProblem(entry: string): string | null {
  const slash = entry.indexOf('/');
  if (slash === -1) return null;
  const base = entry.slice(0, slash);
  if (isIP(base) !== 6 || !IPV4_MAPPED.check(base, 'ipv6')) return null;
  const prefix = Number(entry.slice(slash + 1));
  if (prefix === 96) return 'is 0.0.0.0/0 written as IPv6, so it would trust every IPv4 client';
  if (prefix < 96) return 'is an IPv4-mapped range shorter than /96, which matches no client (use /97 or longer)';
  return null;
}

// Behind a reverse proxy with TRUST_PROXY unset, every request carries the
// proxy's IP, so all clients share one rate-limit bucket (a venue full of
// players gets 429s). It fails safe, so this is a warning, not an error.
export function trustProxyWarning(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV !== 'production' || env.TRUST_PROXY?.trim()) return null;
  return 'TRUST_PROXY is unset: X-Forwarded-For is ignored and request.ip is the socket address. ' +
    'Behind a reverse proxy, list every proxy hop in TRUST_PROXY or all clients share one rate limit.';
}

export function resolveTrustProxy(env: Record<string, string | undefined>): false | string[] {
  if (env.TRUST_PROXY_HOPS !== undefined) {
    throw new Error(
      'TRUST_PROXY_HOPS is no longer supported: list the trusted reverse proxies in TRUST_PROXY ' +
        '(IPs, CIDR ranges or loopback/linklocal/uniquelocal), or leave it unset to trust none',
    );
  }
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return false;
  const entries = raw.split(',').map((e) => e.trim());
  for (const entry of entries) {
    if (!isValidEntry(entry)) {
      throw new Error(
        `TRUST_PROXY: "${entry}" is not an IP, a CIDR range with a /1 or longer prefix ` +
          '(netmask notation is not accepted), or loopback/linklocal/uniquelocal',
      );
    }
    const problem = mappedRangeProblem(entry);
    if (problem) throw new Error(`TRUST_PROXY: "${entry}" ${problem}`);
  }
  return entries;
}
