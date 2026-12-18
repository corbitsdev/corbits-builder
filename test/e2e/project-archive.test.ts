import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startInProcessHub } from "./support/in-process-hub.ts";

let hub: Awaited<ReturnType<typeof startInProcessHub>>;

beforeAll(async () => {
  hub = await startInProcessHub();
}, 120_000);

afterAll(() => hub?.close());

// What a Coder run leaves in its project's workspace for the next one: installed packages.
async function installed(projectId: string) {
  const directory = hub.services.workspaces.directoryOf(projectId, "coder");
  await mkdir(join(directory, "node_modules", "vite"), { recursive: true });
  await writeFile(join(directory, "package.json"), "{}");
  return directory;
}

// The folder's entries, or undefined once it is gone.
async function listed(directory: string) {
  try {
    return (await readdir(directory)).sort();
  } catch {
    return undefined;
  }
}

test("archiving a project frees the app workspace its Coder runs reuse, and no other project's", async () => {
  const archived = await hub.seedProject("Archived");
  const active = await hub.seedProject("Active");
  const freed = await installed(archived.projectId);
  const kept = await installed(active.projectId);

  await hub.call("POST", `${archived.path}/archive`);

  expect(await listed(freed)).toBeUndefined();
  expect(await listed(kept)).toEqual(["node_modules", "package.json"]);
});
