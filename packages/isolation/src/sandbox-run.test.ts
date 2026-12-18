import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  injectAllowedLocalPorts,
  isAllowedSandboxHost,
  parseSandboxSettings,
} from "./sandbox-run.ts";
import { parseHandler } from "./sandbox-runner.ts";
import { createTarget, targetSocketPath } from "./target.ts";

const BASE_SETTINGS = {
  filesystem: {
    denyRead: [],
    allowRead: ["/tmp"],
    allowWrite: ["/tmp"],
    denyWrite: [],
  },
  network: {
    allowedDomains: [],
    deniedDomains: [],
    allowUnixSockets: ["/tmp"],
    allowAllUnixSockets: false,
    allowLocalBinding: false,
  },
};

describe("isAllowedSandboxHost legacy IPv4 protection", () => {
  test("fails closed on non-canonical IPv4 notations while allowing legitimate numeric-prefix domains", () => {
    for (const denied of [
      "167772160",
      "2130706433",
      "0x7f000001",
      "127.1",
      "10.0.1",
      "0177.0.0.1",
    ]) {
      expect(isAllowedSandboxHost(denied)).toBe(false);
    }
    for (const allowed of ["1password.com", "3m.com"]) {
      expect(isAllowedSandboxHost(allowed)).toBe(true);
    }
  });
});

describe("parseHandler", () => {
  test("handles method shorthands starting with 'function' prefix alongside function expressions", async () => {
    const method = await parseHandler(
      'functionality(args) { return `ok:${String(args["v"])}`; }',
    );
    expect(await method({ v: 1 }, {} as never)).toBe("ok:1");

    const asyncMethod = await parseHandler(
      'async functionality(args) { return `async:${String(args["v"])}`; }',
    );
    expect(await asyncMethod({ v: 2 }, {} as never)).toBe("async:2");

    const fnExpr = await parseHandler(
      'function(args) { return `fn:${String(args["v"])}`; }',
    );
    expect(await fnExpr({ v: 3 }, {} as never)).toBe("fn:3");

    const asyncFnExpr = await parseHandler(
      'async function(args) { return `afn:${String(args["v"])}`; }',
    );
    expect(await asyncFnExpr({ v: 4 }, {} as never)).toBe("afn:4");
  });
});

describe("parseSandboxSettings", () => {
  test("extracts valid allowLocalPorts and strips it before schema parsing", () => {
    const parsed = parseSandboxSettings({
      ...BASE_SETTINGS,
      allowLocalPorts: [43210, 43210, 54321],
    });
    expect(parsed.allowLocalPorts).toEqual([43210, 54321]);
    expect(parsed.config.network?.allowLocalBinding).toBe(false);
    expect("allowLocalPorts" in parsed.config).toBe(false);
  });

  test("defaults allowLocalPorts to empty when omitted", () => {
    const parsed = parseSandboxSettings(BASE_SETTINGS);
    expect(parsed.allowLocalPorts).toEqual([]);
  });

  test("accepts offline network settings with wildcard deny, reason, and strictAllowlist", () => {
    const parsed = parseSandboxSettings({
      ...BASE_SETTINGS,
      network: {
        ...BASE_SETTINGS.network,
        deniedDomains: ["*"],
        deniedDomainReasons: {
          "*": "This agent works offline.",
        },
        strictAllowlist: true,
      },
    });
    expect(parsed.config.network?.deniedDomains).toEqual(["*"]);
    expect(parsed.config.network?.strictAllowlist).toBe(true);
  });

  test("fails closed on invalid allowLocalPorts entries", () => {
    for (const invalid of [
      "43210",
      [0],
      [-1],
      [65536],
      [12.5],
      ["43210"],
      [Number.NaN],
    ]) {
      expect(() =>
        parseSandboxSettings({ ...BASE_SETTINGS, allowLocalPorts: invalid }),
      ).toThrow();
    }
  });
});

