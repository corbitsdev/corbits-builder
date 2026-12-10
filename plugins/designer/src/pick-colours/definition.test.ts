import { describe, expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import screen from "./definition.ts";

// What the hub reads from a design whose primary is orange on white.
const project = {
  "look.color-primary": "#e98428",
  "look.color-background": "#ffffff",
};
const check = (input: unknown) =>
  validateInput("designer pick-colours", screen, input, undefined, project);

describe("pick-colours input", () => {
  test("a color not in the accepted format is refused with the format and an example", () => {
    const result = check({ proposed: { primary: "brand blue" } });
    if (result.ok) throw new Error("brand blue was accepted");
    expect(result.refusal.wrong[0]?.field).toBe("proposed");
    expect(result.text).toContain('"brand blue"');
  });

  test("a proposal of the colors in use is refused, whatever its case", () => {
    const result = check({
      proposed: { primary: "#E98428", background: "#ffffff" },
    });
    if (result.ok) throw new Error("the colors in use were proposed");
    expect(result.refusal.wrong[0]?.field).toBe("proposed");
  });
});
