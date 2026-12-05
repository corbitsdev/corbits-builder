import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDefaultDirectorRegistry } from "@intx/agent";
import { noopAuditStore, permissiveAuthorize } from "@intx/agent/testing";
import { createIsogitStore } from "@intx/storage-isogit/node";
import { createBlobReader, type ToolCall } from "@intx/types/runtime";
import {
  createRuntimeCapabilities,
  type RuntimeCapabilities,
} from "@intx/types/runtime-capabilities";
import { PACKAGE_INSTALL_TOOL } from "@corbits-builder/schemas/package-install";
import { SANDBOX_SHELL } from "./posix-sandbox.ts";
import {
  createSidecarCodingTools,
  trimShellResult,
} from "./coding-tool-dispatch.ts";
import { spliceDesignScreens, STARTER_HOME_SCREEN } from "./starter.ts";
import * as lifecycle from "./workspace-lifecycle.ts";
import {
  appCheckDetail,
  appReadOnly,
  fileCheckedApp,
  loadedByApp,
  outsideWorkspace,
  workspacePath,
} from "./workspace-paths.ts";

const PASSED = "check passed: every command in CHECKS.txt succeeded";

const shell = (command: string) => ({
  id: "call",
  name: "run_shell",
  arguments: { command },
});
const output = (content: string) => ({ callId: "call", content });

async function toolEnv(workspace: string, capabilities: RuntimeCapabilities) {
  return {
    sources: [],
    defaultSource: "test",
    storage: await createIsogitStore(workspace),
    workdir: workspace,
    toolCwd: workspace,
    audit: noopAuditStore(),
    authorize: permissiveAuthorize(),
    directors: createDefaultDirectorRegistry(),
    capabilities,
  };
}

test("a check-stack run records its verdict however the command runs it", () => {
  for (const command of [
    "check-stack",
    "cd app && check-stack",
    "timeout 300 check-stack",
    "CI=1 check-stack",
    "./bin/check-stack",
    "bash -lc 'check-stack'",
    "timeout 600 check-stack 2>&1 | tail -40",
  ])
    expect(appCheckDetail(shell(command), output(PASSED))).toEqual({
      checkPassed: true,
    });
});

test("only a check-stack pass of a command that succeeded counts as passed", () => {
  expect(
    appCheckDetail(
      shell("check-stack"),
      output("check failed: check-app exited non-zero"),
    ),
  ).toEqual({ checkPassed: false });
  expect(
    appCheckDetail(shell("check-stack"), {
      callId: "call",
      content: PASSED,
      isError: true,
    }),
  ).toEqual({ checkPassed: false });
  expect(
    appCheckDetail(
      shell("check-stack && bun test"),
      output(`exit code 1\n${PASSED}`),
    ),
  ).toEqual({ checkPassed: false });
});

test("a command that only names check-stack, or runs check-app on its own, records no verdict", () => {
  expect(
    appCheckDetail(
      shell("grep -rn check-stack ."),
      output(`src/check.ts:12: ${PASSED}`),
    ),
  ).toBeUndefined();
  expect(
    appCheckDetail(
      shell("check-stack --help"),
      output("check-stack   run each command in CHECKS.txt"),
    ),
  ).toBeUndefined();
  expect(
    appCheckDetail(
      { id: "call", name: "read_file", arguments: { path: "check-stack" } },
      output(PASSED),
    ),
  ).toBeUndefined();
  expect(
    appCheckDetail(
      shell("check-app"),
      output("check passed: built, started, and opened / at 1280 and 390 px"),
    ),
  ).toBeUndefined();
});

test("a passing check whose push did not reach the app repository is not filed, and the coder is told so", async () => {
  let filed = false;
  const told = await fileCheckedApp(
    { versionChecked: async () => ({ failure: "refused", stopped: false }) },
    async () => {
      filed = true;
      return 1;
    },
    new AbortController().signal,
  );

  expect({ told, filed }).toEqual({
    told: "The app was not filed: it did not reach the project's app repository (refused). The next passing check files it.",
    filed: false,
  });
});

