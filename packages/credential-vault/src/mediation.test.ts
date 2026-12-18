import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Server, utils } from "ssh2";
import { sshCredentialFailure } from "@corbits-builder/plugin/tools";
import {
  isDeniedSshAddress,
  mediateHttp,
  mediateSsh,
  sshOrigin,
} from "./mediation.ts";

describe("mediateHttp", () => {
  const seen: {
    path: string;
    authorization: string | null;
    custom: string | null;
  }[] = [];
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        seen.push({
          path: url.pathname,
          authorization: request.headers.get("authorization"),
          custom: request.headers.get("x-api-key"),
        });
        if (url.pathname === "/moved")
          return new Response(null, {
            status: 302,
            headers: { location: "https://elsewhere.example/steal" },
          });
        return new Response("ok");
      },
    });
    origin = `http://127.0.0.1:${String(server.port)}`;
  });
  afterAll(() => server.stop(true));

  test("sends the bearer token to the pinned origin, resolving a relative path against it", async () => {
    const http = mediateHttp({ kind: "http", origin, token: "TOKEN" });
    const response = await http.fetch("/zones", {
      headers: { authorization: "Bearer caller-chosen" },
    });
    expect(await response.text()).toBe("ok");
    expect(seen.at(-1)).toMatchObject({
      path: "/zones",
      authorization: "Bearer TOKEN",
    });
  });

  test("refuses another origin before sending anything", async () => {
    const http = mediateHttp({ kind: "http", origin, token: "TOKEN" });
    const before = seen.length;
    expect(http.fetch("https://evil.example/zones")).rejects.toThrow("pinned");
    expect(http.fetch(new URL("/x", "http://127.0.0.1:1"))).rejects.toThrow(
      "pinned",
    );
    expect(seen.length).toBe(before);
  });

  test("hands a redirect back unfollowed, whatever the caller asked", async () => {
    const http = mediateHttp({ kind: "http", origin, token: "TOKEN" });
    const response = await http.fetch("/moved", { redirect: "follow" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://elsewhere.example/steal",
    );
  });

  test("an http-header credential sets its own header with its prefix", async () => {
    const http = mediateHttp({
      kind: "http-header",
      origin,
      header: "x-api-key",
      prefix: "Key",
      value: "VALUE",
    });
    await http.fetch(`${origin}/items`);
    expect(seen.at(-1)).toMatchObject({
      path: "/items",
      custom: "Key VALUE",
      authorization: null,
    });
  });

  test("a header value Headers refuses fails without quoting it", async () => {
    const http = mediateHttp({
      kind: "http-header",
      origin,
      header: "x-api-key",
      value: "SECRET\nInjected: yes",
    });
    const error = await http.fetch("/items").catch((caught: unknown) => caught);
    expect(String(error)).not.toContain("SECRET");
  });
});

const hostKeys = utils.generateKeyPairSync("ed25519");
const otherHostKeys = utils.generateKeyPairSync("ed25519");
const userKeys = utils.generateKeyPairSync("ed25519");

function fingerprintOf(publicKey: string) {
  const parsed = utils.parseKey(publicKey);
  if (parsed instanceof Error) throw parsed;
  return (
    "SHA256:" +
    createHash("sha256")
      .update(parsed.getPublicSSH())
      .digest("base64")
      .replace(/=+$/, "")
  );
}

// A server that accepts the user's key and answers a few commands itself, so the credential is
// observed over a real SSH connection.
function startSshServer(hostKey: string) {
  const authorized = utils.parseKey(userKeys.public);
  if (authorized instanceof Error) throw authorized;
  const seen = {
    commands: [] as string[],
    hangs: [] as { signals: string[]; closed: boolean }[],
  };
  // ssh2's server drops channel requests once a session's input has ended, so a signal request is
  // seen where it arrives on the wire.
  const debug = (message: string) => {
    const signal = /CHANNEL_REQUEST \(r:\d+, signal: (\w+)\)/.exec(message);
    const hang = seen.hangs.at(-1);
    if (signal && hang && !hang.closed) hang.signals.push(signal[1]!);
  };
  const server = new Server({ hostKeys: [hostKey], debug }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (context) => {
      if (
        context.method === "publickey" &&
        context.key.data.equals(authorized.getPublicSSH())
      )
        context.accept();
      else context.reject(["publickey"]);
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          const stream = acceptExec();
          seen.commands.push(info.command);
          if (info.command === "'hang'") {
            // Like a server that ignores signal requests: it runs until its session is closed.
            const hang = { signals: [] as string[], closed: false };
            seen.hangs.push(hang);
            stream.on("close", () => (hang.closed = true));
            stream.resume();
          } else if (info.command === "'count'") {
            let bytes = 0;
            stream.on("data", (chunk: Buffer) => (bytes += chunk.length));
            stream.on("end", () => {
              stream.write(String(bytes));
              stream.exit(0);
              stream.end();
            });
          } else if (info.command === "'fail'") {
            stream.stderr.write("it broke");
            stream.exit(7);
            stream.end();
          } else {
            stream.write("ran");
            stream.exit(0);
            stream.end();
          }
        });
      });
    });
  });
  return new Promise<{ port: number; seen: typeof seen; close(): void }>(
    (resolve) =>
      server.listen(0, "127.0.0.1", () =>
        resolve({
          port: (server.address() as AddressInfo).port,
          seen,
          close: () => server.close(),
        }),
      ),
  );
}

