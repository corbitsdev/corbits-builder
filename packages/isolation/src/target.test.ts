import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseSandboxSettings } from "./sandbox-run.ts";
import {
  createTarget,
  hostLoopbackPorts,
  sandboxCommand,
  sandboxSettings,
  type TargetOptions,
} from "./target.ts";

/** Windows has no `sleep`, and Bun's shell has none either, so there Bun itself waits. */
function sleepCommand(seconds: number): string {
  return process.platform === "win32"
    ? `"${process.execPath}" -e "setTimeout(() => {}, ${String(seconds * 1000)})"`
    : `sleep ${String(seconds)}`;
}

const PORTS = { hostPort: 43210, allowLocalPorts: [54321] };
const RUNNER = join(import.meta.dir, "sandbox-run.ts");
const describeSandboxed =
  process.platform === "darwin" || Bun.which("bwrap") !== null
    ? describe
    : describe.skip;

function optionsIn(
  root: string,
  extra: Partial<TargetOptions> = {},
): TargetOptions {
  return {
    paths: {
      workspace: join(root, "workspace"),
      home: join(root, "home"),
      bin: join(root, "bin"),
      state: join(root, "state"),
      socket: join(root, "sock", "s.sock"),
    },
    commands: ["builder"],
    token: "test-token",
    ...extra,
  };
}

const settingsFor = (
  extra: Partial<TargetOptions>,
  proxied: readonly number[],
) =>
  parseSandboxSettings(
    sandboxSettings(optionsIn("/tmp/t", extra), "/opt/bun/bin", proxied),
  );

const proxiedSettingsFor = (extra: Partial<TargetOptions>) =>
  settingsFor(extra, hostLoopbackPorts(optionsIn("/tmp/t", extra)));

function serve(body: string) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(body),
  });
  if (server.port === undefined) throw new Error("expected a loopback port");
  return { port: server.port, stop: () => server.stop(true) };
}

describe("command timeout", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "target-timeout-"));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("stops a command that outlives its timeout", async () => {
    const target = await createTarget(optionsIn(root, { isolation: "none" }));
    expect(
      await target.exec(sleepCommand(10), { timeoutMs: 100 }),
    ).toMatchObject({
      timedOut: true,
    });
  });
});

describe("sandbox loopback policy", () => {
  test("proxied targets allow the exact bridge and forwarder ports", () => {
    const { network } = proxiedSettingsFor(PORTS).config;
    expect(network.allowedDomains).toEqual([
      "127.0.0.1:43210",
      "127.0.0.1:54321",
    ]);
    expect(network.allowLocalBinding).toBe(false);
    expect(network.allowAllUnixSockets).toBe(false);
  });

  test("a target without a bridge or forwarder allows no loopback port and keeps NO_PROXY", () => {
    expect(proxiedSettingsFor({}).config.network.allowedDomains).toEqual([]);
    expect(sandboxCommand("echo hi", [])).toBe("echo hi");
  });

  test("offline proxied targets block with the strict allowlist, not a deny that outranks it", () => {
    const { network } = proxiedSettingsFor({
      ...PORTS,
      network: "none",
    }).config;
    expect(network.deniedDomains).toEqual([]);
    expect(network.strictAllowlist).toBe(true);
  });

  test("offline targets without proxied ports keep the wildcard deny and direct ports", () => {
    const { config, allowLocalPorts } = settingsFor(
      { ...PORTS, network: "none" },
      [],
    );
    expect(config.network.allowedDomains).toEqual([]);
    expect(config.network.deniedDomains).toEqual(["*"]);
    expect(allowLocalPorts).toEqual(PORTS.allowLocalPorts);
  });

  test("an out-of-range bridge port fails closed", () => {
    for (const hostPort of [0, 65536])
      expect(() => proxiedSettingsFor({ hostPort })).toThrow();
  });
});

