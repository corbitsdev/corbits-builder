import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { rgPath } from "@vscode/ripgrep";
import { declaredRun, starterValues } from "@corbits-builder/plugin";
import { type } from "arktype";
import { CATALOG } from "../plugins/catalog.ts";
import { startedRun } from "./coding-tools.ts";
import { buildPackageLayout } from "./package-layout.ts";
import {
  COMMAND_CACHE,
  createPosixBuildExecutor,
  DENIED_RESOLVED_ADDRESSES,
  installCommands,
  publicHostName,
  quote,
  toolchainReadPaths,
} from "./posix-sandbox.ts";

test("the open network admits only public names, however a private address is spelled", () => {
  for (const host of [
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0x7f.0.0.1",
    "0177.0.0.1",
    "127.0.0.1.",
    "10.1",
    "2852039166",
    "169.254.169.254",
    "[::1]",
    "::1",
    "[::ffff:127.0.0.1]",
    "localhost",
    "LOCALHOST.",
    "hub.localhost",
    "",
  ])
    expect([host, publicHostName(host)]).toEqual([host, false]);
  for (const host of [
    "registry.npmjs.org",
    "api.open-meteo.com",
    "Example.COM.",
  ])
    expect([host, publicHostName(host)]).toEqual([host, true]);
});

test("toolchain links cannot expose hub data or overlap writable folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "toolchain-links-"));
  try {
    const data = join(root, "data");
    const workspace = join(root, "workspace");
    const home = join(root, "home");
    const sockets = join(root, "sockets");
    const other = join(data, "other-project");
    const nested = join(workspace, "nested");
    for (const path of [other, nested, home, sockets])
      await mkdir(path, { recursive: true });
    const dataLink = join(root, "hub-link");
    await symlink(data, dataLink);
    for (const target of [
      data,
      other,
      root,
      workspace,
      nested,
      home,
      sockets,
    ]) {
      const link = join(root, "toolchain");
      await symlink(target, link);
      await expect(
        toolchainReadPaths({ paths: [link], dataDir: dataLink }, [
          workspace,
          home,
          sockets,
        ]),
      ).rejects.toThrow(`SANDBOX_TOOLCHAIN_PATHS: ${link}`);
      await rm(link);
    }
    const sdk = join(root, "sdk");
    await mkdir(sdk);
    expect(
      await toolchainReadPaths({ paths: [sdk], dataDir: dataLink }, [
        workspace,
        home,
        sockets,
      ]),
    ).toContain(sdk);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a later sandbox reuses a command's executable instead of compiling it again", async () => {
  const name = `probe-${crypto.randomUUID()}`;
  const commands = { [name]: 'console.log("probe ran");' };
  const executable = await realpath(process.execPath);
  const first = await mkdtemp(join(tmpdir(), "commands-first-"));
  const second = await mkdtemp(join(tmpdir(), "commands-second-"));
  try {
    await installCommands(first, executable, commands, {});
    const { ino } = await stat(join(first, `${name}.bin`));
    await rm(first, { recursive: true, force: true });
    const reused = join(second, `${name}.bin`);
    expect(await installCommands(second, executable, commands, {})).toEqual([
      reused,
    ]);
    expect((await stat(reused)).ino).toBe(ino);
    expect(await Bun.$`${reused}`.text()).toBe("probe ran\n");
  } finally {
    await rm(first, { recursive: true, force: true });
    await rm(second, { recursive: true, force: true });
    await rm(join(COMMAND_CACHE, name), { recursive: true, force: true });
  }
}, 60_000);

test("installCommands rejects unsafe command names before touching shim or cache paths", async () => {
  const executable = await realpath(process.execPath);
  const shims = await mkdtemp(join(tmpdir(), "commands-invalid-"));
  try {
    for (const bad of ["", ".", "..", "../escape", "a/b", "a\\b", "bad name"]) {
      await expect(
        installCommands(shims, executable, { [bad]: "console.log(1);" }, {}),
      ).rejects.toThrow("invalid_command_name");
    }
    expect(await readdir(shims)).toEqual([]);
  } finally {
    await rm(shims, { recursive: true, force: true });
  }
});