test("a package installed for a scratch file or a test leaves the running app alone, and one for the app's own source restarts it", () => {
  const workspace = "/work/space";
  for (const path of [
    ".scratch/try-export.ts",
    "/work/space/.scratch/deep/probe.tsx",
    "server/src/export.test.ts",
    "client/src/app.spec.tsx",
  ])
    expect([path, loadedByApp(workspace, path)]).toEqual([path, false]);
  for (const path of [
    "server/src/index.ts",
    "/work/space/client/src/app.tsx",
    "packages/shared/src/testing.ts",
  ])
    expect([path, loadedByApp(workspace, path)]).toEqual([path, true]);
});

test("the coder's shell names the commands Builder puts on its PATH and what the sandbox has", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "builder-shell-"));
  try {
    const tools = createSidecarCodingTools({
      role: "coder",
      approval: "allow",
      workspace: {
        kind: "app",
        commands: { "check-stack": "", "check-app": "" },
        commandModules: {},
        pageWatcher: "",
      },
      packageInstall: "ask",
    })(await toolEnv(workspace, createRuntimeCapabilities({})));
    const described = (name: string) =>
      tools.definitions.find((tool) => tool.name === name)?.description;
    expect(described("run_shell")).toContain(
      "Builder adds check-stack and check-app to PATH: each is a shell command",
    );
    expect(described("run_shell")).toContain(SANDBOX_SHELL);
    expect(described(PACKAGE_INSTALL_TOOL)).toContain("refuses bunx, npx");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a /workspace path names the workspace's own file, and every path that leaves it is refused", async () => {
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "builder-workspace-")),
  );
  try {
    await writeFile(join(workspace, "a.txt"), "inside");
    const path = workspacePath(workspace, "/workspace/a.txt");
    expect(outsideWorkspace(workspace, path)).toBe(false);
    expect(await readFile(path, "utf8")).toBe("inside");
    expect(workspacePath(workspace, "a.txt")).toBe("a.txt");
    for (const outside of ["/workspace/../etc/passwd", "/etc/passwd"])
      expect([
        outside,
        outsideWorkspace(workspace, workspacePath(workspace, outside)),
      ]).toEqual([outside, true]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a change cannot rewrite the check commands the project has, and a first build or code with none can write them", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "builder-read-only-"));
  try {
    expect(await appReadOnly(workspace, false)).not.toContain("CHECKS.txt");
    await writeFile(join(workspace, "CHECKS.txt"), "bun run build\n");
    expect(await appReadOnly(workspace, false)).toContain("CHECKS.txt");
    expect(await appReadOnly(workspace, true)).not.toContain("CHECKS.txt");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a long shell result names a saved copy of its whole output, and the same output always reads the same", async () => {
  const saved = new Map<string, Uint8Array>();
  const storage = {
    writeBlob: async (key: string, bytes: Uint8Array) => {
      saved.set(key, bytes);
    },
  };
  const reader = createBlobReader({
    readBlob: async (key) => {
      const bytes = saved.get(key);
      if (!bytes) throw new Error(`no blob ${key}`);
      return bytes;
    },
  });
  const whole = `exit code 1${"\nerror: the build failed".repeat(500)}`;
  const failed = { callId: "0", content: whole, isError: true };

  const first = await trimShellResult(storage, failed);
  const again = await trimShellResult(storage, { ...failed, callId: "1" });

  const uri = String(first.content).match(/tool-output:\/\/\/\S+/)?.[0];
  if (!uri) throw new Error("result_without_uri");
  expect(new TextDecoder().decode(await reader.read(uri))).toBe(whole);
  expect(String(first.content).length).toBeLessThan(whole.length);
  expect(first.isError).toBe(true);
  expect(again.content).toBe(first.content);

  const short = { callId: "2", content: "ok" };
  expect(await trimShellResult(storage, short)).toEqual(short);
  expect(saved.size).toBe(1);
});

test("a workspace the hub refuses to prepare for access tags the call's result as access refused", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "builder-refused-"));
  try {
    const tools = createSidecarCodingTools({
      role: "coder",
      approval: "allow",
      workspace: {
        kind: "app",
        commands: {},
        commandModules: {},
        pageWatcher: "",
      },
    })(
      await toolEnv(
        workspace,
        createRuntimeCapabilities({
          credentials: {
            resolve: async () => ({
              kind: "http",
              dispose: async () => undefined,
              fetch: async () =>
                Response.json({ code: "forbidden" }, { status: 403 }),
            }),
          },
        }),
      ),
    );

    const result = await tools.run(
      { id: "read", name: "read_file", arguments: { path: "a.txt" } },
      new AbortController().signal,
    );

    expect(result).toMatchObject({
      callId: "read",
      isError: true,
      detail: { accessRefused: true },
    });
    expect(String(result.content)).toStartWith("workspace_unprepared:");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a long shell result is returned whole when its saved copy cannot be written", async () => {
  const storage = {
    writeBlob: async () => {
      throw new Error("blob_store_down");
    },
  };
  const failed = {
    callId: "0",
    content: `exit code 1${"\nerror: the build failed".repeat(500)}`,
    isError: true,
  };

  expect(await trimShellResult(storage, failed)).toEqual(failed);
});

