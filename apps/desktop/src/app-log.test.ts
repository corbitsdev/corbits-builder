import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileLog, withoutToken } from "./app-log.ts";

const folders: string[] = [];
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "app-log-"));
  folders.push(made);
  return made;
};
afterEach(() => {
  for (const made of folders.splice(0))
    rmSync(made, { recursive: true, force: true });
});

test("a line is stamped and the one-time token is removed", () => {
  const dir = folder();
  const write = fileLog({
    folder: () => join(dir, "logs"),
    name: "desktop",
    maxBytes: 1000,
    keep: 2,
    now: () => new Date("2026-12-23T12:00:00Z"),
  });
  write(
    "[server] Builder server is at http://127.0.0.1:1/?local_token=abc123&x=1",
  );
  const text = readFileSync(join(dir, "logs", "desktop.log"), "utf8");
  expect(text).toBe(
    "2026-12-23T12:00:00.000Z [server] Builder server is at http://127.0.0.1:1/?local_token=[redacted]&x=1\n",
  );
});

test("the file rolls over at its size and keeps only the newest few", () => {
  const dir = folder();
  const write = fileLog({
    folder: () => dir,
    name: "d",
    maxBytes: 60,
    keep: 2,
  });
  for (let n = 0; n < 12; n++) write(`line ${String(n)} ${"x".repeat(30)}`);
  expect(readdirSync(dir).sort()).toEqual(["d.1.log", "d.2.log", "d.log"]);
  expect(readFileSync(join(dir, "d.log"), "utf8")).toContain("line 11");
});

test("a folder that cannot be made does not throw", () => {
  const write = fileLog({
    folder: () => "\0:",
    name: "d",
    maxBytes: 10,
    keep: 1,
  });
  expect(() => write("hello")).not.toThrow();
});

test("withoutToken leaves other text alone", () => {
  expect(withoutToken("nothing here")).toBe("nothing here");
});
