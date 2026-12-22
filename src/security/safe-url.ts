import { isIP } from 'node:net';

import { ValidationException } from '../validation/validation-exception.js';

export type UrlSafetyReason = 'invalid_url' | 'blocked_scheme' | 'blocked_host';

export interface UrlSafetyResult {
  readonly safe: boolean;
  readonly reason?: UrlSafetyReason;
}

export interface SafeUrlOptions {
  /** Permitted URL schemes (without `:`). Default `['http', 'https']`. */
  readonly allowedSchemes?: readonly string[];
}

export interface SafeUrlAsyncOptions extends SafeUrlOptions {
  /**
   * Resolve a hostname to its IP addresses for DNS-rebinding protection. If any
   * resolved address is private, the URL is rejected. Typically wraps
   * `dns/promises` `lookup`/`resolve`.
   */
  readonly resolve?: (host: string) => Promise<readonly string[]>;
}

const DEFAULT_SCHEMES = ['http', 'https'] as const;

function ipv4FromOctets(...octets: number[]): boolean {
  return octets.every((o) => Number.isInteger(o) && o >= 0 && o <= 255);
}

/** Normalise an IPv4 literal in dotted / decimal / hex notation to dotted form. */
export function normaliseIpv4(host: string): string | null {
  if (isIP(host) === 4) {
    return host;
  }
  let value: number | null = null;
  if (/^[0-9]+$/.test(host)) {
    value = Number(host);
  } else if (/^0x[0-9a-f]+$/i.test(host)) {
    value = Number.parseInt(host.slice(2), 16);
  }
  if (value === null || !Number.isInteger(value) || value < 0 || value > 0xff_ff_ff_ff) {
    return null;
  }
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || !ipv4FromOctets(...parts)) {
    return false;
  }
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 127 || a === 10) return true; // "this network", loopback, RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 169 && b === 254) return true; // link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 shared address space (CGNAT)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

/** Expand an IPv6 literal (optionally with a trailing dotted IPv4) to eight 16-bit groups. */
function ipv6Groups(raw: string): number[] | null {
  let ip = raw.toLowerCase();
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) {
    const octets = (dotted[2] as string).split('.').map((o) => Number(o));
    if (!ipv4FromOctets(...octets)) return null;
    const [o1, o2, o3, o4] = octets as [number, number, number, number];
    ip = `${dotted[1] as string}${((o1 << 8) | o2).toString(16)}:${((o3 << 8) | o4).toString(16)}`;
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
    return groups.map((g) => Number.parseInt(g, 16));
  };
  const head = parse(halves[0] as string);
  const tail = halves.length === 2 ? parse(halves[1] as string) : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

function ipv4FromGroups(high: number, low: number): string {
  return [(high >> 8) & 255, high & 255, (low >> 8) & 255, low & 255].join('.');
}

function isPrivateIpv6(raw: string): boolean {
  const g = ipv6Groups(raw);
  if (g === null) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const firstSixZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (firstSixZero) {
    // ::, ::1 and deprecated IPv4-compatible ::a.b.c.d (treated like the embedded IPv4)
    if (g6 === 0 && (g7 === 0 || g7 === 1)) return true;
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7)); // IPv4-mapped ::ffff:a.b.c.d
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7)); // IPv4-translated ::ffff:0:a.b.c.d (SIIT)
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7)); // NAT64 well-known prefix 64:ff9b::/96
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 1) return true; // 64:ff9b:1::/48 local-use NAT64
  if (g0 === 0x2001 && g1 === 0) return true; // 2001::/32 Teredo (embeds an obfuscated IPv4)
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard
  if (g0 === 0x2002) return isPrivateIpv4(ipv4FromGroups(g1, g2)); // 6to4 2002::/16
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0xdb8) return true; // 2001:db8::/32 documentation
  return false;
}

