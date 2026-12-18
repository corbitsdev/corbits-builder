import { describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insideReach } from "./session-files.ts";
import type { SessionContext } from "./shared.ts";

// The folders a coordinator may reach: its workspace, the app, and each agent's workspace, which it
// sees through a link (a junction on Windows, where symlinks need extra privileges).
async function layout() {
  const base = await realpath(await mkdtemp(join(tmpdir(), "builder-reach-")));
  const coordinatorWorkspace = join(base, "coordinator", "workspace");
  const appFolder = join(base, "app");
  const agentWorkspace = join(base, "runs", "agent-1", "workspace");
  const outside = join(base, "elsewhere");
  for (const folder of [
    coordinatorWorkspace,
    appFolder,
    agentWorkspace,
    outside,
  ])
    await mkdir(folder, { recursive: true });
  await mkdir(join(coordinatorWorkspace, "agents"), { recursive: true });
  await symlink(
    agentWorkspace,
    join(coordinatorWorkspace, "agents", "agent-1"),
    "junction",
  );
  const session = {
    coordinatorWorkspace,
    appFolder,
    project: { data: { runs: [{ runId: "agent-1" }] } },
    workspaceOf: () => agentWorkspace,
  } as unknown as SessionContext;
  return { base, session, coordinatorWorkspace, agentWorkspace, outside };
}

describe("insideReach", () => {
  test("accepts a file in the workspace, in a subfolder, and behind an agent link", async () => {
    const { base, session, coordinatorWorkspace, agentWorkspace } =
      await layout();
    try {
      await writeFile(join(coordinatorWorkspace, "brief.md"), "a");
      await mkdir(join(coordinatorWorkspace, "sub"));
      await writeFile(join(coordinatorWorkspace, "sub", "x.md"), "b");
      await writeFile(join(agentWorkspace, "Product-Brief.md"), "c");
      expect(
        await insideReach(session, join(coordinatorWorkspace, "brief.md")),
      ).toBe(join(coordinatorWorkspace, "brief.md"));
      expect(
        await insideReach(session, join(coordinatorWorkspace, "sub", "x.md")),
      ).toBe(join(coordinatorWorkspace, "sub", "x.md"));
      expect(
        await insideReach(
          session,
          join(coordinatorWorkspace, "agents", "agent-1", "Product-Brief.md"),
        ),
      ).toBe(join(agentWorkspace, "Product-Brief.md"));
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test("refuses a file outside every reachable folder", async () => {
    const { base, session, outside } = await layout();
    try {
      await writeFile(join(outside, "secret.md"), "x");
      expect(
        await insideReach(session, join(outside, "secret.md")),
      ).toBeUndefined();
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
