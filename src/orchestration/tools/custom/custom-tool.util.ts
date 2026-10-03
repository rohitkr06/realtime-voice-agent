import { lookup as dnsLookup } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { Agent } from 'undici';
import {
  CustomHttpToolDefinition,
  DEFAULT_TOOL_TIMEOUT_MS,
  MAX_TOOL_TIMEOUT_MS,
  SECRET_MASK,
} from './custom-tool.types';

// ─── Template interpolation ───────────────────────────────────────────────────

/** Replace `{{ key }}` / `{{ a.b }}` tokens with values from `vars`. */
export function interpolate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, key: string) => {
    const value = dotGet(vars, key);
    if (value == null) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

/** Recursively interpolate string values inside an object/array template. */
export function interpolateDeep(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === 'string') return interpolate(value, vars);
  if (Array.isArray(value)) return value.map((v) => interpolateDeep(v, vars));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateDeep(v, vars);
    }
    return out;
  }
  return value;
}

/** Read a dot-path (`a.b.0.c`) out of a nested object/array. */
export function dotGet(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc == null) return undefined;
    if (Array.isArray(acc)) return acc[Number(key)];
    if (typeof acc === 'object') return (acc as Record<string, unknown>)[key];
    return undefined;
  }, source);
}

// ─── Argument validation (lightweight JSON Schema) ─────────────────────────────

/** Validate args against the tool's inputSchema. Returns an error string or null. */
export function validateArgs(
  args: Record<string, unknown>,
  schema?: Record<string, unknown>,
): string | null {
  if (!schema || typeof schema !== 'object') return null;

  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  for (const key of required) {
    if (args[key] === undefined || args[key] === null || args[key] === '') {
      return `Missing required argument: ${key}`;
    }
  }

  const props = (schema.properties ?? {}) as Record<
    string,
    { type?: string }
  >;
  for (const [key, value] of Object.entries(args)) {
    const prop = props[key];
    if (!prop?.type || value === undefined || value === null) continue;
    if (!matchesType(value, prop.type)) {
      return `Argument "${key}" must be of type ${prop.type}`;
    }
  }
  return null;
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return !!value && typeof value === 'object' && !Array.isArray(value);
    default:
      return true;
  }
}

// ─── SSRF protection ───────────────────────────────────────────────────────────

/**
 * Reject URLs that could reach internal infrastructure. Blocks non-http(s)
 * schemes, loopback/private/link-local/metadata hosts, and — when an allowlist
 * is configured — anything not on it.
 *
 * This is the FIRST of two stages. It judges the URL as written. Because a
 * hostname only becomes an address at connect time, the caller must also
 * re-check every redirect hop and the resolved address — see
 * `assertAddressAllowed` and the redirect loop in CustomHttpToolService.
 */
/** CUSTOM_TOOL_ALLOWED_HOSTS (comma-separated) → normalized host list. Also used by webhooks. */
export function parseAllowedHosts(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function assertUrlAllowed(rawUrl: string, allowedHosts: string[]): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (allowedHosts.length > 0) {
    const ok = allowedHosts.some((h) => host === h || host.endsWith(`.${h}`));
    if (!ok) throw new Error(`Host "${host}" is not in the allowed-host list`);
    return;
  }

  if (isBlockedHost(host)) {
    throw new Error(`Host "${host}" is not allowed (private or reserved address)`);
  }
}

/**
 * Address-family-aware blocklist.
 *
 * Previously this matched IPv6 by string prefix (`fc`/`fd`/`fe8`…), which let
 * `[::ffff:169.254.169.254]` straight through: it has colons so the dotted-quad
 * IPv4 test failed, and it starts with `:` so no IPv6 prefix matched. Any
 * IPv4-mapped address — cloud metadata and loopback included — was reachable.
 * `net.isIP` plus a real numeric range check closes that whole class.
 */
