import { test, expect } from "bun:test";
import { isIgnoredConsoleError, themeOutcome } from "./capture.ts";

test("only the sandboxed srcdoc script-blocked error is ignored", () => {
  expect(
    isIgnoredConsoleError(
      "Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(true);
  expect(
    isIgnoredConsoleError(
      "Blocked script execution in 'https://example.com/' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(false);
  expect(isIgnoredConsoleError("Uncaught TypeError: x is not a function")).toBe(
    false,
  );
  expect(
    isIgnoredConsoleError(
      "Failed to load resource: Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.",
    ),
  ).toBe(false);
});

test("a dark-pinned story skips its light variant; other mismatches fail", () => {
  expect(themeOutcome("light", false)).toBe("match");
  expect(themeOutcome("dark", true)).toBe("match");
  expect(themeOutcome("light", true)).toBe("pinned-dark");
  expect(themeOutcome("dark", false)).toBe("mismatch");
});