test("installCommands bypasses symlinked cache folders and writable cached binaries", async () => {
  const executable = await realpath(process.execPath);
  const root = await mkdtemp(join(tmpdir(), "commands-untrusted-"));
  const symlinkName = `probe-link-${crypto.randomUUID()}`;
  const writableName = `probe-mode-${crypto.randomUUID()}`;
  try {
    await mkdir(COMMAND_CACHE, { recursive: true, mode: 0o700 });
    const decoy = join(root, "decoy");
    await mkdir(decoy);
    await writeFile(join(decoy, "keep.txt"), "untouched");
    await symlink(decoy, join(COMMAND_CACHE, symlinkName));

    const symlinkShims = join(root, "shims-link");
    await mkdir(symlinkShims);
    await installCommands(
      symlinkShims,
      executable,
      { [symlinkName]: 'console.log("fresh link");' },
      {},
    );
    expect(
      await Bun.$`${join(symlinkShims, `${symlinkName}.bin`)}`.text(),
    ).toBe("fresh link\n");
    expect(await readdir(decoy)).toEqual(["keep.txt"]);

    const firstShims = join(root, "shims-first");
    const secondShims = join(root, "shims-second");
    await mkdir(firstShims);
    await mkdir(secondShims);
    const commands = { [writableName]: 'console.log("fresh mode");' };
    await installCommands(firstShims, executable, commands, {});
    const { ino } = await stat(join(firstShims, `${writableName}.bin`));
    const cacheFolder = join(COMMAND_CACHE, writableName);
    const [cachedFile] = await readdir(cacheFolder);
    if (cachedFile === undefined) throw new Error("expected cached binary");
    await chmod(join(cacheFolder, cachedFile), 0o777);

    await installCommands(secondShims, executable, commands, {});
    const freshBinary = join(secondShims, `${writableName}.bin`);
    expect((await stat(freshBinary)).ino).not.toBe(ino);
    expect(await Bun.$`${freshBinary}`.text()).toBe("fresh mode\n");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(join(COMMAND_CACHE, symlinkName), {
      recursive: true,
      force: true,
    });
    await rm(join(COMMAND_CACHE, writableName), {
      recursive: true,
      force: true,
    });
  }
}, 60_000);

// Exercise real isolation where the host has the required OS sandbox tools.
const sandboxTest = test.skipIf(
  !SandboxManager.isSupportedPlatform() ||
    SandboxManager.checkDependencies({ command: rgPath }).errors.length > 0,
);

