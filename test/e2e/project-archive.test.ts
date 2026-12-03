import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

test("archiving a project frees the app workspace its Coder runs reuse, and no other project's", async () => {
  const archived = await hub.seedProject("Archived");
  const active = await hub.seedProject("Active");
  const kept = join(
    hub.dataDir,
    "local-sidecars",
    "sidecar",
    "project-workspaces",
  );
  for (const { projectId } of [archived, active]) {
    await mkdir(join(kept, projectId, "node_modules", "vite"), {
      recursive: true,
    });
    await writeFile(join(kept, projectId, "package.json"), "{}");
  }

  await hub.call("POST", `${archived.path}/archive`);

  expect(await readdir(kept)).toEqual([active.projectId]);
});
