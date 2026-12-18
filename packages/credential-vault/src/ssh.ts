// A reference rather than an import: ssh2 ships no types, and a package that imports this module
// must see the declarations too, which only a reference carries across.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="./ssh2.d.ts" />
// Commands on the one server an ssh credential was saved for. Three checks live here rather than
// with the caller, because each one is what keeps the key on that server:
//
//  - Reachability. The host is resolved once, every address it resolves to is checked against a
//    deny list (loopback, private, link-local and the other ranges that are never a rented server),
//    and the connection is made to the address that was checked, so a second resolution cannot
//    swap it.
//  - Host key. The material holds the fingerprint the server presented when the credential was
//    saved. A server presenting another key is refused during the handshake, before
//    authentication.
//  - Quoting. A command is an argument list quoted here, so a caller's values never reach the
//    remote shell as syntax.
//
// No error carries a server's banner, a parser's diagnostic or a key library's message: any of them
// can quote key material, so each failure is a fixed code.

import { createHash, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Client, type ClientChannel } from "ssh2";
import {
  SshCredentialError,
  type SshCredentialFailure,
} from "@corbits-builder/plugin/tools";

/** Resolves a host name to every address it has. */
export type SshLookup = (
  host: string,
) => Promise<readonly { address: string; family: number }[]>;

export type SshReachOptions = {
  /**
   * Lets a credential connect to loopback and private addresses: for development against a local
   * server, or for an operator whose servers sit on a private network.
   */
  readonly allowPrivateAddresses: boolean;
  /** Defaults to the system resolver. */
  readonly lookup?: SshLookup;
};

const HANDSHAKE_TIMEOUT_MS = 20_000;
const STOP_GRACE_MS = 1_000;

