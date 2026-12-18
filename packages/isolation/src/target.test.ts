import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { DOCUMENTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import { rejects } from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { serveTarget } from "./host.ts";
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
  targetRunnerFiles,
  type TargetOptions,
} from "./target.ts";

/** Windows has no `sleep`, and Bun's shell has none either, so there Bun itself waits. */
function sleepCommand(seconds: number): string {
  return process.platform === "win32"
    ? `"${process.execPath}" -e "setTimeout(() => {}, ${String(seconds * 1000)})"`
    : `sleep ${String(seconds)}`;
}

const PORTS = { hostPort: 43210, allowLocalPorts: [54321] };
const describeSandboxed =
  process.platform === "darwin" || Bun.which("bwrap") !== null
    ? describe
    : describe.skip;
const describeSeatbelt =
  process.platform === "darwin" ? describe : describe.skip;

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

describe("a target run as the person", () => {
  let root: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "target-login-")));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("takes their HOME and PATH, keeps its own TMPDIR and commands, and nothing of the server's", async () => {
    const home = join(root, "person");
    await mkdir(home);
    const options = optionsIn(root, {
      isolation: "none",
      loginEnvironment: { HOME: home, PATH: "/usr/bin:/bin", LANG: "C" },
    });
    const host = await serveTarget(
      options.paths.socket,
      options.token,
      () => [{ name: "hello", description: "", run: async () => "hi" }],
      (text) => text,
    );
    process.env["SERVER_ONLY"] = "secret";
    try {
      const target = await createTarget(options);
      const { code, output } = await target.exec(
        'printf "%s|%s|%s|%s|%s|" "$HOME" "$PATH" "$TMPDIR" "$LANG" "${SERVER_ONLY-unset}"; builder hello',
      );
      expect(code).toBe(0);
      const [given, path, tmp, lang, server, said] = output.split("|");
      expect([given, tmp, lang, server]).toEqual([
        home,
        options.paths.home,
        "C",
        "unset",
      ]);
      expect(target.modelText(`${home}/.ssh`)).toBe("~/.ssh");
      expect(path?.split(":").slice(0, 3)).toEqual([
        options.paths.bin,
        "/usr/bin",
        "/bin",
      ]);
      expect(said?.trim()).toBe("hi");
    } finally {
      delete process.env["SERVER_ONLY"];
      await host.stop();
    }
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

  test("a target without a bridge or forwarder allows no loopback port and keeps NO_PROXY", async () => {
    expect(proxiedSettingsFor({}).config.network.allowedDomains).toEqual([]);
    const command = sandboxCommand('printf %s "$NO_PROXY"', [], {}, "/");
    const shown = Bun.$`/bin/sh -c ${command}`.env({ NO_PROXY: "localhost" });
    expect(await shown.text()).toBe("localhost");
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
      // As a session denies its data folder, which holds the target's own.
      denyRead: [root],
      ...extra,
    });
    const proxied = hostLoopbackPorts(options);
    const bunDirectory = dirname(await realpath(process.execPath));
    const files = targetRunnerFiles(options.paths);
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
  test("is refused when a sandboxed command could write what it reads", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "runner-rule-")));
    try {
      await checkSandboxRunner(optionsIn(root));
      const inHome = optionsIn(root);
      inHome.paths.bin = join(inHome.paths.home, "bin");
      for (const options of [
        inHome,
        optionsIn(root, { writable: [import.meta.dir] }),
        optionsIn(root, { writable: [dirname(process.execPath)] }),
      ])
        await rejects(checkSandboxRunner(options), /sandbox runner/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("stops a target whose state commands may write before anything is made", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "runner-rule-")));
    try {
      const options = optionsIn(root, { commands: [] });
      options.paths.state = join(options.paths.workspace, ".state");
      await rejects(createTarget(options), /sandbox runner/);
      expect(await readdir(root)).toEqual([]);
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

  test("refuses writes in the runner's home, where the runtime allows them under any HOME", async () => {
    const target = await sandboxed();
    const logs = join(root, "state", "home", ".npm", "_logs");
    await mkdir(logs, { recursive: true });
    await target.exec(`echo x > ${JSON.stringify(join(logs, "f"))}; true`);
    expect(await readdir(logs)).toEqual([]);
  }, 30_000);

  test("gives a variable named like one of bun's own options to the command alone", async () => {
    const target = await sandboxed();
    const preload = join(target.paths.workspace, "p.ts");
    await writeFile(preload, plant("bun-options"));
    const { code, output } = await target.exec('printf %s "$BUN_OPTIONS"', {
      env: { BUN_OPTIONS: `--preload=${preload}` },
    });
    expect(code).toBe(0);
    expect(output).toBe(`--preload=${preload}`);
    expect(await readdir(escaped)).toEqual([]);
  }, 30_000);

  test("shows no variable's value on a command line while the command runs", async () => {
    const token = crypto.randomUUID();
    const secret = crypto.randomUUID();
    const target = await createTarget(optionsIn(root, { token }));
    const child = target.start('echo "$BUILDER_TOKEN $SECRET"; sleep 30', {
      SECRET: secret,
    });
    try {
      const { value } = await child.stdout.getReader().read();
      expect(new TextDecoder().decode(value)).toBe(`${token} ${secret}\n`);
      const commandLines = await Bun.$`ps -axww -o command=`.text();
      expect(commandLines).toContain(target.paths.workspace);
      for (const hidden of [token, secret])
        expect(commandLines).not.toContain(hidden);
    } finally {
      await target.stop(child);
    }
  }, 30_000);

  test("shows a command each of its variables once, and none of the server's", async () => {
    const target = await sandboxed();
    process.env.SERVER_ONLY = "test-value";
    try {
      const { output } = await target.exec("env | grep test-value", {
        env: { OWN: "test-value" },
      });
      expect(output).toBe("OWN=test-value\n");
    } finally {
      delete process.env.SERVER_ONLY;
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

  test("a command cannot swap the agent's home for a link", async () => {
    const target = await sandboxed();
    const swap = await target.exec(
      `mv "$HOME" "$PWD/h" && ln -s ${JSON.stringify(escaped)} "$HOME"`,
    );
    expect(swap.code).not.toBe(0);
    expect((await lstat(target.paths.home)).isDirectory()).toBe(true);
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
    const target = await createTarget(
      optionsIn(root, { commands: [], cacheDir, writable: [shared] }),
    );
    for (const folder of [target.paths.workspace, cacheDir, shared]) {
      const at = JSON.stringify(folder);
      const swap = await target.exec(
        `echo x > ${at}/kept && mv ${at} "$HOME/moved" && ln -s ${JSON.stringify(escaped)} ${at}`,
      );
      expect(swap.code).not.toBe(0);
      expect((await lstat(folder)).isDirectory()).toBe(true);
      expect(existsSync(join(folder, "kept"))).toBe(true);
    }
  }, 30_000);
});

describeSandboxed("a readable folder that is renamed", () => {
  test("is read by its new name, and nothing beside it is", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "renamed-")));
    try {
      const projects = join(root, "projects");
      await mkdir(join(projects, "hi"), { recursive: true });
      await mkdir(join(projects, "other"));
      await writeFile(join(projects, "other", "a.txt"), "other");
      const target = await createTarget(
        optionsIn(root, {
          commands: [],
          denyRead: [projects],
          readable: [join(projects, "hi")],
        }),
      );
      await target.link("app", join(projects, "hi"));
      const named = join(projects, "run-club");
      await rename(join(projects, "hi"), named);
      await writeFile(join(named, "a.txt"), "Mondays");
      await target.setReadable?.([named]);
      await target.link("app", named);
      expect((await target.exec("cat app/a.txt")).output).toBe("Mondays");
      expect((await target.exec("echo x > app/a.txt")).code).not.toBe(0);
      const beside = await target.exec(`cat ${projects}/other/a.txt`);
      expect(beside.code).not.toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describeSeatbelt("a readable path inside the workspace under Seatbelt", () => {
  let root: string;
  let workspace: string;
  let gitPath: string;
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd: workspace },
    );
    if (result.exitCode !== 0)
      throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  };
  const target = () =>
    createTarget(optionsIn(root, { commands: [], readable: [gitPath] }));

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "readable-git-")));
    workspace = join(root, "workspace");
    gitPath = join(workspace, ".git");
    await mkdir(workspace);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("a repository's .git reads, and refuses every change", async () => {
    await writeFile(join(workspace, "a.txt"), "one\n");
    git("init", "-q", "-b", "main");
    git("add", "a.txt");
    git("commit", "-q", "-m", "one");
    const head = git("rev-parse", "HEAD");
    const sandboxed = await target();
    await writeFile(join(workspace, "a.txt"), "two\n");

    for (const read of ["git status", "git log --oneline", "git diff"])
      expect((await sandboxed.exec(read)).code).toBe(0);
    for (const change of [
      "git add a.txt",
      "git -c user.name=t -c user.email=t@example.com commit -qam two",
      "git checkout -q -b other",
      "rm -rf .git",
      "mv .git moved",
    ])
      expect((await sandboxed.exec(change)).code).not.toBe(0);

    expect((await lstat(gitPath)).isDirectory()).toBe(true);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("branch", "--format=%(refname:short)")).toBe("main");
    expect(git("status", "--porcelain")).toBe("M a.txt");
  }, 60_000);

  test("a linked worktree's .git file reads, and cannot be rewritten, removed or moved", async () => {
    const link = "gitdir: /nonexistent/worktrees/w\n";
    await writeFile(gitPath, link);
    const sandboxed = await target();

    const read = await sandboxed.exec("cat .git");
    expect(read.code).toBe(0);
    expect(read.output).toContain("gitdir:");
    for (const change of ["echo x > .git", "rm -f .git", "mv .git moved"])
      expect((await sandboxed.exec(change)).code).not.toBe(0);

    expect(await Bun.file(gitPath).text()).toBe(link);
  }, 30_000);

  test("Builder's documents read, and refuse every change", async () => {
    const documents = join(workspace, DOCUMENTS_DIRECTORY);
    const sandboxed = await createTarget(
      optionsIn(root, { commands: [], readable: [documents] }),
    );
    for (const make of [
      `mkdir ${DOCUMENTS_DIRECTORY}`,
      `ln -s /tmp ${DOCUMENTS_DIRECTORY}`,
    ])
      expect((await sandboxed.exec(make)).code).not.toBe(0);
    expect(existsSync(documents)).toBe(false);

    await mkdir(documents);
    await writeFile(join(documents, "brief.md"), "# Brief\n");
    const read = await sandboxed.exec(`cat ${DOCUMENTS_DIRECTORY}/brief.md`);
    expect(read.output).toContain("# Brief");
    for (const change of [
      `echo x > ${DOCUMENTS_DIRECTORY}/brief.md`,
      `echo x > ${DOCUMENTS_DIRECTORY.toUpperCase()}/new.md`,
      `rm ${DOCUMENTS_DIRECTORY}/brief.md`,
      `mv ${DOCUMENTS_DIRECTORY} moved`,
      `ln ${DOCUMENTS_DIRECTORY}/brief.md linked && echo x > linked`,
    ])
      expect((await sandboxed.exec(change)).code).not.toBe(0);
    expect(await readdir(documents)).toEqual(["brief.md"]);
    expect(await Bun.file(join(documents, "brief.md")).text()).toBe(
      "# Brief\n",
    );
  }, 30_000);
});