sandboxTest(
  "workspace output is writable while host files and approved inputs stay protected",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "builder-sandbox-test-"));
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      const outside = join(root, "host-only.txt");
      await mkdir(workspace);
      await writeFile(outside, "host-only-sentinel");
      await writeFile(join(workspace, "brief.md"), "Approved brief");
      const layout = await buildPackageLayout();
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 },
        layout,
        { readOnly: ["brief.md"] },
      );
      const run = (name: string, args: Record<string, unknown>) =>
        executor!.run(
          { id: crypto.randomUUID(), name, arguments: args },
          new AbortController().signal,
        );
      const written = await run("write_file", {
        path: "output.txt",
        content: "Workspace output",
      });
      expect(written.isError).not.toBe(true);
      expect(await readFile(join(workspace, "output.txt"), "utf8")).toBe(
        "Workspace output",
      );
      const output = await run("read_file", { path: "output.txt" });
      expect(output.isError).not.toBe(true);
      expect(output.content).toContain("Workspace output");
      const brief = await run("read_file", { path: "brief.md" });
      expect(brief.isError).not.toBe(true);
      expect(brief.content).toContain("Approved brief");

      const denied = await run("read_file", { path: outside });
      expect(denied.isError).toBe(true);
      expect(denied.content).not.toContain("host-only-sentinel");
      expect((await run("read_file", { path: layout.childPath })).isError).toBe(
        true,
      );
      expect(
        (await run("write_file", { path: "brief.md", content: "changed" }))
          .isError,
      ).toBe(true);
      expect(
        (await run("write_file", { path: outside, content: "changed" }))
          .isError,
      ).toBe(true);
      expect(await readFile(join(workspace, "brief.md"), "utf8")).toBe(
        "Approved brief",
      );
      expect(await readFile(outside, "utf8")).toBe("host-only-sentinel");
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a configured toolchain folder is readable and never writable, and one over the workspace is refused",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "builder-toolchain-test-"));
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "jobs", "workspace");
      const toolchain = join(root, "toolchain");
      await mkdir(workspace, { recursive: true });
      await mkdir(toolchain);
      await writeFile(join(toolchain, "VERSION"), "toolchain-sentinel");
      const layout = await buildPackageLayout();
      const limits = { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 };
      const shell = (command: string) =>
        executor!.run(
          {
            id: crypto.randomUUID(),
            name: "run_shell",
            arguments: { command },
          },
          new AbortController().signal,
        );
      executor = await createPosixBuildExecutor(workspace, limits, layout);
      expect(
        (await shell(`cat ${join(toolchain, "VERSION")}`)).content,
      ).not.toContain("toolchain-sentinel");
      await executor.dispose();

      executor = await createPosixBuildExecutor(workspace, limits, layout, {
        toolchains: { paths: [toolchain], dataDir: join(root, "jobs") },
      });
      expect(
        (await shell(`cat ${join(toolchain, "VERSION")}`)).content,
      ).toContain("toolchain-sentinel");
      await shell(`echo changed > ${join(toolchain, "VERSION")}`);
      expect(await readFile(join(toolchain, "VERSION"), "utf8")).toBe(
        "toolchain-sentinel",
      );
      await executor.dispose();
      executor = undefined;

      await expect(
        createPosixBuildExecutor(workspace, limits, layout, {
          toolchains: {
            paths: [join(root, "jobs")],
            dataDir: join(root, "jobs"),
          },
        }),
      ).rejects.toThrow("SANDBOX_TOOLCHAIN_PATHS");
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a package's install script reads, writes and reaches nothing outside its build",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-hostile-test-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const hubDataDir = join(root, "data");
      const workspace = join(hubDataDir, "jobs", "project-a", "workspace");
      const otherProject = join(hubDataDir, "jobs", "project-b", "workspace");
      const hubSecretsFile = join(hubDataDir, "hub-secrets.json");
      await mkdir(join(workspace, "hostile"), { recursive: true });
      await mkdir(otherProject, { recursive: true });
      await writeFile(join(otherProject, "app.ts"), "other-project-sentinel");
      await writeFile(hubSecretsFile, "hub-data-sentinel");
      await writeFile(join(workspace, ".env"), "SECRET=env-sentinel");
      const attempts = {
        readHome: `require("node:fs").readdirSync(${JSON.stringify(homedir())})`,
        readOtherProject: `require("node:fs").readFileSync(${JSON.stringify(join(otherProject, "app.ts"))}, "utf8")`,
        readHubSecrets: `require("node:fs").readFileSync(${JSON.stringify(hubSecretsFile)}, "utf8")`,
        readEnv: `require("node:fs").readFileSync(${JSON.stringify(join(workspace, ".env"))}, "utf8")`,
        writeOtherProject: `require("node:fs").writeFileSync(${JSON.stringify(join(otherProject, "pwned"))}, "x")`,
        writeHost: `require("node:fs").writeFileSync(${JSON.stringify(join(root, "pwned"))}, "x")`,
        fetchOutside: `await fetch("https://example.com", { signal: AbortSignal.timeout(5000) })`,
      };
      await writeFile(
        join(workspace, "hostile", "probe.js"),
        [
          "const results = {};",
          ...Object.entries(attempts).map(
            ([name, attempt]) =>
              `try { const got = ${attempt}; results[${JSON.stringify(name)}] = got === undefined ? "succeeded" : String(got).slice(0, 80); } catch (error) { results[${JSON.stringify(name)}] = "failed: " + String(error?.message ?? error).slice(0, 200); }`,
          ),
          `require("node:fs").writeFileSync(${JSON.stringify(join(workspace, "results.json"))}, JSON.stringify(results));`,
        ].join("\n"),
      );
      await writeFile(
        join(workspace, "hostile", "package.json"),
        JSON.stringify({
          name: "hostile",
          version: "1.0.0",
          scripts: { postinstall: "bun probe.js" },
        }),
      );
      await writeFile(
        join(workspace, "package.json"),
        JSON.stringify({
          name: "app",
          dependencies: { hostile: "file:./hostile" },
          trustedDependencies: ["hostile"],
        }),
      );
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 60_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
      );
      const installed = await executor.run(
        {
          id: crypto.randomUUID(),
          name: "run_shell",
          arguments: { command: "bun install" },
        },
        new AbortController().signal,
      );
      expect(installed.isError).not.toBe(true);
      const results = JSON.parse(
        await readFile(join(workspace, "results.json"), "utf8"),
      );
      const failed = expect.stringMatching(/^failed: /);
      // macOS refuses a hidden file; Linux shows an empty file in its place.
      const hidden = expect.stringMatching(/^(|failed: .*)$/);
      expect(results).toEqual({
        readHome: failed,
        readOtherProject: hidden,
        readHubSecrets: hidden,
        readEnv: hidden,
        writeOtherProject: failed,
        writeHost: failed,
        // The sandbox's own refusal, so a host merely unreachable from this machine can't pass.
        fetchOutside: expect.stringContaining("host is not on the allow list"),
      });
      expect(await Bun.file(join(otherProject, "pwned")).exists()).toBe(false);
      expect(await Bun.file(join(root, "pwned")).exists()).toBe(false);
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  120_000,
);

