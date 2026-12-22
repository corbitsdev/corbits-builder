import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CredentialDeclaration } from "@corbits-builder/plugin";
import {
  Forwarder,
  relayTo,
  sshProxyCommand,
  writeSshConfig,
} from "./forward.ts";

describe("Forwarder", () => {
  let upstream: ReturnType<typeof Bun.serve>;
  let forwarder: Forwarder;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "fwd-test-"));
    upstream = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        Response.json({
          auth: request.headers.get("authorization"),
          path: new URL(request.url).pathname,
        }),
    });
    const declared = (
      plugin: string,
    ): Readonly<Record<string, CredentialDeclaration>> => {
      if (plugin === "cloudflare") {
        return {
          cloudflare: {
            about: "Cloudflare API token",
            origin: `http://127.0.0.1:${String(upstream.port)}`,
            sends: "bearer",
            screen: "account",
          },
        };
      }
      if (plugin === "server") {
        return {
          server: {
            about: "Server SSH key",
            sends: "ssh",
            screen: "connect",
          },
        };
      }
      return {};
    };
    forwarder = new Forwarder(
      {
        resolve: async () => ({
          sends: "http",
          origin: `http://127.0.0.1:${String(upstream.port)}`,
          headers: { authorization: "Bearer test-secret-token" },
        }),
        has: () => true,
        runKey: async () => "ssh-ed25519 AAAA",
        bindRunKey: async () => ({
          publicKey: "ssh-ed25519 AAAA",
          state: "bound",
        }),
        forgetRunKey: async () => {},
      },
      declared,
    );
  });

  afterAll(async () => {
    forwarder.stop();
    void upstream.stop(true);
    await rm(root, { recursive: true, force: true });
  });

  test("portsFor exposes only the single forwarder port for plugins that declare credentials", () => {
    const ports = forwarder.portsFor("cloudflare");
    expect(ports).toHaveLength(1);
    const [port] = ports;
    expect(port).toBeGreaterThan(0);
    expect(forwarder.portsFor("coder")).toEqual([]);
  });

  test("forwards GET requests with the stored bearer header and revokes access on close", async () => {
    const access = forwarder.grant({
      tenantId: "tenant-1",
      plugin: "cloudflare",
      home: join(root, "home"),
      sockets: join(root, "sockets"),
      record: async () => {},
    });
    expect(access).toBeDefined();
    const match = access?.note.match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/);
    expect(match).not.toBeNull();
    const base = match?.[0] ?? "";

    const response = await fetch(`${base}/client/v4/accounts`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-builder-credential")).toBe("added");
    const body = await response.json();
    expect(body).toEqual({
      auth: "Bearer test-secret-token",
      path: "/client/v4/accounts",
    });

    await access?.close();
    const afterClose = await fetch(`${base}/client/v4/accounts`);
    expect(afterClose.status).toBe(404);
  });

  test("ssh grant note uses $HOME/.host/ssh/config and separates rsync -e from scp -F", async () => {
    const access = forwarder.grant({
      tenantId: "tenant-1",
      plugin: "server",
      home: join(root, "home"),
      sockets: join(root, "sockets"),
      record: async () => {},
    });
    expect(access?.note).toContain(
      `ssh -F "$HOME/.host/ssh/config" server '<command>', rsync -e "ssh -F $HOME/.host/ssh/config" to server:<path>, or scp -F "$HOME/.host/ssh/config" to server:<path>.`,
    );
    expect(access?.note).not.toContain("~/.host/ssh/config");
    await access?.close();
  });
});

describe("SSH Unix socket relay", () => {
  let root: string;
  let tcpTarget: Server;
  let tcpPort: number;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ssh-relay-"));
    tcpTarget = createServer((socket) => {
      socket.on("data", (chunk) => {
        socket.write(`echo:${chunk.toString("utf8")}`);
        socket.end();
      });
    });
    await new Promise<void>((resolve) =>
      tcpTarget.listen(0, "127.0.0.1", () => resolve()),
    );
    const address = tcpTarget.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected TCP address for mock SSH target");
    }
    tcpPort = address.port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => tcpTarget.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  test("relays bytes over a Unix domain socket to the target TCP port without binding a local TCP port", async () => {
    const relaySocket = join(root, "r-test.sock");
    const { relay, sockets } = await relayTo(relaySocket, "127.0.0.1", tcpPort);
    expect(relay.address()).toBe(relaySocket);

    const received = await new Promise<string>((resolve, reject) => {
      const client = connect(relaySocket);
      let data = "";
      client.on("connect", () => client.write("SSH-2.0-test"));
      client.on("data", (chunk) => {
        data += chunk.toString("utf8");
      });
      client.on("end", () => resolve(data));
      client.on("error", reject);
    });
    expect(received).toBe("echo:SSH-2.0-test");

    for (const active of sockets) active.destroy();
    sockets.clear();
    await new Promise<void>((resolve) => relay.close(() => resolve()));
  });

  test("sshProxyCommand escapes single quotes and OpenSSH percent tokens", () => {
    expect(sshProxyCommand("/tmp/bsock/t1/r-1234.sock")).toBe(
      "nc -U '/tmp/bsock/t1/r-1234.sock'",
    );
    expect(sshProxyCommand("/tmp/a'b/%h/r.sock")).toBe(
      "nc -U '/tmp/a'\\''b/%%h/r.sock'",
    );
  });
});

describe("writeSshConfig", () => {
  const relay = { entry: "Host server", knownHost: "server ssh-ed25519 AAAA" };

  test("writes where commands may not, whatever they left at .ssh", async () => {
    const home = await mkdtemp(join(tmpdir(), "ssh-home-"));
    try {
      const elsewhere = join(home, "elsewhere");
      await mkdir(elsewhere);
      await symlink(elsewhere, join(home, ".ssh"));
      await writeSshConfig(home, [relay]);
      const folder = join(home, ".host", "ssh");
      expect(await readFile(join(folder, "config"), "utf8")).toBe(
        "Host server\n",
      );
      expect((await stat(join(folder, "config"))).mode & 0o777).toBe(0o600);
      expect(await readdir(elsewhere)).toEqual([]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  test("refuses a linked ssh folder, config or known_hosts and writes nothing through it", async () => {
    const root = await mkdtemp(join(tmpdir(), "ssh-links-"));
    const elsewhere = join(root, "elsewhere");
    try {
      await mkdir(elsewhere);
      await writeFile(join(elsewhere, "config"), "kept\n");
      const linkedFolder = join(root, "folder");
      await mkdir(join(linkedFolder, ".host"), { recursive: true });
      await symlink(elsewhere, join(linkedFolder, ".host", "ssh"));
      await rejects(writeSshConfig(linkedFolder, [relay]));
      for (const name of ["config", "known_hosts"]) {
        const home = join(root, name);
        await mkdir(join(home, ".host", "ssh"), { recursive: true });
        await symlink(join(elsewhere, name), join(home, ".host", "ssh", name));
        await rejects(writeSshConfig(home, [relay]));
      }
      expect((await readdir(elsewhere)).sort()).toEqual(["config"]);
      expect(await readFile(join(elsewhere, "config"), "utf8")).toBe("kept\n");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