test("a screen sync that overlaps the designer's write of the mockup leaves the designer's mockup in place", async () => {
  if (STARTER_HOME_SCREEN === undefined) throw new Error("no starter home");
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "builder-design-sync-")),
  );
  const index = join(workspace, ".builder", "designs", "index.html");
  const screens = join(workspace, ".builder", "designs", "screens");
  const search = '<section data-screen="search">find a city</section>';
  const mockup =
    '<main><section data-screen="compare">two cities</section></main>';
  await mkdir(screens, { recursive: true });
  await writeFile(index, "<main></main>");
  await writeFile(join(screens, "home.html"), STARTER_HOME_SCREEN);
  await writeFile(join(screens, "search.html"), search);

  const executor: lifecycle.BuildExecutor = {
    version: "test",
    run: async (call: ToolCall) => {
      const path = String(call.arguments["path"]);
      await writeFile(join(workspace, path), String(call.arguments["content"]));
      return { callId: call.id, content: `wrote ${path}` };
    },
    command: async () => ({ exitCode: 0, output: "" }),
    reports: () => [],
    app: async () => {
      throw new Error("no app");
    },
    browser: async () => {
      throw new Error("no browser");
    },
    appState: () => undefined,
    restartApp: () => undefined,
    dispose: async () => undefined,
  };
  const session = spyOn(lifecycle, "createWorkspaceSession").mockReturnValue({
    open: async () => executor,
    currentExecutor: () => Promise.resolve(executor),
    repository: () => undefined,
    declaredRun: () => undefined,
    readOnlyPaths: () => [],
    designSubmission: () => undefined,
    consumeSetupFailure: () => undefined,
    markSetupReady: async () => undefined,
    fileWorkspace: async () => 0,
    runDoneChecks: async () => {
      throw new Error("no done checks");
    },
    closeResources: async () => undefined,
    disposeSandbox: async () => undefined,
  });
  // After it reads the mockup, the first sync removes the starter's home screen, and waits there.
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const remove = fs.rm;
  const removal = spyOn(fs, "rm").mockImplementationOnce(
    async (path, options) => {
      held.resolve();
      await release.promise;
      return remove(path, options);
    },
  );

  try {
    const tools = createSidecarCodingTools({
      role: "designer",
      approval: "allow",
      workspace: { kind: "design", commands: {}, commandModules: {} },
    })(await toolEnv(workspace, createRuntimeCapabilities({})));
    const write = (path: string, content: string) =>
      tools.run(
        { id: path, name: "write_file", arguments: { path, content } },
        new AbortController().signal,
      );

    const styles = write("designs/styles.css", "main { color: navy; }");
    await held.promise;
    // Unless something makes it wait, the mockup's write lands well before the first sync goes on.
    const written = write("designs/index.html", mockup);
    await Promise.race([written, Bun.sleep(100)]);
    release.resolve();
    await Promise.all([styles, written]);

    expect(await readFile(index, "utf8")).toBe(
      spliceDesignScreens(mockup, { "search.html": search }),
    );
  } finally {
    session.mockRestore();
    removal.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  }
});