export function isBlockedHost(host: string): boolean {
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const family = isIP(host);
  if (family === 4) return isPrivateIpv4(host);
  if (family === 6) return isBlockedIpv6(host);

  // Digits-and-dots that `isIP` rejected: a malformed or exotically-encoded
  // address literal (`999.1.1.1`, `0177.0.0.1`), never a real hostname. Block
  // rather than let it fall through to DNS and hope.
  if (/^[0-9.]+$/.test(host)) return true;

  // A hostname. It resolves later, which is the DNS-rebinding gap the caller
  // closes by re-checking the resolved address (see assertAddressAllowed).
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true; // malformed → block
  }
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 || // "this network"
    a === 10 || // RFC1918
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10 — some metadata proxies
    (a === 169 && b === 254) || // link-local + 169.254.169.254 cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast + reserved
  );
}

function isBlockedIpv6(ip: string): boolean {
  const addr = ip.toLowerCase();
  if (addr === '::' || addr === '::1') return true; // unspecified, loopback

  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible — judge on the v4 address.
  const mapped = /^::(?:ffff:(?:0{1,4}:)?)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  // Same thing written in hex, e.g. ::ffff:a9fe:a9fe → 169.254.169.254.
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(addr);
  if (hexMapped?.[1] && hexMapped[2]) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    const quad = [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
    return isPrivateIpv4(quad);
  }

  const head = addr.split(':')[0] ?? '';
  const group = parseInt(head || '0', 16);
  if (Number.isNaN(group)) return true; // unparseable → block
  if ((group & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((group & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((group & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/**
 * Second-stage check for an address the DNS resolver returned. Kept separate
 * from `assertUrlAllowed` because the first stage judges what the user typed
 * and this one judges where it actually points.
 */
export function assertAddressAllowed(address: string, host: string): void {
  if (isBlockedHost(address)) {
    throw new Error(
      `Host "${host}" resolves to a private or reserved address (${address})`,
    );
  }
}

/**
 * DNS lookup for outbound customer-URL sockets that refuses private and
 * reserved addresses. This is where DNS rebinding is closed: checking the
 * hostname's addresses in a separate lookup before fetch() let an attacker's
 * DNS answer public for the check and 169.254.169.254 for the connect. Here
 * the address checked is the address the socket connects to.
 *
 * Every returned address must pass, not just the first: with
 * autoSelectFamily the socket may race any of them.
 */
export const ssrfSafeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    try {
      for (const { address } of addresses) assertAddressAllowed(address, hostname);
    } catch (blocked) {
      return callback(blocked as Error, '');
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    if (!first) return callback(new Error(`No address for "${hostname}"`), '');
    callback(null, first.address, first.family);
  });
};

/**
 * Dispatcher for fetch() to a customer-supplied URL: the private-range check
 * at connect time. With CUSTOM_TOOL_ALLOWED_HOSTS set the operator has said
 * which hosts are trusted (possibly internal ones), so the default dispatcher
 * is used and the allowlist alone decides.
 */
const ssrfGuardedAgent = new Agent({
  connect: { lookup: ssrfSafeLookup },
  keepAliveTimeout: 30_000,
});

export function ssrfDispatcher(allowedHosts: string[]): Agent | undefined {
  return allowedHosts.length > 0 ? undefined : ssrfGuardedAgent;
}

// ─── Secrets ────────────────────────────────────────────────────────────────────

/** Return a copy of the definition with all header values masked for display. */
export function maskDefinitionSecrets(
  def: CustomHttpToolDefinition,
): CustomHttpToolDefinition {
  if (!def.headers) return def;
  const headers: Record<string, string> = {};
  for (const key of Object.keys(def.headers)) {
    headers[key] = def.headers[key] ? SECRET_MASK : '';
  }
  return { ...def, headers };
}

/**
 * When saving, any header still equal to the mask keeps its previously stored
 * value (the UI never received the real secret, so it echoes the mask back).
 */
export function restoreMaskedSecrets(
  incoming: CustomHttpToolDefinition,
  existing?: CustomHttpToolDefinition,
): CustomHttpToolDefinition {
  if (!incoming.headers) return incoming;
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(incoming.headers)) {
    headers[key] =
      value === SECRET_MASK ? (existing?.headers?.[key] ?? '') : value;
  }
  return { ...incoming, headers };
}

// ─── Timeout ─────────────────────────────────────────────────────────────────

export function clampTimeout(timeoutMs?: number): number {
  const n = Number(timeoutMs);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TOOL_TIMEOUT_MS;
  return Math.min(Math.trunc(n), MAX_TOOL_TIMEOUT_MS);
}
