import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

const IPV4_BLOCKED_CIDRS = [
  ['0.0.0.0', 8],       // Current network / unspecified
  ['10.0.0.0', 8],      // RFC 1918 private
  ['100.64.0.0', 10],   // Carrier-grade NAT (RFC 6598)
  ['127.0.0.0', 8],     // Loopback
  ['169.254.0.0', 16],  // Link-local & cloud metadata
  ['172.16.0.0', 12],   // RFC 1918 private
  ['192.0.0.0', 24],    // IETF protocol assignments
  ['192.0.2.0', 24],    // TEST-NET-1
  ['192.168.0.0', 16],  // RFC 1918 private
  ['198.18.0.0', 15],   // Benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24],  // TEST-NET-3
  ['224.0.0.0', 4],     // Multicast
  ['240.0.0.0', 4],     // Reserved & broadcast
];

const BLOCKED_EXACT_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143, 389, 445,
  465, 587, 636, 993, 995, 1433, 1521, 2049, 2375, 2376, 3306, 3389,
  5432, 5672, 5900, 6379, 9200, 11211, 27017,
]);

export class UrlValidationError extends Error {
  constructor(message, code = 'INVALID_URL') {
    super(message);
    this.name = 'UrlValidationError';
    this.code = code;
  }
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIpv4(num) {
  return [
    (num >>> 24) & 0xff,
    (num >>> 16) & 0xff,
    (num >>> 8) & 0xff,
    num & 0xff,
  ].join('.');
}

const IPV4_BLOCKED_RANGES = IPV4_BLOCKED_CIDRS.map(([base, prefix]) => {
  const baseInt = ipv4ToInt(base);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { start: (baseInt & mask) >>> 0, mask };
});

export function isBlockedIPv4(ip) {
  const addr = ipv4ToInt(ip);
  if (addr === null) return true;
  return IPV4_BLOCKED_RANGES.some(({ start, mask }) => ((addr & mask) >>> 0) === start);
}

function parseIPv6ToHextets(rawIp) {
  let ip = rawIp.trim().toLowerCase();
  if (ip.includes('%')) {
    // Reject scoped/zone-id addresses unconditionally upstream
    return null;
  }

  // Handle trailing dotted-quad IPv4 (e.g., ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  let ipv4Tail = null;
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const tailStr = ip.slice(lastColon + 1);
    const tailInt = ipv4ToInt(tailStr);
    if (tailInt === null) return null;
    ipv4Tail = [(tailInt >>> 16) & 0xffff, tailInt & 0xffff];
    ip = `${ip.slice(0, lastColon)}:0:0`;
  }

  const parts = ip.split('::');
  if (parts.length > 2) return null;

  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];

  let full;
  if (parts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    full = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    full = left;
  }

  const hextets = full.map((h) => {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return NaN;
    return Number.parseInt(h, 16);
  });

  if (hextets.length !== 8 || hextets.some((v) => Number.isNaN(v))) {
    return null;
  }

  if (ipv4Tail) {
    hextets[6] = ipv4Tail[0];
    hextets[7] = ipv4Tail[1];
  }

  return hextets;
}