// Addresses that are never a server a person rented: this machine, private and carrier networks,
// link-local and site-local (link-local holds the cloud metadata endpoints), documentation,
// benchmarking, relays, multicast and reserved space. Every range that embeds an IPv4 address in
// IPv6 (IPv4-compatible, IPv4-mapped, NAT64, 6to4 and Teredo) is refused whole, because the embedded
// address would bypass the IPv4 rules. Two lists, because a BlockList matches an IPv4 address
// against an IPv6 rule for its mapped form, which would refuse every IPv4 address.
const deniedIpv4 = new BlockList();
for (const [network, prefix] of [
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
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  deniedIpv4.addSubnet(network, prefix, "ipv4");
const deniedIpv6 = new BlockList();
for (const [network, prefix] of [
  ["::", 96],
  ["::ffff:0:0", 96],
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
] as const)
  deniedIpv6.addSubnet(network, prefix, "ipv6");

/** Whether `address` is one an ssh credential refuses to connect to. */
export function isDeniedSshAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return deniedIpv4.check(address, "ipv4");
  if (family === 6) return deniedIpv6.check(address, "ipv6");
  return true;
}

/** The server an `ssh://host:port` address names. */
export type SshAddress = { readonly host: string; readonly port: number };

/**
 * The server an `ssh://host:port` address names: the host lowercased and without an IPv6 literal's
 * brackets, and port 22 when none is named. Throws `invalid_origin` for anything else.
 */
// `new URL("ssh://host").origin` is the string "null" for a non-special scheme, so the parts are
// read and checked one by one.
export function sshAddressOf(origin: string): SshAddress {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new SshCredentialError("invalid_origin");
  }
  if (
    url.protocol !== "ssh:" ||
    url.hostname === "" ||
    url.username !== "" ||
    url.password !== "" ||
    (url.pathname !== "" && url.pathname !== "/") ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new SshCredentialError("invalid_origin");
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return { host, port: url.port === "" ? 22 : Number(url.port) };
}

/** The `ssh://host:port` address an ssh credential is saved with for `host` and `port`. */
export function sshOrigin(host: string, port = 22): `ssh://${string}` {
  const name = isIP(host) === 6 ? `[${host}]` : host;
  return `ssh://${name}:${String(port)}`;
}

const systemLookup: SshLookup = (host) => dnsLookup(host, { all: true });

/** The address to connect to for `target`, after every address it resolves to was checked. */
export async function checkedAddress(
  target: SshAddress,
  options: SshReachOptions,
): Promise<string> {
  let addresses: readonly { address: string }[];
  if (isIP(target.host) !== 0) addresses = [{ address: target.host }];
  else {
    try {
      addresses = await (options.lookup ?? systemLookup)(target.host);
    } catch {
      throw new SshCredentialError("unreachable");
    }
  }
  const first = addresses[0];
  if (first === undefined) throw new SshCredentialError("unreachable");
  // One denied address refuses the name: a name that answers with both a public and a private
  // address is not one to pick from.
  if (
    !options.allowPrivateAddresses &&
    addresses.some(({ address }) => isDeniedSshAddress(address))
  )
    throw new SshCredentialError("address_refused");
  return first.address;
}

function fingerprint(key: Buffer): string {
  return (
    "SHA256:" +
    createHash("sha256").update(key).digest("base64").replace(/=+$/, "")
  );
}

function sameFingerprint(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Each argument single-quoted for a POSIX shell, which is what sshd hands the command to. Inside
// single quotes nothing is special but the quote itself.
export function quoteCommand(argv: readonly string[]): string {
  if (argv.length === 0 || argv.some((arg) => arg.includes("\0")))
    throw new SshCredentialError("invalid_command");
  return argv.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
}

/**
 * The host key fingerprint the server at `host`:`port` presents, read without signing in: what a
 * credential for that server is then saved with. The same address rules apply as for a command.
 */
export async function readSshHostKey(
  host: string,
  port: number,
  options: SshReachOptions,
): Promise<string> {
  const target = sshAddressOf(sshOrigin(host, port));
  const address = await checkedAddress(target, options);
  return new Promise<string>((resolve, reject) => {
    const client = new Client();
    let seen: string | undefined;
    // ssh2 emits no error when a server closes after its banner, so a close settles it too.
    const settle = () => {
      client.destroy();
      if (seen === undefined) reject(new SshCredentialError("unreachable"));
      else resolve(seen);
    };
    client.on("error", settle);
    client.on("close", settle);
    client.connect({
      host: address,
      port: target.port,
      // Never offered: the verifier ends the handshake before authentication.
      username: "none",
      readyTimeout: HANDSHAKE_TIMEOUT_MS,
      hostVerifier: (key: Buffer) => {
        seen = fingerprint(key);
        return false;
      },
    });
  });
}

export type SshLogin = {
  readonly user: string;
  readonly privateKey: string;
  readonly hostKey: string;
};

export type SshRun = {
  readonly stdin?: Uint8Array;
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly signal?: AbortSignal;
};

/** What a command left: null `code` when a signal ended it. */
export type SshRunResult = {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

/** Runs one command on its own connection, which is closed when the command ends. */
export function runSshCommand(
  address: string,
  port: number,
  login: SshLogin,
  command: string,
  options: SshRun,
): Promise<SshRunResult> {
  return new Promise<SshRunResult>((resolve, reject) => {
    const client = new Client();
    let settled = false;
    let hostKeyRefused = false;
    const settle = (outcome: SshRunResult | SshCredentialFailure) => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
      if (typeof outcome === "string") reject(new SshCredentialError(outcome));
      else resolve(outcome);
      return true;
    };
    const finish = (outcome: SshRunResult | SshCredentialFailure) => {
      if (settle(outcome)) client.destroy();
    };
    let channel: ClientChannel | undefined;
    // A running command is asked to stop in the only two ways SSH has: a KILL signal request, then
    // closing its session. Both are messages on the connection, so the connection stays up until
    // the server closes the session or a short grace passes. Neither is a promise: OpenSSH before
    // 7.9 ignores signal requests, and a closed session ends a command only once it writes to its
    // closed output or its shell hangs it up. The call rejects at once either way.
    const stop = (failure: "cancelled" | "timeout") => {
      const running = channel;
      if (running === undefined) return finish(failure);
      if (!settle(failure)) return;
      const grace = setTimeout(() => client.destroy(), STOP_GRACE_MS);
      running.once("close", () => {
        clearTimeout(grace);
        client.destroy();
      });
      signalRequest(running, "KILL");
      running.close();
    };
    const timer = setTimeout(() => stop("timeout"), options.timeoutMs);
    const cancel = () => stop("cancelled");
    options.signal?.addEventListener("abort", cancel, { once: true });

    client.on("error", (error: Error & { level?: string }) => {
      if (hostKeyRefused) finish("host_key_changed");
      else if (error.level === "client-authentication") finish("auth_failed");
      else finish("unreachable");
    });
    client.on("close", () => finish("unreachable"));
    client.on("ready", () => {
      client.exec(command, (error, stream) => {
        if (error) return finish("unreachable");
        channel = stream;
        const out = collector(options.maxOutputBytes);
        const err = collector(options.maxOutputBytes);
        stream.on("data", out.add);
        stream.stderr.on("data", err.add);
        stream.on("close", (code: number | null) =>
          finish({
            code: code ?? null,
            stdout: out.text(),
            stderr: err.text(),
          }),
        );
        stream.end(options.stdin);
      });
    });

    try {
      client.connect({
        host: address,
        port,
        username: login.user,
        privateKey: login.privateKey,
        readyTimeout: Math.min(HANDSHAKE_TIMEOUT_MS, options.timeoutMs),
        hostVerifier: (key: Buffer) => {
          const matches = sameFingerprint(fingerprint(key), login.hostKey);
          hostKeyRefused = !matches;
          return matches;
        },
      });
    } catch {
      // The key library rejects an unreadable private key here, and its message can quote the key.
      finish("invalid_secret");
    }
  });
}

// Keeps the first `cap` bytes of a stream; the stream keeps draining so the remote command is never
// blocked on a full pipe.
function collector(cap: number) {
  const chunks: Buffer[] = [];
  let kept = 0;
  return {
    add(chunk: Buffer) {
      const room = cap - kept;
      if (room <= 0) return;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      chunks.push(part);
      kept += part.length;
    },
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

// What ssh2 1.17.0 keeps on a channel that a signal request is written with.
type ChannelInternals = {
  outgoing: { id: number; state: string };
  _client: { _protocol: { signal(id: number, name: string): void } };
};

// ssh2's own channel.signal() sends nothing once standard input is closed, and every command here
// has its input closed as it starts. SSH takes a signal request on a channel until the channel is
// closed (RFC 4254, 6.9), so the request is written through ssh2's protocol layer, as
// channel.signal() writes it while input is open.
function signalRequest(channel: ClientChannel, name: string) {
  const { outgoing, _client } = channel as unknown as ChannelInternals;
  if (outgoing.state === "open" || outgoing.state === "eof")
    _client._protocol.signal(outgoing.id, name);
}