/**
 * True when `ip` (IPv4 or IPv6 literal, including legacy IPv4 forms such as `0177.0.0.1` or
 * `127.1`) is not a public unicast address: loopback, private,
 * link-local, unspecified, shared (CGNAT), multicast or reserved — including IPv4 embedded in
 * IPv6 (mapped, compatible, NAT64 and 6to4 forms).
 */
export function isPrivateIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  const v4 = normaliseIpv4(ip) ?? canonicalIpv4(ip);
  return v4 !== null ? isPrivateIpv4(v4) : false;
}

/** Canonical dotted IPv4 for legacy forms the URL parser accepts (octal, short `127.1`), else null. */
function canonicalIpv4(raw: string): string | null {
  if (!/^[0-9a-fx.]+$/i.test(raw)) return null;
  try {
    const host = new URL(`http://${raw}/`).hostname;
    return isIP(host) === 4 ? host : null;
  } catch {
    return null;
  }
}

function isBlockedHost(host: string): boolean {
  // A trailing dot (`localhost.`) is the same name in DNS; URL parsing keeps it.
  const lower = host.toLowerCase().replace(/\.+$/, '');
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    return true;
  }
  const ip = normaliseIpv4(lower);
  if (ip !== null) {
    return isPrivateIpv4(ip);
  }
  if (isIP(lower) === 6) {
    return isPrivateIpv6(lower);
  }
  return false;
}

/**
 * Structurally check whether `url` is safe to fetch server-side (SSRF guard).
 *
 * Rejects: unparseable URLs, schemes outside `allowedSchemes` (default
 * http/https), `localhost`/`*.localhost`, and private/loopback/link-local IP
 * **literals** — including decimal/hex-obfuscated IPv4 and IPv6 forms.
 *
 * This does **not** resolve DNS; a public hostname that resolves to a private
 * address still passes. Use {@link checkUrlSafetyAsync} with a `resolve` hook
 * for DNS-rebinding protection.
 */
export function checkUrlSafety(url: string, options: SafeUrlOptions = {}): UrlSafetyResult {
  const allowed = options.allowedSchemes ?? DEFAULT_SCHEMES;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { safe: false, reason: 'invalid_url' };
  }

  const scheme = parsed.protocol.replace(/:$/, '');
  if (!allowed.includes(scheme)) {
    return { safe: false, reason: 'blocked_scheme' };
  }

  // URL.hostname keeps brackets for IPv6 literals; strip them.
  const host = parsed.hostname.replace(/^\[/, '').replace(/\]$/, '');
  if (host === '' || isBlockedHost(host)) {
    return { safe: false, reason: 'blocked_host' };
  }

  return { safe: true };
}

/**
 * Like {@link checkUrlSafety}, but additionally resolves the hostname (when a
 * `resolve` hook is supplied) and rejects the URL if any resolved address is
 * private — closing the DNS-rebinding gap.
 */
export async function checkUrlSafetyAsync(
  url: string,
  options: SafeUrlAsyncOptions = {},
): Promise<UrlSafetyResult> {
  const structural = checkUrlSafety(url, options);
  if (!structural.safe || options.resolve === undefined) {
    return structural;
  }

  const host = new URL(url).hostname.replace(/^\[/, '').replace(/\]$/, '');
  if (isIP(host) !== 0 || normaliseIpv4(host) !== null) {
    return structural; // already an IP literal — nothing to resolve
  }

  const addresses = await options.resolve(host);
  if (addresses.some((ip) => isPrivateIp(ip))) {
    return { safe: false, reason: 'blocked_host' };
  }
  return { safe: true };
}

/** Throw `ValidationException` (→ 422) when `url` is not SSRF-safe. */
export function assertSafeUrl(url: string, options: SafeUrlOptions = {}, field = 'url'): void {
  const result = checkUrlSafety(url, options);
  if (!result.safe) {
    throw ValidationException.single(
      field,
      `${field} is not an allowed URL`,
      result.reason ?? 'invalid_url',
    );
  }
}