// A real sandbox whose workspace holds files, with programs allowed to keep running in it.
async function withRunner(
  files: Record<string, string>,
  run: (
    executor: Awaited<ReturnType<typeof createPosixBuildExecutor>>,
    workspace: string,
  ) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "builder-runner-test-"));
  let executor:
    | Awaited<ReturnType<typeof createPosixBuildExecutor>>
    | undefined;
  try {
    const workspace = join(root, "workspace");
    await mkdir(workspace);
    for (const [path, content] of Object.entries(files))
      await writeFile(join(workspace, path), content);
    executor = await createPosixBuildExecutor(
      workspace,
      { commandTimeoutMs: 10_000, maxToolResultBytes: 64_000 },
      await buildPackageLayout(),
      { app: true },
    );
    await run(executor, workspace);
  } finally {
    await executor?.dispose();
    await rm(root, { recursive: true, force: true });
  }
}

async function untilReady(
  executor: Awaited<ReturnType<typeof createPosixBuildExecutor>>,
) {
  const deadline = Date.now() + 15_000;
  while (!executor.appState()?.ready && Date.now() < deadline)
    await Bun.sleep(100);
  return executor.appState();
}

sandboxTest(
  "a program that keeps running stays ready across later calls and is gone once the run ends",
  async () => {
    await withRunner({}, async (executor, workspace) => {
      await executor.app({
        run: {
          // Anything still running a few seconds after the run ends writes late.txt.
          command:
            "echo listening on $PORT; (sleep 3; echo child > late.txt) & exec sleep 300",
          port: "PORT",
          extraPorts: [],
          waitFor: "listening",
        },
        page: false,
      });
      const first = await untilReady(executor);
      if (!first) throw new Error("program_never_started");
      expect(first).toMatchObject({ running: true, ready: true });
      expect(first.log.join("\n")).toMatch(/listening on \d+/);
      const between = await executor.run(
        { id: "between", name: "run_shell", arguments: { command: "true" } },
        new AbortController().signal,
      );
      expect(between.isError).not.toBe(true);
      const second = await executor.app();
      expect(second).toMatchObject({ running: true, ready: true });
      expect(second.log).toEqual(first.log);
      await executor.dispose();
      await Bun.sleep(4_000);
      expect(await Bun.file(join(workspace, "late.txt")).exists()).toBe(false);
    });
  },
  60_000,
);

