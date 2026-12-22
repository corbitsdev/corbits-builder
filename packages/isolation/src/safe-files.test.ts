import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import * as fsPromises from "node:fs/promises";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { publishScreenshot } from "./look.ts";
import {
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "./safe-files.ts";
import { createTarget } from "./target.ts";

const testOnMac = process.platform === "darwin" ? test : test.skip;

let base: string;
let workspace: string;
let outside: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "safe-files-")));
  workspace = join(base, "workspace");
  outside = join(base, "outside");
  await mkdir(workspace);
  await mkdir(outside);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Swaps the workspace's `name` for a link outside, as a background command may at any moment. */
async function swap(name: string) {
  await rename(join(workspace, name), join(base, "moved"));
  await symlink(outside, join(workspace, name));
}

describe("a folder swapped after the host reached it", () => {
  test("does not lead a screenshot outside", async () => {
    const shot = join(base, "shot.png");
    await writeFile(shot, "new");
    await mkdir(join(workspace, "shots"));
    const { copyFile } = fsPromises;
    const copied = spyOn(fsPromises, "copyFile");
    copied.mockImplementation(async (...args) => {
      await swap("shots");
      return copyFile(...args);
    });
    try {
      await publishScreenshot(
        shot,
        workspace,
        join(workspace, "shots", "a.png"),
      );
    } finally {
      copied.mockRestore();
    }
    expect(await readdir(outside)).toEqual([]);
    expect(await readdir(join(base, "moved"))).toEqual(["a.png"]);
  });

  test("does not lead a target's link outside", async () => {
    const target = await createTarget({
      paths: {
        workspace,
        home: join(base, "home"),
        bin: join(base, "bin"),
        state: join(base, "state"),
        socket: join(base, "sock", "s.sock"),
      },
      commands: [],
      token: "test-token",
      isolation: "none",
    });
    const host = join(base, "run");
    await mkdir(host);
    await mkdir(join(workspace, "agents"));
    const { symlink: link } = fsPromises;
    const linked = spyOn(fsPromises, "symlink");
    linked.mockImplementationOnce(async (...args) => {
      await swap("agents");
      await link(...args);
    });
    try {
      await target.link("agents/one", host);
    } finally {
      linked.mockRestore();
    }
    expect(await readdir(outside)).toEqual([]);
    expect(await readdir(join(base, "moved"))).toEqual(["one"]);
  });
});

testOnMac(
  "on a volume without identity paths, files are written, read and removed, and links refused",
  async () => {
    const { open } = fsPromises;
    const missing = Object.assign(new Error("no such file"), {
      code: "ENOENT",
    });
    const absent = (path: unknown) => {
      if (String(path).startsWith("/.vol/")) throw missing;
    };
    const opened = spyOn(fsPromises, "open");
    opened.mockImplementation(async (...args) => {
      absent(args[0]);
      return open(...args);
    });
    const checked = spyOn(fsPromises, "stat");
    checked.mockRejectedValue(missing);
    try {
      await safeWriteInside(workspace, "a/b/file.txt", "text");
      const read = await safeReadInside(workspace, "a/b/file.txt");
      expect(new TextDecoder().decode(read)).toBe("text");
      await safeRemoveInside(workspace, "a/b", { recursive: true });
      expect(await readdir(join(workspace, "a"))).toEqual([]);

      await symlink(outside, join(workspace, "linked"));
      await rejects(safeWriteInside(workspace, "linked/file.txt", "text"));

      opened.mockImplementation(async (...args) => {
        absent(args[0]);
        if (basename(String(args[0])) === "late.txt") await swap("a");
        return open(...args);
      });
      await rejects(safeWriteInside(workspace, "a/late.txt", "text"));
      expect(await readdir(outside)).toEqual([]);
    } finally {
      opened.mockRestore();
      checked.mockRestore();
    }
  },
);
