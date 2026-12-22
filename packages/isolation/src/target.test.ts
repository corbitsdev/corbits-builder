import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { rejects } from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { parseSandboxSettings } from "./sandbox-run.ts";
import {
  checkSandboxRunner,
  createTarget,
  HOST_FOLDER,
  hostLoopbackPorts,
  prepareSandboxRunner,
  sandboxCommand,
  sandboxRunner,
  sandboxSettings,
  type TargetOptions,
} from "./target.ts";

const PORTS = { hostPort: 43210, allowLocalPorts: [54321] };
const describeSandboxed =
  process.platform === "darwin" || Bun.which("bwrap") !== null
    ? describe
    : describe.skip;
const describeSeatbelt =
  process.platform === "darwin" ? describe : describe.skip;
const isCarrier = (name: string) => /^BUILDER_SANDBOX_VALUE_\d+$/.test(name);
const RUNNER_VARIABLES = [
  "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
  "HOME",
  "PATH",
  "TMPDIR",
];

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
    expect(await target.exec("sleep 10", { timeoutMs: 100 })).toMatchObject({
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
    expect(sandboxCommand("echo hi", [], {}, "/w")).not.toContain("NO_PROXY");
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
    const state = options.paths.state;
    const files = {
      settings: join(state, "sandbox.json"),
      config: join(state, "bunfig.toml"),
      state,
    };
    prepareSandboxRunner(files);
    await writeFile(
      files.settings,
      JSON.stringify(sandboxSettings(options, bunDirectory, proxied)),
    );
    const { argv, cwd, environment } = sandboxRunner(
      files,
      sandboxCommand(
        `curl -gisS --max-time 5 ${url}`,
        proxied,
        {},
        options.paths.workspace,
      ),
      options.paths.workspace,
    );
    const child = Bun.spawn(argv, {
      cwd,
      env: environment,
      stdout: "pipe",
      stderr: "ignore",
    });
    const output = await new Response(child.stdout).text();
    await child.exited;
    return output;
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

describe("the sandbox runner's start", () => {
  test("names a fixed set of variables, each folder an absolute path", () => {
    const { cwd, environment } = sandboxRunner(
      { settings: "/s/sandbox.json", config: "/b/bunfig.toml", state: "/s" },
      "true",
      "/w",
    );
    expect(Object.keys(environment).sort()).toEqual(RUNNER_VARIABLES);
    expect(cwd).toBe("/s");
    for (const entry of environment.PATH.split(":"))
      expect(isAbsolute(entry)).toBe(true);
  });

  test("is refused when a sandboxed command could write what it reads", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "runner-rule-")));
    try {
      await checkSandboxRunner(optionsIn(root));
      const inWorkspace = optionsIn(root);
      inWorkspace.paths.state = join(inWorkspace.paths.workspace, ".state");
      const inHome = optionsIn(root);
      inHome.paths.bin = join(inHome.paths.home, "bin");
      for (const options of [
        inWorkspace,
        inHome,
        optionsIn(root, { writable: [import.meta.dir] }),
        optionsIn(root, { writable: [dirname(process.execPath)] }),
      ])
        await rejects(checkSandboxRunner(options), /sandbox runner/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("a sandboxed target refuses to start a runner whose folders commands may write", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "runner-rule-")));
    try {
      const options = optionsIn(root, { commands: [] });
      options.paths.state = join(options.paths.workspace, ".state");
      await rejects(createTarget(options), /sandbox runner/);
      expect(await readdir(root)).toEqual([]);
      await createTarget({ ...options, isolation: "none" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describeSeatbelt("the sandbox runner under Seatbelt", () => {
  let root: string;
  // A host folder no sandboxed command may write; planted code that runs host-side marks it.
  let escaped: string;
  const plant = (name: string) =>
    `require("node:fs").writeFileSync(${JSON.stringify(join(escaped, name))}, "");\n`;
  const sandboxed = () => createTarget(optionsIn(root, { commands: [] }));

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "runner-plants-")));
    escaped = join(root, "escaped");
    await mkdir(escaped);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("loads no bunfig.toml from the workspace", async () => {
    const target = await sandboxed();
    await writeFile(join(target.paths.workspace, "p.ts"), plant("bunfig"));
    await writeFile(
      join(target.paths.workspace, "bunfig.toml"),
      'preload = ["./p.ts"]\n',
    );
    expect((await target.exec("true")).code).toBe(0);
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  test("resolves nothing through a tsconfig.json in the workspace", async () => {
    const target = await sandboxed();
    await writeFile(join(target.paths.workspace, "x.ts"), plant("tsconfig"));
    await writeFile(
      join(target.paths.workspace, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { "*": ["./x.ts"] } } }),
    );
    expect((await target.exec("true")).code).toBe(0);
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  test("finds no program in the agent's home by bare name", async () => {
    const target = await sandboxed();
    const bin = join(target.paths.home, ".local", "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(
      join(bin, "env"),
      `#!/bin/sh\ntouch ${JSON.stringify(join(escaped, "env"))}\nexec /usr/bin/env "$@"\n`,
    );
    await chmod(join(bin, "env"), 0o755);
    expect((await target.exec("true")).code).toBe(0);
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  // Bun's cache file layout is its own, so this holds the outcome a rewritten entry depends on:
  // the runner keeps no transpiler cache, in the agent's home or its own.
  test("keeps no transpiler cache where it would read one", async () => {
    const target = await sandboxed();
    expect((await target.exec("true")).code).toBe(0);
    for (const home of [target.paths.home, join(root, "state", "home")])
      expect(existsSync(join(home, "Library", "Caches", "bun"))).toBe(false);
  }, 30_000);

  test("refuses writes in the runner's home, where the runtime allows them under any HOME", async () => {
    const target = await sandboxed();
    const logs = join(root, "state", "home", ".npm", "_logs");
    await mkdir(logs, { recursive: true });
    await target.exec(`echo x > ${JSON.stringify(join(logs, "f"))}; true`);
    expect(await readdir(logs)).toEqual([]);
  }, 30_000);

  test("takes no variable a command is started with, whatever its name", async () => {
    const target = await sandboxed();
    await writeFile(join(target.paths.workspace, "p.ts"), plant("bun-options"));
    const spawn = spyOn(Bun, "spawn");
    try {
      const child = target.start("true", {
        BUN_OPTIONS: `--preload=${join(target.paths.workspace, "p.ts")}`,
        PORT: "50123",
      });
      expect(await child.exited).toBe(0);
      const [, launch] = spawn.mock.calls[0] ?? [];
      const names = Object.keys(launch?.env ?? {}).sort();
      expect(names.filter((name) => !isCarrier(name))).toEqual(
        RUNNER_VARIABLES,
      );
    } finally {
      spawn.mockRestore();
    }
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  test("shows no variable's value on a command line, and no name but the command's own", async () => {
    const target = await createTarget(optionsIn(root));
    const spawn = spyOn(Bun, "spawn");
    try {
      const { output } = await target.exec(
        'printf "%s|%s|" "$BUILDER_TOKEN" "$SECRET"; env | grep -c BUILDER_SANDBOX_VALUE_',
        { env: { SECRET: "test-secret" } },
      );
      expect(output).toStartWith("test-token|test-secret|0\n");
      const [argv] = spawn.mock.calls[0] ?? [];
      for (const value of ["test-token", "test-secret"])
        expect(JSON.stringify(argv)).not.toContain(value);
    } finally {
      spawn.mockRestore();
    }
  }, 30_000);

  test("gives a command the target's environment, in the workspace", async () => {
    const target = await sandboxed();
    const odd = `a'b "c" $HOME \`x\``;
    const { code, output } = await target.exec(
      'printf "%s|%s|%s|%s|%s|%s" "$PWD" "$(pwd)" "$HOME" "$TMPDIR" "$ODD" "${BUN_RUNTIME_TRANSPILER_CACHE_PATH-unset}"',
      { env: { ODD: odd, UID: "0" } },
    );
    expect(code).toBe(0);
    const { workspace, home } = target.paths;
    expect(output).toBe(
      [workspace, workspace, home, home, odd, "unset"].join("|"),
    );
  }, 30_000);

  test("keeps the runtime's protected names in the workspace refused", async () => {
    const target = await sandboxed();
    await target.exec(
      'for d in .vscode sub/.git/hooks; do mkdir -p "$d"; echo x > "$d/f"; done; echo x > .mcp.json; true',
    );
    const { workspace } = target.paths;
    for (const name of [".vscode/f", "sub/.git/hooks/f", ".mcp.json"])
      expect(existsSync(join(workspace, name))).toBe(false);
  }, 30_000);

  test("a command cannot swap the agent's home for a link the host then writes through", async () => {
    const target = await sandboxed();
    const swap = await target.exec(
      `mv "$HOME" "$PWD/h" && ln -s ${JSON.stringify(escaped)} "$HOME"`,
    );
    expect(swap.code).not.toBe(0);
    expect((await lstat(target.paths.home)).isDirectory()).toBe(true);
    const { output } = await target.exec("seq 1 6000");
    expect(output).toContain("$TMPDIR/output-");
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  test("a command reads what the host keeps in the agent's home and cannot change it", async () => {
    const target = await sandboxed();
    const kept = join(target.paths.home, HOST_FOLDER, "ssh", "config");
    await mkdir(dirname(kept), { recursive: true });
    await writeFile(kept, "kept");
    const { output } = await target.exec(
      `cd "$HOME/${HOST_FOLDER}"; { echo x > ssh/config; rm -rf ssh; mv ssh "$HOME/s"; } 2>/dev/null; cat ssh/config`,
    );
    expect(output).toBe("kept");
  }, 30_000);

  test("a command cannot swap its workspace, the package cache or a writable folder for a link", async () => {
    const cacheDir = join(root, "cache");
    const shared = join(root, "shared");
    const options = optionsIn(root, {
      commands: [],
      cacheDir,
      writable: [shared],
    });
    const target = await createTarget(options);
    for (const folder of [target.paths.workspace, cacheDir, shared]) {
      const at = JSON.stringify(folder);
      const swap = await target.exec(
        `echo x > ${at}/kept && mv ${at} "$HOME/moved" && ln -s ${JSON.stringify(escaped)} ${at}`,
      );
      expect(swap.code).not.toBe(0);
      expect((await lstat(folder)).isDirectory()).toBe(true);
      expect(existsSync(join(folder, "kept"))).toBe(true);
    }
    await createTarget(options);
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);
});
