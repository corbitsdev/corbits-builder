import { expect, test } from "bun:test";
import { withoutResumeContext } from "../config/resume.ts";
import { withPluginHint } from "./tools.ts";

test("a field-matched hint names the font picker alone after the person's words and strips back to them", () => {
  const hinted = withPluginHint("fields", "the font is ugly", {});
  expect(hinted).toStartWith("the font is ugly\n\nBuilder's note");
  expect(hinted).toContain(
    'execute({ plugin: "designer", action: "pick-fonts" })',
  );
  expect(hinted).not.toContain("pick-colours");
  expect(withoutResumeContext(hinted)).toBe("the font is ugly");
});

// "small" is a size, not a typeface, but trigger words match it anyway: the false positive to measure.
test("a trigger hint follows a whole trigger word only", () => {
  expect(withPluginHint("triggers", "the font is too small", {})).toContain(
    "- designer pick-fonts:",
  );
  expect(
    withPluginHint("triggers", "I want to confront this problem", {}),
  ).toBe("I want to confront this problem");
});

test("an unrelated message, or the hint switched off, is delivered unchanged", () => {
  for (const hint of ["triggers", "fields"] as const)
    expect(withPluginHint(hint, "add a login page", {})).toBe(
      "add a login page",
    );
  expect(withPluginHint("off", "the font is ugly", {})).toBe(
    "the font is ugly",
  );
  const off = { designer: { enabled: false, values: {} } };
  expect(withPluginHint("fields", "the font is ugly", off)).toBe(
    "the font is ugly",
  );
});
