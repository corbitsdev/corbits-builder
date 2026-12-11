import { describe, expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import raw from "./data.json";
import { Fonts } from "./schema.ts";
import screen from "./definition.ts";

const fonts = Fonts.assert(raw);
// What the hub reads from a design whose fonts are Inter and Space Mono.
const project = {
  "look.font-primary": "Inter",
  "look.font-secondary": "Space Mono",
};
const check = (input: unknown) =>
  validateInput("designer pick-fonts", screen, input, fonts, project);

describe("pick-fonts input", () => {
  test("an unknown list is refused with every list and how to fix it", () => {
    const result = check({
      proposed: { primary: "Fraunces" },
      list: "handwriting",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.wrong[0]?.field).toBe("list");
  });

  test("a proposed font that does not exist is refused with the closest real ones", () => {
    const result = check({ proposed: { secondary: "Robotto" } });
    if (result.ok) throw new Error("Robotto was accepted");
    expect(result.refusal.wrong[0]?.field).toBe("proposed");
    expect(Object.keys(result.refusal.wrong[0]?.choices ?? {})[0]).toBe(
      "Roboto",
    );
    expect(result.text).toContain("    Roboto");
  });
});