async function runShellWithMock(commands: readonly string[]) {
  const workspace = await mkdtemp(join(tmpdir(), "builder-bg-"));
  const ran: string[] = [];
  const executor: lifecycle.BuildExecutor = {
    version: "test",
    run: async (call: ToolCall) => {
      ran.push(String(call.arguments["command"]));
      return { callId: call.id, content: "ok" };
    },
    command: async () => ({ exitCode: 0, output: "" }),
    reports: () => [],
    app: async () => {
      throw new Error("no app");
    },
    browser: async () => {
      throw new Error("no browser");
    },
    appState: () => undefined,
    restartApp: () => undefined,
    dispose: async () => undefined,
  };
  const session = spyOn(lifecycle, "createWorkspaceSession").mockReturnValue({
    open: async () => executor,
    currentExecutor: () => Promise.resolve(executor),
    repository: () => undefined,
    declaredRun: () => undefined,
    readOnlyPaths: () => [],
    designSubmission: () => undefined,
    consumeSetupFailure: () => undefined,
    markSetupReady: async () => undefined,
    fileWorkspace: async () => 0,
    runDoneChecks: async () => {
      throw new Error("no done checks");
    },
    closeResources: async () => undefined,
    disposeSandbox: async () => undefined,
  });
  try {
    const tools = createSidecarCodingTools({
      role: "coder",
      approval: "allow",
      workspace: {
        kind: "app",
        commands: {},
        commandModules: {},
        pageWatcher: "",
      },
    })(await toolEnv(workspace, createRuntimeCapabilities({})));
    const results = [];
    for (const command of commands) {
      results.push(
        await tools.run(shell(command), new AbortController().signal),
      );
    }
    return { ran, results };
  } finally {
    session.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  }
}

test("run_shell allows ampersands and keywords inside quoted heredocs and input redirects", async () => {
  const allowed = [
    "cat > a.ts <<'EOF'\ntype T = Error & { ok: boolean };\n<span>Find &gt;</span>\nDo not use nohup.\nEOF",
    'cat > a.txt <<"EOF"\nfoo & bar\nEOF',
    "cat > a.txt <<-'EOF'\n\tfoo & bar\n\tEOF",
    "cat > a.txt <<'EOF'\ndon't\nEOF\necho \"it's\" \"a&b\"",
    "cat <<'A'; cat <<'B'\n1 & 2\nA\n3 & 4\nB",
    "cat <&0",
  ];
  const { ran, results } = await runShellWithMock(allowed);
  for (const result of results) {
    expect(result.isError).toBeUndefined();
    expect(result.content).toBe("ok");
  }
  expect(ran).toEqual(allowed);
});

