import { expect, test } from "bun:test";
import fs from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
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
  createPosixBuildExecutor,
  DENIED_RESOLVED_ADDRESSES,
  publicHostName,
  toolchainReadPaths,
} from "./posix-sandbox.ts";
import { shellTimedOut } from "./workspace-paths.ts";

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
  "a command stopped by its time limit or its caller marks the sandbox interrupted, and a later call that finishes does not clear it",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-stopped-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      await mkdir(workspace);
      const layout = await buildPackageLayout();
      const open = () =>
        createPosixBuildExecutor(
          workspace,
          { commandTimeoutMs: 2_000, maxToolResultBytes: 10_000 },
          layout,
        );
      const call = (name: string, args: Record<string, unknown>) => ({
        id: crypto.randomUUID(),
        name,
        arguments: args,
      });
      const write = call("write_file", { path: "a.txt", content: "whole" });
      const sleep = call("run_shell", { command: "sleep 30" });

      executor = await open();
      await executor.run(write, new AbortController().signal);
      const afterWrite = executor.interrupted();
      await expect(
        executor.run(sleep, new AbortController().signal),
      ).rejects.toThrow("tool_deadline_exceeded");
      await executor.run(write, new AbortController().signal);
      const afterTimeLimit = executor.interrupted();
      await executor.dispose();

      executor = await open();
      const stopping = new AbortController();
      const stopped = executor.run(sleep, stopping.signal);
      setTimeout(() => stopping.abort(new Error("stopped")), 500);
      await expect(stopped).rejects.toThrow("stopped");
      const afterStop = executor.interrupted();

      expect({ afterWrite, afterTimeLimit, afterStop }).toEqual({
        afterWrite: false,
        afterTimeLimit: true,
        afterStop: true,
      });
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a command the shell stops at the command's own time limit marks the sandbox interrupted, though nothing is thrown and no caller stopped it",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-cut-short-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      await mkdir(workspace);
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 20_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
      );
      const before = executor.interrupted();

      const result = await executor.run(
        {
          id: crypto.randomUUID(),
          name: "run_shell",
          arguments: { command: "exec sleep 30", timeout: 300 },
        },
        new AbortController().signal,
      );

      expect({
        before,
        timedOut: shellTimedOut(result),
        interrupted: executor.interrupted(),
      }).toEqual({ before: false, timedOut: true, interrupted: true });
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a call that changes files and ends any way but whole marks the sandbox interrupted, and a read that ends the same way does not",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-abnormal-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      await mkdir(workspace);
      await writeFile(join(workspace, "long.txt"), "long\n".repeat(2_000));
      const layout = await buildPackageLayout();
      const failing = async (name: string, args: Record<string, unknown>) => {
        executor = await createPosixBuildExecutor(
          workspace,
          { commandTimeoutMs: 10_000, maxToolResultBytes: 500 },
          layout,
        );
        let failure = "";
        try {
          await executor.run(
            { id: crypto.randomUUID(), name, arguments: args },
            new AbortController().signal,
          );
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          failure = error.message.replace(/:.*/s, "");
        }
        const interrupted = executor.interrupted();
        await executor.dispose();
        return { failure, interrupted };
      };

      expect({
        longRead: await failing("read_file", { path: "long.txt" }),
        longOutput: await failing("run_shell", { command: "cat long.txt" }),
        killed: await failing("run_shell", { command: "kill -9 $PPID" }),
      }).toEqual({
        longRead: { failure: "tool_output_limit_exceeded", interrupted: false },
        longOutput: {
          failure: "tool_output_limit_exceeded",
          interrupted: true,
        },
        killed: { failure: "sandbox_tool_process_failed", interrupted: true },
      });
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

// Only off Linux does each child lead a process group of its own.
sandboxTest.skipIf(process.platform === "linux")(
  "each process group the sandbox starts is on record while it runs and off it once it ended",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-groups-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "workspace");
      const groupRecords = join(root, "writer-groups");
      await mkdir(workspace);
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
        { groupRecords },
      );

      const running = executor.run(
        {
          id: crypto.randomUUID(),
          name: "run_shell",
          arguments: { command: "sleep 2" },
        },
        new AbortController().signal,
      );
      await Bun.sleep(1_000);
      // Signal 0 reaches a group only while it has a process.
      const alive = (await readdir(groupRecords)).map((pgid) =>
        process.kill(-Number(pgid), 0),
      );
      await running;
      await Bun.sleep(100);

      expect({ alive, after: await readdir(groupRecords) }).toEqual({
        alive: [true],
        after: [],
      });
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a workspace given whole as read-only is read and never written",
  async () => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-copy-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const workspace = join(root, "project", "workspace");
      await mkdir(workspace, { recursive: true });
      await writeFile(join(workspace, "app.ts"), "saved");
      executor = await createPosixBuildExecutor(
        workspace,
        { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
        { readOnly: ["."] },
      );
      const run = (name: string, args: Record<string, unknown>) =>
        executor!.run(
          { id: crypto.randomUUID(), name, arguments: args },
          new AbortController().signal,
        );
      expect((await run("read_file", { path: "app.ts" })).content).toContain(
        "saved",
      );
      expect(
        (await run("write_file", { path: "app.ts", content: "changed" }))
          .isError,
      ).toBe(true);
      expect(
        (await run("write_file", { path: "new.ts", content: "changed" }))
          .isError,
      ).toBe(true);
      expect({
        files: fs.readdirSync(workspace),
        app: await readFile(join(workspace, "app.ts"), "utf8"),
      }).toEqual({ files: ["app.ts"], app: "saved" });
    } finally {
      await executor?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

sandboxTest(
  "a project's packages are cached under its own home, and its sandbox neither reads nor writes another project's cache or one the sidecar shares",
  async () => {
    const data = await realpath(
      await mkdtemp(join(tmpdir(), "builder-sandbox-cache-")),
    );
    let executor:
      | Awaited<ReturnType<typeof createPosixBuildExecutor>>
      | undefined;
    try {
      const mine = join(data, "project-workspaces", "one");
      const others = [
        join(data, "project-workspaces", "two", "home", ".bun"),
        join(data, "bun-install-cache"),
      ];
      await mkdir(join(mine, "workspace"), { recursive: true });
      await writeFile(join(mine, "workspace", "package.json"), "{}");
      for (const other of others) {
        await mkdir(other, { recursive: true });
        await writeFile(join(other, "entry"), "theirs");
      }
      executor = await createPosixBuildExecutor(
        join(mine, "workspace"),
        { commandTimeoutMs: 10_000, maxToolResultBytes: 10_000 },
        await buildPackageLayout(),
      );
      const shell = async (command: string) =>
        String(
          (
            await executor!.run(
              {
                id: crypto.randomUUID(),
                name: "run_shell",
                arguments: { command },
              },
              new AbortController().signal,
            )
          ).content,
        );

      expect(await shell("bun pm cache")).toContain(
        join(mine, "home", ".bun", "install", "cache"),
      );
      for (const other of others) {
        const entry = join(other, "entry");
        await shell(`printf poisoned > ${entry}`);
        expect(await shell(`cat ${entry}`)).not.toContain("theirs");
        expect(await readFile(entry, "utf8")).toBe("theirs");
      }
    } finally {
      await executor?.dispose();
      await rm(data, { recursive: true, force: true });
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
  use: (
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
    await use(executor, workspace);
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
