import {
  SandboxManager,
  SandboxRuntimeConfigSchema,
} from "@anthropic-ai/sandbox-runtime";
import { isBlockedHost, unwrapHostname } from "./private-ip.ts";

const CLOUD_METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.internal",
  "instance-data",
  "instance-data.ec2.internal",
]);

function isCloudMetadataHost(hostname: string): boolean {
  if (CLOUD_METADATA_HOSTS.has(hostname)) return true;
  return (
    hostname.endsWith(".metadata.google.internal") ||
    hostname.endsWith(".metadata.goog")
  );
}

function stripPatternPort(pattern: string): string {
  const trimmed = pattern.trim();
  if (trimmed.startsWith("[")) {
    const closing = trimmed.indexOf("]");
    return closing === -1 ? trimmed : trimmed.slice(0, closing + 1);
  }
  const colon = trimmed.indexOf(":");
  if (colon === -1) return trimmed;
  // Only strip :port when there is a single colon (not an IPv6 literal).
  return trimmed.indexOf(":", colon + 1) === -1
    ? trimmed.slice(0, colon)
    : trimmed;
}

function matchesAllowlist(
  hostname: string,
  allowedDomains: readonly string[] | undefined,
): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return false;
  for (const rawPattern of allowedDomains) {
    const pattern = unwrapHostname(stripPatternPort(rawPattern));
    if (!pattern) continue;
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1);
      if (hostname.endsWith(suffix) && hostname.length > suffix.length)
        return true;
    } else if (hostname === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Allows public internet egress and explicitly allowlisted proxy hosts, while
 * blocking loopback, cloud metadata endpoints, and RFC1918/ULA/link-local IPs.
 */
export function isAllowedSandboxHost(
  host: string,
  allowedDomains?: readonly string[],
): boolean {
  const clean = unwrapHostname(host);
  if (!clean) return false;
  if (matchesAllowlist(clean, allowedDomains)) return true;
  if (isBlockedHost(clean)) return false;
  if (isCloudMetadataHost(clean)) return false;
  return true;
}

if (import.meta.main) {
  const [settingsPath, command] = process.argv.slice(2);
  if (!settingsPath || command === undefined)
    throw new Error("usage: sandbox-run <settings.json> <command>");

  const settings: unknown = JSON.parse(await Bun.file(settingsPath).text());
  if (typeof settings !== "object" || settings === null)
    throw new Error(`${settingsPath} does not hold a settings object`);
  const config = SandboxRuntimeConfigSchema.parse(settings);

  await SandboxManager.initialize(config, ({ host }) =>
    Promise.resolve(isAllowedSandboxHost(host, config.network?.allowedDomains)),
  );
  const wrapped = await SandboxManager.wrapWithSandbox(command, "/bin/sh");
  const child = Bun.spawn(["/bin/sh", "-c", wrapped], {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => child.kill(signal));
  const code = await child.exited;
  await SandboxManager.reset();
  process.exit(code);
}
