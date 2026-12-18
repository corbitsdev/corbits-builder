import { describe, expect, test } from "bun:test";
import {
  isBlockedHost,
  isBlockedIp,
  isLegacyIpv4,
  unwrapHostname,
} from "./private-ip.ts";
import { isAllowedSandboxHost } from "./sandbox-run.ts";

describe("private-ip SSRF blocklist", () => {
  const blockedAddresses = [
    // IPv4 private, loopback, link-local, metadata, CGNAT, documentation, benchmarking, multicast, reserved
    "0.0.0.0",
    "0.255.255.255",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6 loopback, unspecified, IPv4-compatible, IPv4-mapped, NAT64, discard, Teredo, documentation, 6to4, ULA, link-local, site-local, multicast
    "::",
    "::1",
    "[::1]",
    "::7f00:1",
    "::ffff:169.254.169.254",
    "::ffff:127.0.0.1",
    "[::ffff:127.0.0.1]",
    "::ffff:0:127.0.0.1",
    "::ffff:0:169.254.169.254",
    "64:ff9b::169.254.169.254",
    "64:ff9b:1::a9fe:a9fe",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "2002:a9fe:a9fe::",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%lo0",
    "[fe80::1%lo0]",
    "fec0::1",
    "ff02::1",
  ] as const;

  const allowedAddresses = [
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "[2606:4700:4700::1111]",
  ] as const;

  test("blocks all private, reserved, loopback, link-local, metadata, and tunnel IPv4/IPv6 addresses", () => {
    for (const address of blockedAddresses) {
      expect(isBlockedIp(address)).toBe(true);
      expect(isBlockedHost(address)).toBe(true);
    }
  });

  test("allows public IPv4 and IPv6 addresses", () => {
    for (const address of allowedAddresses) {
      expect(isBlockedIp(address)).toBe(false);
      expect(isBlockedHost(address)).toBe(false);
    }
  });

  test("blocks localhost variants and empty hosts while allowing public domains", () => {
    expect(isBlockedHost("")).toBe(true);
    expect(isBlockedHost("localhost")).toBe(true);
    expect(isBlockedHost("LOCALHOST.")).toBe(true);
    expect(isBlockedHost("sub.localhost")).toBe(true);
    expect(isBlockedHost("api.example.com")).toBe(false);
    expect(isBlockedHost("api.example.com.")).toBe(false);
  });

  test("blocks legacy non-canonical IPv4 forms while allowing numeric-prefixed hostnames", () => {
    const legacyForms = [
      "167772160",
      "2130706433",
      "0x7f000001",
      "0X7F000001",
      "127.1",
      "10.0.1",
      "0177.0.0.1",
      "0x7f.0.0.1",
      "0",
    ] as const;
    for (const host of legacyForms) {
      expect(isLegacyIpv4(host)).toBe(true);
      expect(isBlockedIp(host)).toBe(true);
      expect(isBlockedHost(host)).toBe(true);
      expect(isAllowedSandboxHost(host)).toBe(false);
    }

    for (const allowed of ["1password.com", "3m.com", "0x1.example.com"]) {
      expect(isLegacyIpv4(allowed)).toBe(false);
      expect(isBlockedIp(allowed)).toBe(false);
      expect(isBlockedHost(allowed)).toBe(false);
      expect(isAllowedSandboxHost(allowed)).toBe(true);
    }
  });

  test("unwrapHostname normalizes brackets, case, whitespace, and trailing dots", () => {
    expect(unwrapHostname(" [::1]. ")).toBe("::1");
    expect(unwrapHostname("API.Example.COM..")).toBe("api.example.com");
  });
});

describe("sandbox-run egress host filter", () => {
  test("blocks loopback, IMDS, and private IP hosts while allowing public domains and allowlisted proxies", () => {
    for (const denied of [
      "",
      "localhost",
      "sub.localhost",
      "127.0.0.1",
      "::1",
      "[::1]",
      "169.254.169.254",
      "100.100.100.200",
      "fd00:ec2::254",
      "[fd00:ec2::254]",
      "metadata.google.internal",
      "METADATA.GOOGLE.INTERNAL.",
      "metadata.goog",
      "10.0.0.1",
      "172.16.0.5",
      "192.168.1.10",
      "fc00::1",
    ]) {
      expect(isAllowedSandboxHost(denied)).toBe(false);
    }

    for (const allowed of [
      "registry.npmjs.org",
      "github.com",
      "crates.io",
      "1.1.1.1",
      "2606:4700:4700::1111",
    ]) {
      expect(isAllowedSandboxHost(allowed)).toBe(true);
    }

    expect(isAllowedSandboxHost("127.0.0.1", ["127.0.0.1:8100"])).toBe(true);
    expect(isAllowedSandboxHost("proxy.internal", ["*.internal"])).toBe(true);
  });
});
