import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { isBlockedIp, unwrapHostname } from "./private-ip.ts";

const METADATA_HOSTS = new Set(["metadata.google.internal", "metadata.goog"]);
const SENSITIVE_HEADERS = [
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "cookie",
];

const METADATA_IPV4 = new BlockList();
METADATA_IPV4.addSubnet("169.254.0.0", 16, "ipv4");
METADATA_IPV4.addAddress("100.100.100.200", "ipv4");

const METADATA_IPV6 = new BlockList();
METADATA_IPV6.addSubnet("fe80::", 10, "ipv6");
METADATA_IPV6.addAddress("fd00:ec2::254", "ipv6");
METADATA_IPV6.addSubnet("::ffff:169.254.0.0", 112, "ipv6");
METADATA_IPV6.addAddress("::ffff:100.100.100.200", "ipv6");

function isMetadataOrLinkLocal(address: string): boolean {
  const clean = unwrapHostname(address).split("%")[0] ?? "";
  const version = isIP(clean);
  if (version === 4) return METADATA_IPV4.check(clean, "ipv4");
  if (version === 6) {
    if (
      METADATA_IPV6.check(clean, "ipv6") ||
      METADATA_IPV4.check(clean, "ipv6")
    )
      return true;
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice("::ffff:".length);
      if (isIP(mapped) === 4) return METADATA_IPV4.check(mapped, "ipv4");
    }
  }
  return false;
}

export type SafeFetchOptions = {
  /** Permit loopback and private LAN destinations (e.g. local Ollama in single-user mode). Metadata IPs remain blocked. */
  allowPrivate?: boolean;
  /** Maximum redirect hops to follow (default 5; 0 disables redirects). */
  maxRedirects?: number;
};

async function assertSafeTarget(
  url: URL,
  allowPrivate: boolean,
): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Blocked protocol: ${url.protocol}`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("URL credentials are not allowed.");
  }
  const host = unwrapHostname(url.hostname);
  if (!host || METADATA_HOSTS.has(host)) {
    throw new Error(`Blocked host: ${url.hostname}`);
  }
  if (isIP(host) !== 0) {
    if (isMetadataOrLinkLocal(host)) {
      throw new Error(`Blocked metadata address: ${host}`);
    }
    if (!allowPrivate && isBlockedIp(host)) {
      throw new Error(`Blocked private address: ${host}`);
    }
    return;
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    if (!allowPrivate) {
      throw new Error(`Blocked localhost host: ${host}`);
    }
    return;
  }
  const resolved = await lookup(host, { all: true });
  if (resolved.length === 0) {
    throw new Error(`Could not resolve host: ${url.hostname}`);
  }
  for (const record of resolved) {
    if (isMetadataOrLinkLocal(record.address)) {
      throw new Error(`Host ${url.hostname} resolved to metadata address.`);
    }
    if (!allowPrivate && isBlockedIp(record.address)) {
      throw new Error(`Host ${url.hostname} resolved to private address.`);
    }
  }
}

/**
 * Fetches an HTTP(S) URL while blocking cloud metadata on every hop, enforcing private-IP
 * denial when `allowPrivate` is false, and stripping auth headers on cross-origin redirects.
 */
export async function safeFetch(
  input: string | URL,
  init: RequestInit = {},
  options: SafeFetchOptions = {},
): Promise<Response> {
  const allowPrivate = options.allowPrivate === true;
  const maxRedirects = options.maxRedirects ?? 5;
  let current = input instanceof URL ? new URL(input.href) : new URL(input);
  let currentInit: RequestInit = { ...init, redirect: "manual" };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeTarget(current, allowPrivate);
    const response = await fetch(current, currentInit);
    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;
    if (!isRedirect || hop === maxRedirects) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    const next = new URL(location, current);
    const headers = new Headers(currentInit.headers);
    if (next.origin !== current.origin) {
      for (const name of SENSITIVE_HEADERS) headers.delete(name);
    }
    current = next;
    currentInit = { ...currentInit, headers };
  }
  throw new Error("Too many redirects.");
}