export function isBlockedIPv6(ip) {
  if (typeof ip !== 'string' || ip.includes('%')) return true;
  const h = parseIPv6ToHextets(ip);
  if (!h) return true;

  const isAllZeroPrefix6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  // Unspecified (::) and loopback (::1)
  if (isAllZeroPrefix6 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
    return true;
  }

  // IPv4-compatible (::a.b.c.d)
  if (isAllZeroPrefix6) {
    const embedded = intToIpv4(((h[6] << 16) | h[7]) >>> 0);
    return isBlockedIPv4(embedded);
  }

  // IPv4-mapped (::ffff:0:0/96)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const embedded = intToIpv4(((h[6] << 16) | h[7]) >>> 0);
    return isBlockedIPv4(embedded);
  }

  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (h[0] === 0x0064 && h[1] === 0xff9b && ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 1)) {
    const embedded = intToIpv4(((h[6] << 16) | h[7]) >>> 0);
    return isBlockedIPv4(embedded);
  }

  // 6to4 (2002::/16)
  if (h[0] === 0x2002) {
    const embedded = intToIpv4(((h[1] << 16) | h[2]) >>> 0);
    if (isBlockedIPv4(embedded)) return true;
  }

  // Teredo (2001:0000::/32)
  if (h[0] === 0x2001 && h[1] === 0x0000) return true;

  // Documentation (2001:db8::/32)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true;

  // Unique local address (fc00::/7)
  if ((h[0] & 0xfe00) === 0xfc00) return true;

  // Link-local unicast (fe80::/10)
  if ((h[0] & 0xffc0) === 0xfe80) return true;

  // Deprecated site-local (fec0::/10)
  if ((h[0] & 0xffc0) === 0xfec0) return true;

  // Multicast (ff00::/8)
  if ((h[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isBlockedIp(ip) {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIPv4(ip);
  if (family === 6) return isBlockedIPv6(ip);
  // Also handle zone-id IPv6 like fe80::1%eth0 where net.isIP returns 0
  return true;
}

function stripIpv6Brackets(hostname) {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

/**
 * Checks whether a hostname is a non-canonical IPv4 literal (decimal, hex, octal)
 * or a standard dotted-quad IPv4/IPv6 literal.
 */
export function isBlockedHostname(rawHostname) {
  const hostname = stripIpv6Brackets(rawHostname).toLowerCase().replace(/\.$/, '');
  if (!hostname) return true;

  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;

  // Reject single-label hostnames without dots (e.g., intranet, db, redis)
  if (!hostname.includes('.') && net.isIP(hostname) === 0) {
    return true;
  }

  // Literal IP check
  if (net.isIP(hostname) !== 0) {
    return isBlockedIp(hostname);
  }

  // Guard against raw numeric IP forms (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) {
    return true;
  }

  return false;
}

/**
 * Normalizes and performs static syntax + SSRF validation on a URL string.
 * Prepends https:// only if the user omitted a scheme and the input looks like a domain.
 */
export function normalizeAndValidateUrl(rawInput, { allowAutoScheme = true } = {}) {
  if (typeof rawInput !== 'string') {
    throw new UrlValidationError('Please enter a valid website URL.', 'INVALID_URL');
  }

  let input = rawInput.trim();
  if (!input) {
    throw new UrlValidationError('Please enter a website URL to audit.', 'EMPTY_URL');
  }

  if (input.length > 2048) {
    throw new UrlValidationError('The URL is too long (maximum 2,048 characters).', 'URL_TOO_LONG');
  }

  // Reject control characters or whitespace inside URL
  if (/[\u0000-\u001f\u007f\s]/.test(input)) {
    throw new UrlValidationError('The URL contains invalid whitespace or control characters.', 'INVALID_URL');
  }

  // Handle missing scheme cleanly (e.g. "example.com" -> "https://example.com")
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input)) {
    if (!allowAutoScheme) {
      throw new UrlValidationError('URL must start with http:// or https://.', 'INVALID_PROTOCOL');
    }
    input = `https://${input}`;
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new UrlValidationError('Invalid URL format. Example: https://example.com', 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlValidationError(
      `Unsupported protocol "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
      'INVALID_PROTOCOL'
    );
  }

  if (parsed.username || parsed.password) {
    throw new UrlValidationError('URLs containing embedded credentials are not allowed.', 'CREDENTIALS_BLOCKED');
  }

  // Reject backslash tricks
  if (input.includes('\\')) {
    throw new UrlValidationError('The URL contains invalid backslash characters.', 'INVALID_URL');
  }

  const effectivePort = parsed.port
    ? Number.parseInt(parsed.port, 10)
    : parsed.protocol === 'https:'
      ? 443
      : 80;

  if (!Number.isInteger(effectivePort) || effectivePort < 1 || effectivePort > 65535) {
    throw new UrlValidationError('Invalid port number in URL.', 'INVALID_PORT');
  }

  if (BLOCKED_EXACT_PORTS.has(effectivePort)) {
    throw new UrlValidationError(
      `Port ${effectivePort} is blocked for security reasons.`,
      'PORT_BLOCKED'
    );
  }

  const bareHost = stripIpv6Brackets(parsed.hostname);
  if (isBlockedHostname(bareHost)) {
    throw new UrlValidationError(
      'Requests to localhost, internal hostnames, private IP addresses, and reserved network ranges are blocked for security (SSRF protection).',
      'SSRF_BLOCKED'
    );
  }

  // Strip URL fragment before fetching
  parsed.hash = '';
  return parsed;
}

/**
 * Full async validation: syntax checks + DNS resolution + checking EVERY resolved IP
 * against blocked private/internal/reserved ranges.
 * Returns { url: URL, hostname: string, address: string, family: number }.
 */
export async function validateAndResolveUrl(rawInput, options = {}) {
  const { allowAutoScheme = true, dnsLookup = dns.lookup } = options;
  const url = normalizeAndValidateUrl(rawInput, { allowAutoScheme });
  const hostname = stripIpv6Brackets(url.hostname).toLowerCase().replace(/\.$/, '');

  // If hostname is already a literal IP, we already verified it is public
  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIp(hostname)) {
      throw new UrlValidationError(
        'Requests to private, loopback, or internal IP addresses are blocked (SSRF protection).',
        'SSRF_BLOCKED'
      );
    }
    return {
      url,
      hostname,
      address: hostname,
      family: literalFamily,
    };
  }

  let addresses;
  try {
    addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  } catch (err) {
    throw new UrlValidationError(
      `Could not resolve domain "${hostname}". Please verify the domain name is correct and publicly reachable.`,
      'DNS_ERROR'
    );
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new UrlValidationError(
      `Domain "${hostname}" did not resolve to any IP address.`,
      'DNS_ERROR'
    );
  }

  for (const record of addresses) {
    if (!record?.address || isBlockedIp(record.address)) {
      throw new UrlValidationError(
        `Domain "${hostname}" resolves to a private, loopback, or restricted IP address and cannot be audited (SSRF protection).`,
        'SSRF_BLOCKED'
      );
    }
  }

  // Prefer IPv4 if available for broad compatibility, otherwise use first validated address
  const preferred = addresses.find((a) => a.family === 4) || addresses[0];
  return {
    url,
    hostname,
    address: preferred.address,
    family: preferred.family,
  };
}