describe("injectAllowedLocalPorts", () => {
  const sampleWrapped =
    "env SANDBOX_RUNTIME=1 /usr/bin/sandbox-exec -p '(version 1)\n(deny default)\n\n; Network\n(allow network-outbound (remote ip \"localhost:51000\"))\n\n; File read\n(allow file-read*)' /bin/sh -c 'echo \"; File read\"'";

  test("returns wrapped command unchanged when no ports are requested", () => {
    expect(injectAllowedLocalPorts(sampleWrapped, [])).toBe(sampleWrapped);
  });

  test("injects outbound-only single-port Seatbelt rules without binding or wildcard access", () => {
    const injected = injectAllowedLocalPorts(sampleWrapped, [49152]);
    expect(injected).toContain(
      '(allow network-outbound (remote ip "localhost:49152"))\n; File read\n',
    );
    expect(injected).not.toContain("network-bind");
    expect(injected).not.toContain("network-inbound");
    expect(injected).not.toContain("localhost:*");
    // User command text after /bin/sh -c stays untouched.
    expect(injected.endsWith("'/bin/sh' -c 'echo \"; File read\"'")).toBe(
      false,
    );
    expect(injected.endsWith("/bin/sh -c 'echo \"; File read\"'")).toBe(true);
  });

  test("fails closed when the wrapped command has no Seatbelt profile", () => {
    expect(() =>
      injectAllowedLocalPorts("/bin/sh -c 'echo hi'", [49152]),
    ).toThrow(/no macOS Seatbelt profile/);
  });

  test("fails closed when the Seatbelt profile is missing the expected boundary", () => {
    const malformed =
      "/usr/bin/sandbox-exec -p '(version 1)\n(deny default)' /bin/sh -c 'echo hi'";
    expect(() => injectAllowedLocalPorts(malformed, [49152])).toThrow(
      /missing expected network boundary/,
    );
  });
});

const describeMacSeatbelt =
  process.platform === "darwin" ? describe : describe.skip;

