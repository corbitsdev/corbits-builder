import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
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
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "./safe-files.ts";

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

testOnMac(
  "a volume without identity paths is reached by ordinary ones, and links are still refused",
  async () => {
    const { open } = fsPromises;
    const opened = spyOn(fsPromises, "open");
    const checked = spyOn(fsPromises, "stat");
    checked.mockRejectedValue(new Error("no identity paths here"));
    try {
      await safeWriteInside(workspace, "a/b/file.txt", "text");
      const read = await safeReadInside(workspace, "a/b/file.txt");
      expect(new TextDecoder().decode(read)).toBe("text");
      await safeRemoveInside(workspace, "a/b", { recursive: true });
      expect(await readdir(join(workspace, "a"))).toEqual([]);

      await symlink(outside, join(workspace, "linked"));
      await rejects(safeWriteInside(workspace, "linked/file.txt", "text"));

      opened.mockImplementation(async (...args) => {
        if (basename(String(args[0])) === "late.txt") await swap("a");
        return open(...args);
      });
      await rejects(safeWriteInside(workspace, "a/late.txt", "text"));
      expect(await readdir(outside)).toEqual([]);
      for (const [path] of opened.mock.calls)
        expect(String(path)).not.toStartWith("/.vol/");
    } finally {
      opened.mockRestore();
      checked.mockRestore();
    }
  },
);
