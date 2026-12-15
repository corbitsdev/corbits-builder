import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MODULE = join(import.meta.dir, "server-runtime.ts");
const ORIGIN = "http://localhost:8200";

const folders: string[] = [];
const children: Bun.Subprocess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const folder of folders.splice(0))
    await rm(folder, { recursive: true, force: true });
});

async function dataFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "builder-lock-"));
  folders.push(folder);
  return folder;
}

// A separate process, as a second server is: the lock is the operating system's, held per process.
// An owner that does not advertise stands for one that is starting or shutting down.
function start(
  folder: string,
  { advertise = true } = {},
): Bun.Subprocess<"ignore", "pipe", "inherit"> {
  const script = `
    import { claimDataDirectory, writeServerRuntime } from ${JSON.stringify(MODULE)};
    const folder = ${JSON.stringify(folder)};
    const claim = await claimDataDirectory(folder);
    if (claim?.owned) {
      if (${String(advertise)}) await writeServerRuntime(folder, ${JSON.stringify(ORIGIN)});
      console.log("owner");
      setInterval(() => {}, 60_000);
    } else {
      console.log(\`already at \${claim?.origin}\`);
    }
  `;
  const child = Bun.spawn([process.execPath, "-e", script], {
    stdout: "pipe",
    stderr: "inherit",
  });
  children.push(child);
  return child;
}

async function firstLine(child: Bun.Subprocess<"ignore", "pipe">) {
  const reader = child.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  return new TextDecoder().decode(value).trim();
}

test("a second process cannot own the data folder and learns the owner's origin", async () => {
  const folder = await dataFolder();
  const owner = start(folder);
  expect(await firstLine(owner)).toBe("owner");

  expect(await firstLine(start(folder))).toBe(`already at ${ORIGIN}`);
});

test("the data folder is free once its owner is killed", async () => {
  const folder = await dataFolder();
  const owner = start(folder);
  expect(await firstLine(owner)).toBe("owner");

  owner.kill("SIGKILL");
  await owner.exited;

  expect(await firstLine(start(folder))).toBe("owner");
});

test("a process waiting on an owner that never advertises takes over once that owner exits", async () => {
  const folder = await dataFolder();
  const owner = start(folder, { advertise: false });
  expect(await firstLine(owner)).toBe("owner");

  const waiter = start(folder);
  await Bun.sleep(300);
  owner.kill("SIGKILL");

  expect(await firstLine(waiter)).toBe("owner");
});