test("run_shell refuses real background operators and commands even beside heredocs or shell edge cases", async () => {
  const refused = [
    "bun run dev &",
    "nohup bun run dev",
    "disown",
    "setsid bun run dev",
    "cat > a.txt <<'EOF' &\nhello\nEOF",
    "cat > a.txt <<'EOF'\nhello\nEOF\nnohup bun run dev",
    "cat <<EOF\n$(sleep 1 & echo started)\nEOF",
    "echo $((1 << 2))\nsleep 1 & wait",
    "((1 << 2))\nsleep 1 & wait",
    "cat <<< 'hello'\nsleep 1 & wait",
    "echo \"cat <<'EOF'\"\nsleep 1 & wait",
    "# example <<'EOF'\nsleep 1 & wait",
    "cat <<'E'OF\nhello\nEOF\nsleep 1 & wait",
    "cat <<A <<'B'\n$(sleep 1 & echo started)\nA\nliteral\nB",
    "cat <<'EOF' \\\n; sleep 1 &\nhello\nEOF\nwait",
    "echo \\<& wait",
    "echo foo#bar &",
    "echo foo\\ #bar & wait",
    "\\nohup true",
  ];
  const { ran, results } = await runShellWithMock(refused);
  for (const result of results) {
    expect(result.isError).toBe(true);
    expect(result.content).toContain("nothing runs in the background here");
  }
  expect(ran).toEqual([]);
});

test("check_design waits for a parallel write_file in the same batch before checking", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "builder-check-race-"));
  const builderDir = join(workspace, ".builder");
  await mkdir(join(builderDir, "designs"), { recursive: true });
  await writeFile(join(builderDir, "DESIGN.md"), "# starter <placeholder>");

  const writeStarted = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const events: string[] = [];

  const executor: lifecycle.BuildExecutor = {
    version: "test",
    run: async (call: ToolCall) => {
      events.push("write:start");
      writeStarted.resolve();
      await releaseWrite.promise;
      const path = String(call.arguments["path"]);
      await writeFile(join(workspace, path), String(call.arguments["content"]));
      events.push("write:end");
      return { callId: call.id, content: `wrote ${path}` };
    },
    command: async () => ({ exitCode: 0, output: "" }),
    reports: () => [],
    app: async () => {
      throw new Error("no app");
    },
    browser: async () => {
      throw new Error("no browser");
    },
    appState: () => undefined,
    restartApp: () => undefined,
    dispose: async () => undefined,
  };
  let seenDoc = "";
  const session = spyOn(lifecycle, "createWorkspaceSession").mockReturnValue({
    open: async () => executor,
    currentExecutor: () => Promise.resolve(executor),
    repository: () => undefined,
    declaredRun: () => undefined,
    readOnlyPaths: () => [],
    designSubmission: () => ({
      run: async (call: ToolCall) => {
        events.push("check:start");
        seenDoc = await readFile(join(builderDir, "DESIGN.md"), "utf8");
        return { callId: call.id, content: "check passed" };
      },
      dispose: () => undefined,
    }),
    consumeSetupFailure: () => undefined,
    markSetupReady: async () => undefined,
    fileWorkspace: async () => 0,
    runDoneChecks: async () => {
      throw new Error("no done checks");
    },
    closeResources: async () => undefined,
    disposeSandbox: async () => undefined,
  });

  try {
    const tools = createSidecarCodingTools({
      role: "designer",
      approval: "allow",
      workspace: { kind: "design", commands: {}, commandModules: {} },
    })(await toolEnv(workspace, createRuntimeCapabilities({})));

    // Start check_design first and delay write_file by microtasks (matching beforeTool authz) so
    // the macrotask yield in waitForInFlightWrites is actually exercised.
    const batch = Promise.all([
      tools.run(
        { id: "c1", name: "check_design", arguments: {} },
        new AbortController().signal,
      ),
      (async () => {
        await Promise.resolve();
        await Promise.resolve();
        return tools.run(
          {
            id: "w1",
            name: "write_file",
            arguments: {
              path: ".builder/DESIGN.md",
              content: "# Final design",
            },
          },
          new AbortController().signal,
        );
      })(),
    ]);

    await writeStarted.promise;
    await Bun.sleep(20);
    expect(events).toEqual(["write:start"]);
    releaseWrite.resolve();
    const [checkResult] = await batch;

    expect(checkResult.content).toBe("check passed");
    expect(events).toEqual(["write:start", "write:end", "check:start"]);
    expect(seenDoc).toBe("# Final design");
  } finally {
    session.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  }
});
