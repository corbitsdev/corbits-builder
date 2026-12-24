import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool } from "@corbits-builder/ai";
import { agent as defineCoreAgent } from "@corbits-experimental/core";
import {
  callTool,
  createInferenceScripted,
  say,
} from "@corbits-experimental/core-adapter-inference-scripted";
import { openCore, type Core } from "./runtime.ts";

const opened: { core: Core; dir: string }[] = [];

afterEach(async () => {
  for (const { core, dir } of opened.splice(0)) {
    await core.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const shellTool: Tool = {
  name: "shell",
  description: "Test shell",
  inputSchema: {
    type: "object",
    properties: { command: { type: "string" } },
    required: ["command"],
  },
  handler: (args) =>
    args["command"] === "builder file --kind brief"
      ? "exit code 2\nbuilder: no brief.md in the workspace"
      : "exit code 0\nok",
};

const specialist = defineCoreAgent({
  name: "specialist",
  instructions: "You are a specialist.",
  conversation: true,
  tools: [shellTool],
});

async function runChild(core: Core, projectId: string, agent: string) {
  const childKey = `${projectId}/${agent}`;
  core.registerChild(childKey, { director: specialist, shellTool });
  try {
    const run = await core.runtime.start(core.childDirector, "work", {
      labels: { projectId, childKey },
    });
    await run.settled();
    return run;
  } finally {
    core.unregisterChild(childKey);
  }
}

function coreWith(
  script: Parameters<typeof createInferenceScripted>[0]["script"],
) {
  const dir = mkdtempSync(join(tmpdir(), "builder-run-diagnostics-"));
  const core = openCore({
    dbPath: join(dir, "core.db"),
    inference: createInferenceScripted({ script }),
  });
  opened.push({ core, dir });
  return core;
}

test("each run of a project says where it is, what it ran and which commands failed", async () => {
  const core = coreWith([
    callTool("shell", { command: "ls" }),
    callTool("shell", { command: "builder file --kind brief" }),
    say("done"),
    say("another project's work"),
  ]);
  const report = await runChild(core, "sb-one", "agent-1");
  await runChild(core, "sb-two", "agent-2");

  const [log, ...others] = await core.readRunLogs("sb-one");
  expect(others).toEqual([]);
  expect(log?.summary).toMatchObject({
    runId: report.id,
    director: "child-director",
    childKey: "sb-one/agent-1",
    phase: "idle",
    openGates: [],
    inferences: 3,
    usage: { input: 30, output: 15 },
    compactions: 0,
    modelErrors: 0,
    shellCalls: 2,
    failedShellCalls: 1,
  });
  expect(log?.summary.lastEvent?.seq).toBeGreaterThan(0);
  expect(log?.events.length).toBe(log?.summary.lastEvent?.seq);
  expect(
    log?.shellCalls.map(({ command, exitCode, outputTail }) => ({
      command,
      exitCode,
      outputTail,
    })),
  ).toEqual([
    { command: "ls", exitCode: 0, outputTail: "exit code 0\nok" },
    {
      command: "builder file --kind brief",
      exitCode: 2,
      outputTail: "exit code 2\nbuilder: no brief.md in the workspace",
    },
  ]);
});

test("a model call that came back with an error is counted and the last one named", async () => {
  const core = coreWith([
    { message: "Too many requests", code: "rate-limited", retryable: false },
  ]);
  await runChild(core, "sb-limited", "agent-1");

  const [log] = await core.readRunLogs("sb-limited");
  expect(log?.summary.modelErrors).toBe(1);
  expect(log?.summary.lastModelError).toMatchObject({
    code: "rate-limited",
    message: "Too many requests",
  });
  expect(log?.modelTurns).toMatchObject([
    { ok: false, error: { code: "rate-limited" } },
  ]);
});