describeSandboxed("temporary files in the sandbox", () => {
  test("stay in the target's home, never in the folder every project shares", async () => {
    const made = await mkdtemp(join(tmpdir(), "sbx-tmp-"));
    const root = await realpath(made);
    const shared = `/tmp/claude/${basename(root)}`;
    try {
      const target = await createTarget(optionsIn(root, { commands: [] }));
      const { output } = await target.exec("seq 1 6000");
      const log = /\$TMPDIR\/output-\S+/.exec(output)?.[0];
      const lines = await target.exec(`wc -l < "${String(log)}"`);
      expect(lines.output.trim()).toBe("6000");
      const leak = await target.exec(`mkdir -p /tmp/claude; touch ${shared}`);
      expect(leak.code).not.toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(shared, { force: true });
    }
  }, 60_000);
});

// Runs the Linux settings through the runtime's real proxy, which is the same code on both
// platforms. On macOS, Seatbelt stands in for bubblewrap in closing the direct route.
describeSandboxed("Linux loopback policy in the sandbox proxy", () => {
  let root: string;
  let bridge: ReturnType<typeof serve>;
  let forwarder: ReturnType<typeof serve>;
  let other: ReturnType<typeof serve>;

  /** The response with its headers, so a policy denial is told apart from a failed dial. */
  const request = async (url: string, extra: Partial<TargetOptions>) => {
    const options = optionsIn(root, {
      hostPort: bridge.port,
      allowLocalPorts: [forwarder.port],
      ...extra,
    });
    const proxied = hostLoopbackPorts(options);
    const bunDirectory = dirname(await realpath(process.execPath));
    const settingsPath = join(root, "sandbox.json");
    await writeFile(
      settingsPath,
      JSON.stringify(sandboxSettings(options, bunDirectory, proxied)),
    );
    const command = sandboxCommand(`curl -gisS --max-time 5 ${url}`, proxied);
    const result =
      await Bun.$`${process.execPath} --no-env-file ${RUNNER} ${settingsPath} ${command}`
        .cwd(options.paths.workspace)
        .nothrow()
        .quiet();
    return result.stdout.toString();
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "sbx-linux-"));
    for (const folder of ["workspace", "home", "bin", "sock"])
      await mkdir(join(root, folder));
    bridge = serve("bridge-ok");
    forwarder = serve("forwarder-ok");
    other = serve("leaked");
  });

  afterAll(async () => {
    await Promise.all([bridge.stop(), forwarder.stop(), other.stop()]);
    await rm(root, { recursive: true, force: true });
  });

  for (const network of [{}, { network: "none" }] as const)
    test(`reaches only the exact address and ports with ${JSON.stringify(network)}`, async () => {
      const at = (host: string, port: number) =>
        request(`http://${host}:${String(port)}/`, network);
      expect(await at("127.0.0.1", forwarder.port)).toContain("forwarder-ok");
      // Numeric spellings of 127.0.0.1 are the same address, so they share its allowed ports only.
      for (const host of ["127.0.0.1", "127.1", "2130706433"]) {
        expect(await at(host, bridge.port)).toContain("bridge-ok");
        expect(await at(host, other.port)).toContain("blocked");
      }
      for (const host of ["localhost", "app.localhost", "127.0.0.2", "[::1]"])
        for (const { port } of [bridge, forwarder, other])
          expect(await at(host, port)).toContain("blocked");
    }, 60_000);

  test("offline targets reach allowed ports 80 and 443 and no other host on them", async () => {
    const offline = { allowLocalPorts: [80, 443], network: "none" } as const;
    for (const port of ["80", "443"]) {
      // Nothing needs to listen there: any answer but the policy's own means the port is open.
      const allowed = await request(`http://127.0.0.1:${port}/`, offline);
      expect(allowed).toStartWith("HTTP/1.1 ");
      expect(allowed).not.toContain("blocked");
      for (const host of ["example.com", "1.1.1.1", "localhost", "127.0.0.2"])
        expect(await request(`http://${host}:${port}/`, offline)).toContain(
          "blocked",
        );
    }
  }, 60_000);
});
