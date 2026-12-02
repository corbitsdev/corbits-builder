import { expect, test } from "bun:test";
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
import { createBlobReader } from "@intx/types/runtime";
import { PACKAGE_INSTALL_TOOL } from "@corbits-builder/schemas/package-install";
import { SANDBOX_SHELL } from "./posix-sandbox.ts";
import {
  createSidecarCodingTools,
  startInstalls,
  trimShellResult,
  versionsCall,
} from "./coding-tool-dispatch.ts";
import { installsPackages } from "./package-install.ts";
import {
  leaseProjectWorkspace,
  projectWorkspaceRoot,
  releaseProjectWorkspace,
} from "./project-workspace.ts";
import {
  appCheckDetail,
  appReadOnly,
  fileCheckedApp,
  loadedByApp,
  outsideWorkspace,
  shellTimedOut,
  workspacePath,
} from "./workspace-paths.ts";

const PASSED = "check passed: every command in CHECKS.txt succeeded";

const shell = (command: string) => ({
  id: "call",
  name: "run_shell",
  arguments: { command },
});
const output = (content: string) => ({ callId: "call", content });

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

test("only a command the shell stopped at its own time limit counts as timed out, whatever follows its report", () => {
  const stopped = "command timed out after 30000ms: bun add --exact 'zod'";
  expect(
    [
      { callId: "call", content: stopped, isError: true },
      {
        callId: "call",
        content: `${stopped}\n\nzod: allowed by the approved build plan, without asking the person.`,
        isError: true,
      },
      output(stopped),
      output(`exit code 1\n${stopped}`),
      { callId: "call", content: "command aborted: sleep 30", isError: true },
    ].map(shellTimedOut),
  ).toEqual([true, true, false, false, false]);
});

test("every form of install the shell can run is told from a command that installs nothing", () => {
  for (const command of [
    "bun install",
    "cd client && bun i",
    "bun install --frozen-lockfile",
    "bun add --exact --cwd '.' 'zod'",
    "npm install",
  ])
    expect([command, installsPackages(command)]).toEqual([command, true]);
  for (const command of ["bun run build", "bun test", "ls node_modules"])
    expect([command, installsPackages(command)]).toEqual([command, false]);
});

test("once a call was stopped mid-work no later call makes a version, though it finishes", () => {
  const listed = output("a.txt");
  expect({
    whole: versionsCall(shell("ls"), listed, false),
    afterStopped: versionsCall(shell("ls"), listed, true),
  }).toEqual({ whole: true, afterStopped: false });
});

test("a write its caller stopped leaves the workspace marked for the next run, and a read its caller stopped does not", async () => {
  const dataDir = await realpath(
    await mkdtemp(join(tmpdir(), "builder-stopped-call-")),
  );
  try {
    const root = projectWorkspaceRoot(dataDir, "project");
    // Whether the run after one whose only call was stopped is told the workspace was left
    // half-written. The run's folder names its lease, which the tools release on dispose.
    const stoppedCall = async (name: string) => {
      const toolCwd = join(dataDir, name);
      await mkdir(toolCwd);
      const lease = () =>
        leaseProjectWorkspace({
          root,
          run: toolCwd,
          writerWaitMs: 0,
          signal: new AbortController().signal,
        });
      await lease();
      const tools = await createSidecarCodingTools({
        role: "coder",
        approval: "allow",
        workspace: {
          kind: "app",
          commands: {},
          commandModules: {},
          pageWatcher: "",
          kit: "",
        },
        packageInstall: "ask",
      })({ toolCwd, workdir: toolCwd, capabilities: {} } as never);
      await expect(
        tools.run(
          { id: "call", name, arguments: { path: "a.txt", content: "" } },
          AbortSignal.abort(),
        ),
      ).rejects.toThrow();
      await tools.dispose?.();
      const next = await lease();
      if (next.mode !== "writable") throw new Error("workspace_not_writable");
      next.markRecovered();
      await releaseProjectWorkspace(toolCwd, false);
      return next.interrupted;
    };

    expect({
      read: await stoppedCall("read_file"),
      write: await stoppedCall("write_file"),
    }).toEqual({ read: false, write: true });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an app started again with no command named installs when the command it last ran does", () => {
  const dev = {
    run: { command: "bun run dev", port: "PORT", extraPorts: [] },
    page: true,
  };
  expect({
    again: startInstalls(undefined, { command: "bun install && bun run dev" }),
    againPlain: startInstalls(undefined, { command: "bun run dev" }),
    neverStarted: startInstalls(undefined, undefined),
    replaced: startInstalls(dev, { command: "bun install && bun run dev" }),
  }).toEqual({
    again: true,
    againPlain: false,
    neverStarted: false,
    replaced: false,
  });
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
  const tools = await createSidecarCodingTools({
    role: "coder",
    approval: "allow",
    workspace: {
      kind: "app",
      commands: { "check-stack": "", "check-app": "" },
      commandModules: {},
      pageWatcher: "",
      kit: "",
    },
    packageInstall: "ask",
  })({
    toolCwd: tmpdir(),
    workdir: tmpdir(),
    capabilities: {},
  } as never);
  const described = (name: string) =>
    tools.definitions.find((tool) => tool.name === name)?.description;
  expect(described("run_shell")).toContain(
    "Builder adds check-stack and check-app to PATH: each is a shell command",
  );
  expect(described("run_shell")).toContain(SANDBOX_SHELL);
  expect(described(PACKAGE_INSTALL_TOOL)).toContain("refuses bunx, npx");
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
