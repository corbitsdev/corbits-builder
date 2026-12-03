import { expect, test } from "bun:test";
import { PATCH_STOPPED } from "../config/tools.ts";
import { patchCalls, runPatch } from "./apply-patch.ts";

const patch = (...lines: string[]) =>
  ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");

test("maps add, multi-hunk update, move, and delete to ordered calls", () => {
  const text = patch(
    "*** Add File: src/new.ts",
    "+export const a = 1;",
    "+",
    "*** Update File: src/app.ts",
    "@@ function one",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 3;",
    "@@",
    "",
    "-return b;",
    "+return a + b;",
    "*** End of File",
    "*** Update File: src/it's.ts",
    "*** Move to: lib/new.ts",
    "-old",
    "+new",
    "*** Delete File: src/gone.ts",
  );
  expect(
    patchCalls(text, "call").map((call) => [call.name, call.arguments]),
  ).toEqual([
    ["write_file", { path: "src/new.ts", content: "export const a = 1;\n\n" }],
    [
      "edit_file",
      {
        path: "src/app.ts",
        old_string: "const a = 1;\nconst b = 2;",
        new_string: "const a = 1;\nconst b = 3;",
      },
    ],
    [
      "edit_file",
      {
        path: "src/app.ts",
        old_string: "\nreturn b;",
        new_string: "\nreturn a + b;",
      },
    ],
    [
      "run_shell",
      { command: "mkdir -p -- 'lib' && mv -- 'src/it'\\''s.ts' 'lib/new.ts'" },
    ],
    ["edit_file", { path: "lib/new.ts", old_string: "old", new_string: "new" }],
    ["run_shell", { command: "rm -- 'src/gone.ts'" }],
  ]);
});

test.each([
  ["absolute path", patch("*** Delete File: /etc/passwd")],
  ["traversal path", patch("*** Add File: src/../../x.ts", "+x")],
  ["moved traversal", patch("*** Update File: a.ts", "*** Move to: ../a.ts")],
  ["NUL path", patch("*** Delete File: a\0b.ts")],
  [
    "empty hunk after valid step",
    patch("*** Add File: b.ts", "+b", "*** Update File: a.ts", "@@", "+x"),
  ],
])("refuses %s before any call runs", (_name, text) => {
  expect(() => patchCalls(text, "call")).toThrow(/^invalid_patch: /);
});

test("runPatch rejects unoffered tools upfront and stops on non-zero shell exit", async () => {
  const ran: string[] = [];
  const refused = await runPatch(
    "refused",
    patch("*** Add File: a.ts", "+x", "*** Delete File: b.ts"),
    (name) => name !== "run_shell",
    async (step) => {
      ran.push(step.name);
      return { callId: step.id, content: "ok" };
    },
  );
  expect(refused).toEqual({
    callId: "refused",
    content: "unknown_tool: run_shell",
    isError: true,
  });
  expect(ran).toEqual([]);

  const stopped = await runPatch(
    "stopped",
    patch("*** Delete File: missing.ts", "*** Add File: after.ts", "+x"),
    () => true,
    async (step) => {
      ran.push(step.name);
      return { callId: step.id, content: "exit code 1\nrm: missing.ts" };
    },
  );
  expect(stopped.isError).toBe(true);
  expect(String(stopped.content)).toContain(PATCH_STOPPED);
  expect(ran).toEqual(["run_shell"]);
});
