import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findCarriageReturns } from "./line-endings.ts";

let root = "";
afterEach(async () => {
  if (root !== "") await rm(root, { recursive: true, force: true });
});

test("names the text files with a carriage return and leaves the rest", async () => {
  root = await mkdtemp(join(tmpdir(), "builder-eol-"));
  await mkdir(join(root, "plugins", "a", "node_modules", "dep"), {
    recursive: true,
  });
  await mkdir(join(root, "patches"), { recursive: true });
  await writeFile(join(root, "plugins", "a", "clean.md"), "one\ntwo\n");
  await writeFile(
    join(root, "plugins", "a", "windows.html"),
    "<p>\r\n</p>\r\n",
  );
  await writeFile(
    join(root, "plugins", "a", "node_modules", "dep", "x.js"),
    "a\r\nb\r\n",
  );
  await writeFile(
    join(root, "plugins", "a", "image.png"),
    Buffer.from([1, 13, 10, 2]),
  );
  await writeFile(join(root, "patches", "fix.patch"), "--- a\r\n+++ b\r\n");
  const found = await findCarriageReturns(root, ["plugins", "patches"]);
  expect(found.sort()).toEqual([
    join("patches", "fix.patch"),
    join("plugins", "a", "windows.html"),
  ]);
});

test("finds nothing in a clean tree", async () => {
  root = await mkdtemp(join(tmpdir(), "builder-eol-"));
  await mkdir(join(root, "packages"), { recursive: true });
  await writeFile(join(root, "packages", "a.ts"), "export const a = 1;\n");
  expect(await findCarriageReturns(root, ["packages"])).toEqual([]);
});
