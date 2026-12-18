import { BlockList, isIP } from "node:net";

const DENIED_IPV4_SUBNETS: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
];

const DENIED_IPV6_SUBNETS: readonly (readonly [string, number])[] = [
  ["::", 96],
  ["::ffff:0:0", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

// Two lists because one BlockList also matches IPv4 addresses against ::ffff:0:0/96 and ::/96,
// which would block every IPv4 address.
const DENIED_IPV4 = new BlockList();
const DENIED_IPV6 = new BlockList();
for (const [network, prefix] of DENIED_IPV4_SUBNETS)
  DENIED_IPV4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of DENIED_IPV6_SUBNETS)
  DENIED_IPV6.addSubnet(network, prefix, "ipv6");

/** Normalizes a host or IP literal by trimming, lowercasing, stripping trailing dots, and unwrapping brackets. */
export function unwrapHostname(hostname: string): string {
  const lowered = hostname.trim().toLowerCase().replace(/\.+$/, "");
  const unwrapped =
    lowered.startsWith("[") && lowered.endsWith("]")
      ? lowered.slice(1, -1)
      : lowered;
  return unwrapped.replace(/\.+$/, "");
}

const LEGACY_IPV4_PART = /^(?:0x[0-9a-f]+|[0-9]+)$/;

function stripZone(address: string): string {
  const percent = address.indexOf("%");
  return percent === -1 ? address : address.slice(0, percent);
}

/**
 * Returns true if the normalized host uses non-canonical IPv4 notation
 * (decimal integer, hex `0x...`, octal `0...`, or 1-to-3-part shorthand like `127.1`)
 * that POSIX `inet_aton` / `getaddrinfo` resolves as an IPv4 address.
 */
export function isLegacyIpv4(host: string): boolean {
  const clean = stripZone(unwrapHostname(host));
  if (!clean || isIP(clean) !== 0) return false;
  const parts = clean.split(".");
  return (
    parts.length >= 1 &&
    parts.length <= 4 &&
    parts.every((part) => LEGACY_IPV4_PART.test(part))
  );
}

/** Returns true if the literal IPv4 or IPv6 address falls in any private, loopback, link-local, metadata, reserved, or translation range, or uses non-canonical IPv4 notation. */
export function isBlockedIp(address: string): boolean {
  const clean = stripZone(unwrapHostname(address));
  const version = isIP(clean);
  if (version === 4) return DENIED_IPV4.check(clean, "ipv4");
  if (version === 6) {
    if (DENIED_IPV6.check(clean, "ipv6")) return true;
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice("::ffff:".length);
      if (isIP(mapped) === 4) return DENIED_IPV4.check(mapped, "ipv4");
    }
    return false;
  }
  return isLegacyIpv4(clean);
}

/** Returns true if a hostname or IP literal targets localhost or a blocked IP range. */
export function isBlockedHost(hostname: string): boolean {
  const clean = unwrapHostname(hostname);
  if (!clean || clean === "localhost" || clean.endsWith(".localhost"))
    return true;
  return isBlockedIp(clean);
}