describe("mediateSsh", () => {
  let server: Awaited<ReturnType<typeof startSshServer>>;
  beforeAll(async () => {
    server = await startSshServer(hostKeys.private);
  });
  afterAll(() => server.close());

  const credential = (hostKey = fingerprintOf(hostKeys.public)) =>
    mediateSsh(
      {
        kind: "ssh",
        address: sshOrigin("127.0.0.1", server.port),
        user: "builder",
        privateKey: userKeys.private,
        hostKey,
      },
      { allowPrivateAddresses: true },
    );

  test("runs a command and returns its output and exit status", async () => {
    const ssh = credential();
    expect(ssh.address).toEqual({ host: "127.0.0.1", port: server.port });
    expect(await ssh.exec(["run"])).toEqual({
      code: 0,
      stdout: "ran",
      stderr: "",
    });
    expect(await ssh.exec(["fail"], { timeoutMs: 5000 })).toEqual({
      code: 7,
      stdout: "",
      stderr: "it broke",
    });
  });

  test("quotes each argument so none reaches the remote shell as syntax", async () => {
    await credential().exec(["echo", "a b", "it's; rm -rf /", "$(id)"]);
    expect(server.seen.commands.at(-1)).toBe(
      `'echo' 'a b' 'it'\\''s; rm -rf /' '$(id)'`,
    );
  });

  test("sends standard input, as bytes or text, and closes it", async () => {
    const ssh = credential();
    expect(
      (await ssh.exec(["count"], { stdin: new Uint8Array(300_000) })).stdout,
    ).toBe("300000");
    expect((await ssh.exec(["count"], { stdin: "héllo" })).stdout).toBe("6");
  });

  test("stops a command that outlives its timeout", async () => {
    const running = credential().exec(["hang"], { timeoutMs: 300 });
    const error = await running.catch((caught: unknown) => caught);
    expect(sshCredentialFailure(error)).toBe("timeout");
    const hang = server.seen.hangs.at(-1);
    for (let waited = 0; hang?.closed === false && waited < 500; waited += 20)
      await Bun.sleep(20);
    expect(hang).toEqual({ signals: ["KILL"], closed: true });
  });

  test("refuses a server presenting another host key, before signing in", async () => {
    const error = await credential(fingerprintOf(otherHostKeys.public))
      .exec(["run"])
      .catch((caught: unknown) => caught);
    expect(sshCredentialFailure(error)).toBe("host_key_changed");
  });

  test("refuses a private address unless the host allows them", async () => {
    const ssh = mediateSsh(
      {
        kind: "ssh",
        address: sshOrigin("127.0.0.1", server.port),
        user: "builder",
        privateKey: userKeys.private,
        hostKey: fingerprintOf(hostKeys.public),
      },
      { allowPrivateAddresses: false },
    );
    const error = await ssh.exec(["run"]).catch((caught: unknown) => caught);
    expect(sshCredentialFailure(error)).toBe("address_refused");
  });

  test("refuses a name when any address it resolves to is denied", async () => {
    const ssh = mediateSsh(
      {
        kind: "ssh",
        address: sshOrigin("server.example", 22),
        user: "builder",
        privateKey: userKeys.private,
        hostKey: fingerprintOf(hostKeys.public),
      },
      {
        allowPrivateAddresses: false,
        lookup: () =>
          Promise.resolve([
            { address: "93.184.216.34", family: 4 },
            { address: "169.254.169.254", family: 4 },
          ]),
      },
    );
    const error = await ssh.exec(["run"]).catch((caught: unknown) => caught);
    expect(sshCredentialFailure(error)).toBe("address_refused");
  });

  test("keeps the key out of an unreadable-key error", async () => {
    const ssh = mediateSsh(
      {
        kind: "ssh",
        address: sshOrigin("127.0.0.1", server.port),
        user: "builder",
        privateKey: "PRIVATE-KEY-MATERIAL",
        hostKey: fingerprintOf(hostKeys.public),
      },
      { allowPrivateAddresses: true },
    );
    const error = await ssh.exec(["run"]).catch((caught: unknown) => caught);
    expect(String(error)).toBe(
      "SshCredentialError: ssh credential: invalid_secret",
    );
    expect(sshCredentialFailure(error)).toBe("invalid_secret");
  });

  test("an empty command is refused", async () => {
    const error = await credential()
      .exec([])
      .catch((caught: unknown) => caught);
    expect(sshCredentialFailure(error)).toBe("invalid_command");
  });
});

describe("isDeniedSshAddress", () => {
  test("refuses addresses that are never a rented server, and allows public ones", () => {
    const denied = [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "169.254.169.254",
      "0.0.0.0",
      "::1",
      "fd00:ec2::254",
      "fe80::1",
      "::ffff:10.0.0.1",
      "::127.0.0.1",
      "64:ff9b::a00:1",
      "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "2002:7f00:1::1",
      "fec0::1",
      "192.88.99.1",
      "not-an-address",
    ];
    const allowed = [
      "93.184.216.34",
      "172.32.0.1",
      "8.8.8.8",
      "2606:4700::1111",
      "2a00:1450:4001:80b::200e",
    ];
    for (const address of [...denied, ...allowed])
      expect([address, isDeniedSshAddress(address)]).toEqual([
        address,
        denied.includes(address),
      ]);
  });
});
