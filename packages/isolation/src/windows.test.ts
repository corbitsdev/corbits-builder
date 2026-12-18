import { describe, expect, test } from "bun:test";
import { withChainOperators } from "./windows.ts";

describe("withChainOperators", () => {
  test("leaves a command without && or || alone", () => {
    expect(withChainOperators("ls | Select-Object -First 3")).toBe(
      "ls | Select-Object -First 3",
    );
  });

  test("rewrites && so the right side runs only after success", () => {
    const out = withChainOperators("cd app && bun install");
    expect(out).toContain("cd app; $__ok=$?");
    expect(out).toContain("if ($__ok) { bun install; $__ok=$? }");
    expect(out).toContain("exit $LASTEXITCODE");
  });

  test("rewrites || so the right side runs only after failure", () => {
    expect(withChainOperators("test-a || echo failed")).toContain(
      "if (-not $__ok) { echo failed; $__ok=$? }",
    );
  });

  test("judges a mixed chain left to right", () => {
    const out = withChainOperators("a && b || c");
    expect(out.indexOf("if ($__ok) { b")).toBeLessThan(
      out.indexOf("if (-not $__ok) { c"),
    );
  });

  test("ignores operators inside quotes, brackets and subexpressions", () => {
    for (const command of [
      `bash -c "a && b"`,
      "echo 'a || b'",
      "if (($x -eq 1) -and ($y -eq 2)) { echo a && echo b }",
      "echo $(a && b)",
      "echo [a && b]",
    ])
      expect(withChainOperators(command)).toBe(command);
  });

  test("keeps an escaped quote inside a string", () => {
    const command = 'echo "say `"hi`" && bye"';
    expect(withChainOperators(command)).toBe(command);
  });
});