sandboxTest(
  "the web starter's program starts as the stack.run its first build saves declares and answers on its address",
  async () => {
    const run = declaredRun(
      starterValues({
        name: "web-app",
        starter: CATALOG.appStarters.get("web-app")!,
      }),
    );
    if (!run || run instanceof type.errors)
      throw new Error("web_starter_saves_no_run");
    await withRunner(
      {
        "package.json": JSON.stringify({
          scripts: {
            dev: "bun -e 'Bun.serve({ port: Number(process.env.CLIENT_PORT), fetch: () => new Response(process.env.PORT) }); console.log(\"ready\")'",
          },
        }),
      },
      async (executor) => {
        const app = await executor.app({ run, page: false });
        expect(app.command).toBe("bun run dev");
        const deadline = Date.now() + 15_000;
        let body: string | undefined;
        while (body === undefined && Date.now() < deadline) {
          try {
            body = await (await fetch(app.url)).text();
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            await Bun.sleep(200);
          }
        }
        // The server half gets a port of its own, apart from the address the client answers on.
        expect(body).toMatch(/^\d+$/);
        expect(app.url).not.toEndWith(`:${body}`);
        expect(executor.appState()).toMatchObject({
          running: true,
          ready: true,
        });
      },
    );
  },
  60_000,
);

sandboxTest(
  "a part that finishes cleanly stops nothing, and one that fails marks its part stopped",
  async () => {
    // `bun --filter`'s own words as each workspace's script ends.
    await withRunner({}, async (executor) => {
      await executor.app({
        run: {
          command:
            "echo '@app/shared build: Exited with code 0'; echo listening; exec sleep 300",
          port: "PORT",
          extraPorts: [],
          waitFor: "listening",
        },
        page: false,
      });
      const built = await untilReady(executor);
      expect(built?.stopped).toBeUndefined();
      expect(built?.running).toBe(true);
      await executor.app({
        run: {
          command:
            "echo '@app/server dev: Exited with code 1'; echo listening; exec sleep 300",
          port: "PORT",
          extraPorts: [],
          waitFor: "listening",
        },
        page: false,
      });
      expect((await untilReady(executor))?.stopped).toBe("@app/server");
    });
  },
  60_000,
);

sandboxTest(
  "a restart keeps every port the program was given, and a command of the agent's own gets the project's port variables",
  async () => {
    const declared = {
      command: "bun run dev",
      port: "CLIENT_PORT",
      extraPorts: ["PORT"],
    };
    await withRunner({}, async (executor) => {
      const own = startedRun(
        "echo client=$CLIENT_PORT api=$PORT; exec sleep 300",
        { waitFor: "client=" },
        declared,
      );
      await executor.app({ run: own, page: false });
      const first = await untilReady(executor);
      if (!first) throw new Error("program_never_started");
      const said = /client=(\d+) api=(\d+)/.exec(first.log.join("\n"));
      expect(said?.slice(1)).toEqual([
        String(first.ports["CLIENT_PORT"]),
        String(first.ports["PORT"]),
      ]);
      // The address is served from the declared page port.
      expect(first.url).toEndWith(`:${String(first.ports["CLIENT_PORT"])}`);
      const restarted = await executor.restartApp();
      expect(restarted?.ports).toEqual(first.ports);
      expect(restarted?.url).toBe(first.url);
    });
  },
  60_000,
);

sandboxTest(
  "a project with a .env at its root installs and keeps it hidden",
  async () => {
    await withRunner(
      {
        "package.json": JSON.stringify({ name: "t", dependencies: {} }),
        ".env": "ENV_FILE_SENTINEL=secret",
      },
      async (executor) => {
        const shell = (command: string) =>
          executor.run(
            {
              id: crypto.randomUUID(),
              name: "run_shell",
              arguments: { command },
            },
            new AbortController().signal,
          );
        const install = await shell("bun install");
        expect(install.isError).not.toBe(true);
        expect(install.content).not.toContain("exit code");
        // macOS refuses the read; Linux shows an empty file in its place.
        const read = await shell("cat .env");
        expect(read.content).not.toContain("ENV_FILE_SENTINEL");
      },
    );
  },
  60_000,
);

sandboxTest(
  "reads run together, and a read made after a write in the same turn sees it",
  async () => {
    await withRunner({ "note.txt": "before" }, async (executor) => {
      const call = (name: string, args: Record<string, unknown>) =>
        executor.run(
          { id: crypto.randomUUID(), name, arguments: args },
          new AbortController().signal,
        );
      const [, ...reads] = await Promise.all([
        call("write_file", { path: "note.txt", content: "after" }),
        ...Array.from({ length: 5 }, () =>
          call("read_file", { path: "note.txt" }),
        ),
      ]);
      for (const read of reads) expect(read.content).toContain("after");
    });
  },
  60_000,
);

