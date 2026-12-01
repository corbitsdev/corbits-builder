import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolCall, ToolRunner } from "@intx/types/runtime";
import {
  createTypeProbeBatcher,
  typeProbe,
  typeProbeBatch,
} from "./type-probe.ts";

const roots: string[] = [];
afterAll(() =>
  Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))),
);

async function makeWorkspace() {
  const workspace = await mkdtemp(join(tmpdir(), "sb-type-probe-"));
  roots.push(workspace);
  await mkdir(join(workspace, "client", "src"), { recursive: true });
  await mkdir(join(workspace, "server", "src"), { recursive: true });
  await writeFile(join(workspace, "client", "tsconfig.json"), "{}");
  await writeFile(join(workspace, "server", "tsconfig.json"), "{}");
  return workspace;
}

function fakeExecutor(output = "") {
  const calls: ToolCall[] = [];
  const executor: ToolRunner = {
    async run(call) {
      calls.push(call);
      return { callId: call.id, content: output };
    },
  };
  return { executor, calls };
}

test("a single-file write runs tsc once for its package", async () => {
  const workspace = await makeWorkspace();
  const { executor, calls } = fakeExecutor();
  const report = await typeProbe(
    executor,
    workspace,
    "client/src/App.tsx",
    "c1",
    new AbortController().signal,
  );
  expect(calls).toHaveLength(1);
  expect(String(calls[0]?.arguments["command"])).toContain("tsc -p 'client'");
  expect(report).toBe("tsc -p client: no type errors.");
});

test("a multi-file concurrent write batch runs tsc exactly once after all writes complete", async () => {
  const workspace = await makeWorkspace();
  const { executor, calls } = fakeExecutor();
  const batcher = createTypeProbeBatcher();
  const events: string[] = [];
  const signal = new AbortController().signal;

  const runWrite = async (id: string, path: string, delayMs: number) => {
    batcher.enter();
    try {
      await Bun.sleep(delayMs);
      events.push(`wrote:${path}`);
      const batch = batcher.leave(path);
      if (!batch) return "";
      events.push("probe");
      return await typeProbeBatch(executor, workspace, batch, id, signal);
    } catch (error) {
      batcher.leave();
      throw error;
    }
  };

  const results = await Promise.all([
    runWrite("w1", "client/src/a.tsx", 5),
    runWrite("w2", "client/src/b.tsx", 15),
    runWrite("w3", "client/src/c.tsx", 10),
  ]);

  expect(calls).toHaveLength(1);
  expect(String(calls[0]?.arguments["command"])).toContain("tsc -p 'client'");
  // Probe ran only after all three writes finished.
  expect(events.slice(0, 3).sort()).toEqual([
    "wrote:client/src/a.tsx",
    "wrote:client/src/b.tsx",
    "wrote:client/src/c.tsx",
  ]);
  expect(events[3]).toBe("probe");
  expect(results.filter(Boolean)).toEqual(["tsc -p client: no type errors."]);
});

test("a multi-file batch still probes succeeded writes when the last write in the batch fails", async () => {
  const workspace = await makeWorkspace();
  const { executor, calls } = fakeExecutor();
  const batcher = createTypeProbeBatcher();
  const signal = new AbortController().signal;

  const succeeded = (async () => {
    batcher.enter();
    await Bun.sleep(5);
    const batch = batcher.leave("client/src/ok.tsx");
    return batch
      ? typeProbeBatch(executor, workspace, batch, "w1", signal)
      : "";
  })();
  const failed = (async () => {
    batcher.enter();
    await Bun.sleep(15);
    const batch = batcher.leave();
    return batch
      ? typeProbeBatch(executor, workspace, batch, "w2", signal)
      : "";
  })();

  const reports = await Promise.all([succeeded, failed]);
  expect(calls).toHaveLength(1);
  expect(reports).toEqual(["", "tsc -p client: no type errors."]);
});

test("a thrown last write preserves earlier succeeded paths for the next tool call to drain", async () => {
  const workspace = await makeWorkspace();
  const { executor, calls } = fakeExecutor();
  const batcher = createTypeProbeBatcher();
  const signal = new AbortController().signal;

  const succeeded = (async () => {
    batcher.enter();
    await Bun.sleep(5);
    return batcher.leave("client/src/ok.tsx");
  })();
  const thrown = (async () => {
    batcher.enter();
    await Bun.sleep(15);
    try {
      throw new Error("install failed");
    } finally {
      batcher.abort();
    }
  })();

  expect(await succeeded).toBeUndefined();
  await expect(thrown).rejects.toThrow("install failed");

  // Next tool call drains the preserved batch and runs the deferred typecheck.
  const drained = batcher.drain();
  expect(drained).toEqual(["client/src/ok.tsx"]);
  expect(batcher.drain()).toBeUndefined();
  const report = await typeProbeBatch(
    executor,
    workspace,
    drained!,
    "next",
    signal,
  );
  expect(calls).toHaveLength(1);
  expect(report).toBe("tsc -p client: no type errors.");
});

test("a batch spanning multiple packages deduplicates per package and ignores non-TS files", async () => {
  const workspace = await makeWorkspace();
  const { executor, calls } = fakeExecutor();
  const report = await typeProbeBatch(
    executor,
    workspace,
    [
      "client/src/a.tsx",
      "client/src/b.tsx",
      "README.md",
      "server/src/index.ts",
      "server/src/routes.ts",
    ],
    "b1",
    new AbortController().signal,
  );
  expect(calls).toHaveLength(2);
  expect(calls.map((c) => String(c.arguments["command"]))).toEqual([
    expect.stringContaining("tsc -p 'client'"),
    expect.stringContaining("tsc -p 'server'"),
  ]);
  expect(report).toBe(
    "tsc -p client: no type errors.\ntsc -p server: no type errors.",
  );
});

test("a throwing second package probe preserves type errors from the first package", async () => {
  const workspace = await makeWorkspace();
  const executor: ToolRunner = {
    run: async (call) => {
      const command = String(call.arguments["command"] ?? "");
      if (command.includes("'client'")) {
        return {
          callId: call.id,
          content: "src/App.tsx(1,1): error TS2322: bad prop",
        };
      }
      throw new Error("tool_deadline_exceeded");
    },
  };
  const report = await typeProbeBatch(
    executor,
    workspace,
    ["client/src/a.tsx", "server/src/index.ts"],
    "b2",
    new AbortController().signal,
  );
  expect(report).toContain("tsc -p client: 1 type error");
  expect(report).toContain("TS2322");
});
