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
import type { PluginTool, ToolContext } from "@corbits-builder/plugin/tools";
import { PACKAGE_INSTALL_TOOL } from "@corbits-builder/schemas/package-install";
import { SANDBOX_SHELL } from "./posix-sandbox.ts";
import { codingTools } from "./coding-tool-dispatch.ts";
import type { Sandbox } from "./sandbox-client.ts";
import { spliceDesignScreens, STARTER_HOME_SCREEN } from "./starter.ts";
import type { ToolCall } from "./tool-call.ts";
import type {
  WorkspacePolicy,
  WorkspaceSession,
} from "./workspace-lifecycle.ts";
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

const CODER: WorkspacePolicy = {
  role: "coder",
  workspace: {
    kind: "app",
    commands: { "check-stack": "", "check-app": "" },
    commandModules: {},
    pageWatcher: "",
    browser: false,
    packageInstall: "ask",
  },
};
const DESIGNER: WorkspacePolicy = {
  role: "designer",
  workspace: { kind: "design", commands: {}, commandModules: {} },
};

function fakeSandbox(run: Sandbox["run"]): Sandbox {
  return {
    run,
    command: async () => ({ exitCode: 0, output: "" }),
    reports: async () => [],
    app: async () => {
      throw new Error("no app");
    },
    browser: async () => {
      throw new Error("no browser");
    },
    appState: async () => undefined,
    restartApp: async () => undefined,
    alive: () => true,
    dispose: async () => undefined,
  };
}

// A slot's session as the coding tools use it, over a sandbox the test supplies.
function fakeSession(directory: string, sandbox: Sandbox): WorkspaceSession {
  return {
    directory,
    open: async () => sandbox,
    current: () => Promise.resolve(sandbox),
    versions: () => undefined,
    declaredRun: () => undefined,
    readOnlyPaths: () => [],
    designSubmission: () => undefined,
    consumeSetupFailure: () => undefined,
    markSetupReady: async () => undefined,
    noteCheck: () => undefined,
    noteChange: () => undefined,
    fileWorkspace: async () => 0,
    approvedPackages: async () => ({ installsFreely: false, documents: [] }),
  } as unknown as WorkspaceSession;
}

function context(workspace: string | undefined, id: string): ToolContext {
  return {
    role: "coder",
    call: { id, name: "" },
    signal: new AbortController().signal,
    hub: {} as ToolContext["hub"],
    workspace,
    credentials: {} as ToolContext["credentials"],
  };
}

async function call(
  tools: PluginTool[],
  workspace: string | undefined,
  name: string,
  args: Record<string, unknown>,
) {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.run(args as never, context(workspace, `${name}-call`));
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

test("a passing check whose version did not reach the app repository is not filed, and the coder is told so", async () => {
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

test("the coder's shell names the commands Builder puts on its PATH and what the sandbox has", () => {
  const tools = codingTools({ session: () => undefined }, CODER);
  const described = (name: string) =>
    tools.find((tool) => tool.name === name)?.description;
  expect(described("run_shell")).toContain(
    "Builder adds check-stack and check-app to PATH: each is a shell command",
  );
  expect(described("run_shell")).toContain(SANDBOX_SHELL);
  expect(described(PACKAGE_INSTALL_TOOL)).toContain("refuses bunx, npx");
  expect(
    tools.find((tool) => tool.name === PACKAGE_INSTALL_TOOL)?.approval,
  ).toBe("ask");
  expect(tools.every((tool) => tool.workspace === true)).toBe(true);
});

test("a designer is given only the file tools and check_design", () => {
  expect(
    codingTools({ session: () => undefined }, DESIGNER)
      .map((tool) => tool.name)
      .sort(),
  ).toEqual(["check_design", "edit_file", "grep", "read_file", "write_file"]);
});

test("a call in a run whose workspace is not open is told so and changes nothing", async () => {
  const tools = codingTools({ session: () => undefined }, CODER);
  const result = await call(tools, "/nowhere", "read_file", { path: "a.txt" });
  expect(result).toMatchObject({ isError: true });
  expect(
    typeof result === "object" && "content" in result && result.content,
  ).toStartWith("workspace_unprepared:");
});

test("a write of what the file already holds is not run again", async () => {
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "builder-unchanged-")),
  );
  const ran: string[] = [];
  const sandbox = fakeSandbox(async (call: ToolCall) => {
    ran.push(call.name);
    return { callId: call.id, content: "ok" };
  });
  try {
    await writeFile(join(workspace, "a.txt"), "same");
    const tools = codingTools(
      { session: () => fakeSession(workspace, sandbox) },
      CODER,
    );
    const result = await call(tools, workspace, "write_file", {
      path: "a.txt",
      content: "same",
    });
    expect(result).toMatchObject({
      content: expect.stringContaining("unchanged:"),
    });
    expect(ran).toEqual([]);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a shell result's saved copy reads back through read_file", async () => {
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "builder-saved-")),
  );
  const slot = join(workspace, "slot");
  const directory = join(slot, "workspace");
  const sandbox = fakeSandbox(async (call: ToolCall) => ({
    callId: call.id,
    content: "ran",
  }));
  try {
    await mkdir(join(slot, "home", "tool-output"), { recursive: true });
    await mkdir(directory);
    await writeFile(join(slot, "home", "tool-output", "shell-abc"), "whole");
    const tools = codingTools(
      { session: () => fakeSession(directory, sandbox) },
      CODER,
    );
    expect(
      await call(tools, directory, "read_file", {
        path: "tool-output:///shell-abc",
      }),
    ).toEqual({ content: "whole" });
    expect(
      await call(tools, directory, "read_file", {
        path: "tool-output:///shell-missing",
      }),
    ).toMatchObject({ isError: true });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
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

  const sandbox = fakeSandbox(async (call: ToolCall) => {
    const path = String(call.arguments["path"]);
    await writeFile(join(workspace, path), String(call.arguments["content"]));
    return { callId: call.id, content: `wrote ${path}` };
  });
  const session = fakeSession(workspace, sandbox);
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
    const tools = codingTools({ session: () => session }, DESIGNER);
    const write = (path: string, content: string) =>
      call(tools, workspace, "write_file", { path, content });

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
    removal.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  }
});

async function runShellWithMock(commands: readonly string[]) {
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "builder-bg-")),
  );
  const ran: string[] = [];
  const sandbox = fakeSandbox(async (call: ToolCall) => {
    ran.push(String(call.arguments["command"]));
    return { callId: call.id, content: "ok" };
  });
  try {
    const tools = codingTools(
      { session: () => fakeSession(workspace, sandbox) },
      {
        ...CODER,
        workspace: { ...CODER.workspace, commands: {} },
      } as WorkspacePolicy,
    );
    const results = [];
    for (const command of commands)
      results.push(
        (await call(
          tools,
          workspace,
          "run_shell",
          shell(command).arguments,
        )) as {
          content: string;
          isError?: true;
        },
      );
    return { ran, results };
  } finally {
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