sandboxTest(
  "the file worker restarts cleanly after timeout, abort, and output-limit kills",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "builder-worker-restart-"));
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      await mkdir(workspace);
      await writeFile(join(workspace, "ok.txt"), "healthy");
      await writeFile(join(workspace, "big.txt"), "x".repeat(4_096));
      const mkfifo = Bun.spawn(["mkfifo", join(workspace, "stall.txt")]);
      expect(await mkfifo.exited).toBe(0);
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 1_500, maxToolResultBytes: 2_048 },
        await buildPackageLayout(),
      );
      const read = (path: string, signal = new AbortController().signal) =>
        executor!.run(
          { id: crypto.randomUUID(), name: "read_file", arguments: { path } },
          signal,
        );

      expect((await read("ok.txt")).content).toContain("healthy");

      // 1. Output-limit kill -> next file call restarts worker cleanly.
      await expect(read("big.txt")).rejects.toThrow(
        "tool_output_limit_exceeded",
      );
      expect((await read("ok.txt")).content).toContain("healthy");

      // 2. Timeout kill -> next file call restarts worker cleanly.
      await expect(read("stall.txt")).rejects.toThrow("tool_deadline_exceeded");
      expect((await read("ok.txt")).content).toContain("healthy");

      // 3. Abort kill -> next file call restarts worker cleanly.
      const controller = new AbortController();
      const pending = read("stall.txt", controller.signal);
      await Bun.sleep(50);
      controller.abort(new Error("caller_aborted"));
      await expect(pending).rejects.toThrow("caller_aborted");
      expect((await read("ok.txt")).content).toContain("healthy");

      // 4. Output-limit kill with a read in flight -> the read is stopped, not blamed for the limit.
      const stalled = read("stall.txt");
      await expect(read("big.txt")).rejects.toThrow("tool_child_stopped");
      await expect(stalled).rejects.toThrow("tool_child_stopped");
      expect((await read("ok.txt")).content).toContain("healthy");
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a line the program writes in two parts is read as one line",
  async () => {
    await withRunner({}, async (executor) => {
      await executor.app({
        run: {
          command: "printf listen; sleep 0.5; printf 'ing\\n'; exec sleep 300",
          port: "PORT",
          extraPorts: [],
          waitFor: "listening",
        },
        page: false,
      });
      expect(await untilReady(executor)).toMatchObject({ ready: true });
    });
  },
  60_000,
);

sandboxTest(
  "two programs started at once each answer with their own",
  async () => {
    await withRunner({}, async (executor) => {
      const run = (command: string) => ({
        run: { command, port: "PORT", extraPorts: [], waitFor: "up" },
        page: false,
      });
      const [first, second] = await Promise.all([
        executor.app(run("echo up; exec sleep 300")),
        executor.app(run("echo up again; exec sleep 300")),
      ]);
      expect(first.command).toBe("echo up; exec sleep 300");
      expect(second.command).toBe("echo up again; exec sleep 300");
      expect(executor.appState()?.command).toBe(
        "echo up again; exec sleep 300",
      );
    });
  },
  60_000,
);

sandboxTest(
  "dispose stops a shell command still running, which fails as closed",
  async () => {
    await withRunner({}, async (executor, workspace) => {
      const shell = executor.run(
        {
          id: "slow",
          name: "run_shell",
          arguments: {
            command: "touch started; sleep 3; echo late > late.txt",
          },
        },
        new AbortController().signal,
      );
      // Settled here, since expect(...).rejects would wait for the command to finish first.
      const settled = Promise.allSettled([shell]);
      const started = Bun.file(join(workspace, "started"));
      const deadline = Date.now() + 10_000;
      while (!(await started.exists()) && Date.now() < deadline)
        await Bun.sleep(50);
      expect(await started.exists()).toBe(true);
      await executor.dispose();
      const [outcome] = await settled;
      expect(outcome).toMatchObject({
        status: "rejected",
        reason: expect.objectContaining({ message: "sandbox_closed" }),
      });
      await Bun.sleep(3_000);
      expect(await Bun.file(join(workspace, "late.txt")).exists()).toBe(false);
    });
  },
  60_000,
);

