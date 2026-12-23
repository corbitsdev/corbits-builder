import { expect, test } from "bun:test";
import { chooseWindowsShell } from "./windows-shell.ts";

const GIT = "C:\\Program Files\\Git\\bin\\bash.exe";
const BUSY = "C:\\Program Files\\BusyBox\\busybox64.exe";
const base = {
  bun: "C:\\bun.exe",
  env: { ProgramFiles: "C:\\Program Files", PATH: "C:\\tools" },
};
const has =
  (...found: string[]) =>
  (path: string) =>
    found.includes(path);

test("Git Bash is preferred, with no warning", () => {
  const shell = chooseWindowsShell({ ...base, exists: has(GIT, BUSY) });
  expect(shell).toEqual({ kind: "gitbash", exe: GIT, args: ["-c"] });
});

test("BusyBox is next, and says Git Bash was missing", () => {
  const shell = chooseWindowsShell({ ...base, exists: has(BUSY) });
  expect(shell.kind).toBe("busybox");
  expect(shell.args).toEqual(["sh", "-c"]);
  expect(shell.warning).toContain("Git Bash was not found");
});

test("Bun's shell is the fallback, with a warning", () => {
  const shell = chooseWindowsShell({ ...base, exists: has() });
  expect(shell).toMatchObject({
    kind: "bun",
    exe: "C:\\bun.exe",
    args: ["exec"],
  });
  expect(shell.warning).toContain("Git Bash was not found");
  expect(shell.warning).toContain("BusyBox was not found");
});

test("BUILDER_WINDOWS_SHELL picks a shell that exists", () => {
  const env = { ...base.env, BUILDER_WINDOWS_SHELL: "busybox" };
  const shell = chooseWindowsShell({ ...base, env, exists: has(GIT, BUSY) });
  expect(shell).toEqual({ kind: "busybox", exe: BUSY, args: ["sh", "-c"] });
});

test("BUILDER_WINDOWS_SHELL=powershell is honoured", () => {
  const env = { ...base.env, BUILDER_WINDOWS_SHELL: "powershell" };
  const shell = chooseWindowsShell({ ...base, env, exists: has(GIT) });
  expect(shell.kind).toBe("powershell");
});

test("a requested shell that is missing falls back with a warning", () => {
  const env = {
    ...base.env,
    BUILDER_BUSYBOX: "C:\\nope.exe",
    BUILDER_WINDOWS_SHELL: "busybox",
  };
  const shell = chooseWindowsShell({ ...base, env, exists: has(GIT) });
  expect(shell.kind).toBe("gitbash");
  expect(shell.warning).toContain("BusyBox was requested but was not found");
});
