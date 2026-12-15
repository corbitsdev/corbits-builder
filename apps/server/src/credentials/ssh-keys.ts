import { lookup } from "node:dns/promises";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isBlockedIp } from "@corbits-builder/isolation/private-ip";
import { Refused } from "../auth/router.ts";
import { readEnv } from "../db/environment.ts";

// A server a person rents gives Builder all of it, so its key signs in as root.
export const SERVER_USER = "root";
const SSH_CONNECT_SECONDS = "20";
// The host key types ssh-keyscan asks for, most preferred first.
const HOST_KEY_TYPES = [
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "rsa-sha2-512",
  "ssh-rsa",
];

// Main's rule for a server Builder signs in to: every address its name has is public, and a key an
// agent binds is on SSH's own port at an IP address. A server that may reach private addresses, as in
// development, sets BUILDER_SSH_ALLOW_PRIVATE_ADDRESSES=1.
export const ALLOW_PRIVATE_ADDRESSES =
  readEnv("BUILDER_SSH_ALLOW_PRIVATE_ADDRESSES") === "1";

async function run(argv: string[]) {
  const child = Bun.spawn(argv, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

export function sshOrigin(host: string, port: number) {
  return `ssh://${isIP(host) === 6 ? `[${host}]` : host}:${String(port)}`;
}

// The host key the server at this address presents now, as a known_hosts line and its fingerprint.
export async function readHostKey(host: string, port: number) {
  const scan = await run([
    "ssh-keyscan",
    "-T",
    SSH_CONNECT_SECONDS,
    "-p",
    String(port),
    "--",
    host,
  ]);
  const lines = scan.stdout
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"));
  const rank = (line: string) => {
    const keyType = line.split(" ")[1];
    return keyType === undefined ? -1 : HOST_KEY_TYPES.indexOf(keyType);
  };
  const line = lines
    .filter((candidate) => rank(candidate) >= 0)
    .sort((a, b) => rank(a) - rank(b))[0];
  const keyData = line?.split(" ")[2];
  if (line === undefined || !keyData)
    throw new Refused(502, "server_unreachable");
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", Buffer.from(keyData, "base64")),
  );
  return {
    line,
    fingerprint: `SHA256:${Buffer.from(digest).toString("base64").replaceAll("=", "")}`,
  };
}

/** The address Builder dials for a server's name; refused while any address it has is private. */
export async function serverAddress(host: string): Promise<string> {
  let addresses: string[];
  if (isIP(host) !== 0) addresses = [host];
  else {
    try {
      addresses = (await lookup(host, { all: true })).map(
        ({ address }) => address,
      );
    } catch {
      throw new Refused(502, "server_unreachable");
    }
  }
  const denied = addresses.some((address) => isBlockedIp(address));
  if (denied && !ALLOW_PRIVATE_ADDRESSES)
    throw new Refused(422, "address_refused");
  const [first] = addresses;
  if (first === undefined) throw new Refused(502, "server_unreachable");
  return first;
}

/** The host key the server presents now as type and key, only when it is the one pinned. */
export async function pinnedHostKey(
  address: string,
  port: number,
  fingerprint: string,
): Promise<string> {
  const read = await readHostKey(address, port);
  if (read.fingerprint !== fingerprint)
    throw new Refused(502, "server_host_key_mismatch");
  return read.line.split(" ").slice(1).join(" ");
}

// Signs in to the server with the key, trusting only the host key just read, and runs a command
// that changes nothing.
export async function proveServerKey(
  host: string,
  port: number,
  privateKey: string,
  knownHost: string,
) {
  const folder = await mkdtemp(join(tmpdir(), "builder-ssh-"));
  try {
    const keyFile = join(folder, "key");
    const knownHosts = join(folder, "known_hosts");
    await writeFile(keyFile, privateKey, { mode: 0o600 });
    await writeFile(knownHosts, `${knownHost}\n`);
    const proof = await run([
      "ssh",
      "-F",
      "/dev/null",
      "-i",
      keyFile,
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      `UserKnownHostsFile=${knownHosts}`,
      "-o",
      "GlobalKnownHostsFile=/dev/null",
      "-o",
      `ConnectTimeout=${SSH_CONNECT_SECONDS}`,
      "-p",
      String(port),
      "-l",
      SERVER_USER,
      "--",
      host,
      "true",
    ]);
    if (proof.code === 0) return;
    if (proof.code !== 255 || proof.stderr.includes("Permission denied"))
      throw new Refused(502, "server_refused_key");
    if (
      proof.stderr.includes("Host key verification failed") ||
      proof.stderr.includes("HOST IDENTIFICATION HAS CHANGED")
    )
      throw new Refused(502, "server_host_key_mismatch");
    throw new Refused(502, "server_unreachable");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// A request with a code, a token or a registration never follows a redirect: a redirect is a failure.
export const noRedirects: typeof fetch = Object.assign(
  (input: Request | string | URL, init?: RequestInit) =>
    fetch(input, { ...init, redirect: "manual" }),
  { preconnect: fetch.preconnect },
);

// Revokes one token at the provider; true only when the provider says so.
export async function revokeTokenAt(
  address: string,
  token: string,
  access: string,
  hint: "access_token" | "refresh_token",
  timeoutMs: number,
) {
  let response: Response;
  try {
    response = await noRedirects(address, {
      method: "POST",
      headers: {
        authorization: `Bearer ${access}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token, token_type_hint: hint }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    process.stderr.write(
      `Revoking a sign-in at its provider failed: ${error instanceof Error ? error.name : "unknown"}\n`,
    );
    return false;
  }
  await response.body?.cancel();
  return response.ok;
}