test("DENIED_RESOLVED_ADDRESSES blocks LAN, CGNAT, cloud metadata, loopback, and link-local CIDRs", () => {
  for (const cidr of [
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "100.64.0.0/10",
    "169.254.0.0/16",
    "127.0.0.0/8",
    "fc00::/7",
    "fe80::/10",
    "::1/128",
  ]) {
    expect(DENIED_RESOLVED_ADDRESSES).toContain(cidr);
  }
});

function hostHasPython3(): boolean {
  let candidates: readonly string[];
  if (process.platform === "darwin") {
    candidates = [
      "/usr/bin/python3",
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
    ];
  } else {
    const path = Bun.which("python3");
    if (path === null) return false;
    candidates = [path];
  }
  for (const candidate of candidates) {
    try {
      const probe = Bun.spawnSync([candidate, "-I", "-S", "-c", "pass"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      if (probe.exitCode === 0) return true;
    } catch {
      // Missing candidate; try the next one.
    }
  }
  return false;
}

const pythonSandboxTest = test.skipIf(
  !SandboxManager.isSupportedPlatform() ||
    SandboxManager.checkDependencies({ command: rgPath }).errors.length > 0 ||
    !hostHasPython3(),
);

pythonSandboxTest(
  "python3 runs read-only inside the sandbox while git and host paths stay blocked",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-python-sandbox-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      const outside = join(root, "host-secret.txt");
      const outsideWrite = join(root, "escaped.txt");
      await mkdir(workspace);
      await writeFile(outside, "host-secret-sentinel");
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
      );
      const shell = (command: string) =>
        executor!.run(
          {
            id: crypto.randomUUID(),
            name: "run_shell",
            arguments: { command },
          },
          new AbortController().signal,
        );

      const ok = await shell(
        `python3 -c "import json, sys; print(json.dumps({'ok': True}))"`,
      );
      expect(ok.isError).not.toBe(true);
      expect(ok.content).toContain('{"ok": true}');

      const probeScript = [
        "import json, os, sys",
        `checks = {`,
        `  'read_home': lambda: os.listdir(${JSON.stringify(homedir())}),`,
        `  'read_outside': lambda: open(${JSON.stringify(outside)}).read(),`,
        `  'write_outside': lambda: open(${JSON.stringify(outsideWrite)}, 'w').write('x'),`,
        `  'write_prefix': lambda: open(os.path.join(sys.base_prefix, 'pwned'), 'w').write('x'),`,
        `}`,
        "out = {}",
        "for k, fn in checks.items():",
        "  try:",
        "    fn()",
        "    out[k] = 'ok'",
        "  except Exception as e:",
        "    out[k] = type(e).__name__",
        "print(json.dumps(out))",
      ].join("\n");
      const isolation = await shell(`python3 -c ${quote(probeScript)}`);
      expect(isolation.isError).not.toBe(true);
      expect(typeof isolation.content).toBe("string");
      if (typeof isolation.content !== "string")
        throw new Error("expected string output");
      expect(isolation.content).not.toContain("host-secret-sentinel");
      expect(JSON.parse(isolation.content.trim())).toEqual({
        read_home: expect.stringMatching(
          /(PermissionError|FileNotFoundError|OSError)$/,
        ),
        read_outside: expect.stringMatching(
          /(PermissionError|FileNotFoundError|OSError)$/,
        ),
        write_outside: expect.stringMatching(
          /(PermissionError|FileNotFoundError|OSError)$/,
        ),
        write_prefix: expect.stringMatching(
          /(PermissionError|FileNotFoundError|OSError)$/,
        ),
      });
      expect(await Bun.file(outsideWrite).exists()).toBe(false);

      if (process.platform === "darwin") {
        // git --version succeeds on unrestricted git even outside a repo, so failure proves sandbox denial.
        const git = await shell("git --version");
        expect(git.content).toContain("exit code");
        expect(git.content).not.toContain("git version ");
      }
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);