describeMacSeatbelt(
  "macOS Seatbelt per-target port and Unix socket isolation",
  () => {
    let root: string;
    let socketsRoot: string;
    let allowedServer: ReturnType<typeof Bun.serve>;
    let deniedServer: ReturnType<typeof Bun.serve>;
    let allowedUnixServer: Server;
    let siblingUnixServer: Server;
    let allowedUnixPath: string;
    let siblingUnixPath: string;

    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), "sbx-port-"));
      socketsRoot = await mkdtemp(join(tmpdir(), "bsx-"));
      allowedServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response("allowed-ok"),
      });
      deniedServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response("denied-should-not-reach"),
      });
      const allowedDir = dirname(targetSocketPath(socketsRoot, "t1"));
      const siblingDir = dirname(targetSocketPath(socketsRoot, "t2"));
      await Bun.$`mkdir -p ${allowedDir} ${siblingDir}`.quiet();
      allowedUnixPath = join(allowedDir, "r-test.sock");
      siblingUnixPath = join(siblingDir, "r-other.sock");

      const startUnixEcho = (path: string, message: string) =>
        new Promise<Server>((resolve, reject) => {
          const server = createServer((socket) => {
            socket.end(message);
          });
          if (server instanceof EventEmitter) server.on("error", reject);
          server.listen(path, () => resolve(server));
        });

      allowedUnixServer = await startUnixEcho(
        allowedUnixPath,
        "unix-relay-ok\n",
      );
      siblingUnixServer = await startUnixEcho(
        siblingUnixPath,
        "sibling-should-not-reach\n",
      );
    });

    afterAll(async () => {
      void allowedServer.stop(true);
      void deniedServer.stop(true);
      await new Promise<void>((resolve) =>
        allowedUnixServer.close(() => resolve()),
      );
      await new Promise<void>((resolve) =>
        siblingUnixServer.close(() => resolve()),
      );
      await rm(root, { recursive: true, force: true });
      await rm(socketsRoot, { recursive: true, force: true });
    });

    test("allows only the single configured loopback port and per-target Unix socket while failing closed on other targets and local binding", async () => {
      const allowedPort = allowedServer.port;
      const deniedPort = deniedServer.port;
      if (allowedPort === undefined || deniedPort === undefined) {
        throw new Error("Expected ephemeral loopback ports for test servers");
      }

      const target = await createTarget({
        paths: {
          workspace: join(root, "workspace"),
          home: join(root, "home"),
          bin: join(root, "bin"),
          state: join(root, "state"),
          socket: targetSocketPath(socketsRoot, "t1"),
        },
        commands: [],
        token: "test-token",
        isolation: "sandbox",
        allowLocalBinding: false,
        allowLocalPorts: [allowedPort],
      });

      // 1. Allowed single loopback port succeeds (curl and Bun fetch).
      const allowedCurl = await target.exec(
        `curl -sf --max-time 5 http://127.0.0.1:${String(allowedPort)}/ping`,
      );
      expect(allowedCurl.code).toBe(0);
      expect(allowedCurl.output.trim()).toBe("allowed-ok");

      const allowedFetch = await target.exec(
        `bun -e 'const r = await fetch("http://127.0.0.1:${String(allowedPort)}/ping"); console.log(await r.text());'`,
      );
      expect(allowedFetch.code).toBe(0);
      expect(allowedFetch.output.trim()).toBe("allowed-ok");

      // 2. Non-allowed loopback port fails closed under Seatbelt.
      const deniedCurl = await target.exec(
        `curl -sf --max-time 3 http://127.0.0.1:${String(deniedPort)}/ping`,
      );
      expect(deniedCurl.code).not.toBe(0);
      expect(deniedCurl.output).not.toContain("denied-should-not-reach");

      // 3. Local binding remains blocked (allowLocalBinding: false).
      const bindAttempt = await target.exec(
        `bun -e 'Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("no") })'`,
      );
      expect(bindAttempt.code).not.toBe(0);

      // 4. Per-target Unix socket (used by SSH ProxyCommand nc -U) succeeds.
      const allowedUnix = await target.exec(`nc -U '${allowedUnixPath}'`);
      expect(allowedUnix.code).toBe(0);
      expect(allowedUnix.output.trim()).toBe("unix-relay-ok");

      // 5. Sibling target's Unix socket fails closed.
      const siblingUnix = await target.exec(`nc -U '${siblingUnixPath}'`);
      expect(siblingUnix.code).not.toBe(0);
      expect(siblingUnix.output).not.toContain("sibling-should-not-reach");
    }, 30_000);

    test("blocks outbound internet when network is 'none' while keeping allowLocalPorts and per-target Unix socket open", async () => {
      const allowedPort = allowedServer.port;
      if (allowedPort === undefined) {
        throw new Error("Expected ephemeral loopback port for test server");
      }

      const offlineTarget = await createTarget({
        paths: {
          workspace: join(root, "offline-workspace"),
          home: join(root, "offline-home"),
          bin: join(root, "offline-bin"),
          state: join(root, "offline-state"),
          socket: targetSocketPath(socketsRoot, "t1"),
        },
        commands: [],
        token: "test-token",
        isolation: "sandbox",
        allowLocalBinding: false,
        allowLocalPorts: [allowedPort],
        network: "none",
      });

      // 1. Outbound internet fails closed.
      const egress = await offlineTarget.exec(
        "curl -sf --max-time 5 https://example.com",
      );
      expect(egress.code).not.toBe(0);

      // 2. Allowed loopback port still succeeds.
      const allowedCurl = await offlineTarget.exec(
        `curl -sf --max-time 5 http://127.0.0.1:${String(allowedPort)}/ping`,
      );
      expect(allowedCurl.code).toBe(0);
      expect(allowedCurl.output.trim()).toBe("allowed-ok");

      // 3. Per-target Unix socket still succeeds.
      const allowedUnix = await offlineTarget.exec(
        `nc -U '${allowedUnixPath}'`,
      );
      expect(allowedUnix.code).toBe(0);
      expect(allowedUnix.output.trim()).toBe("unix-relay-ok");
    }, 30_000);
  },
);
