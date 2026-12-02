import { expect, test } from "bun:test";
import { composeCoordinatorPrompt } from "./prompt.ts";

test("coordinator prompt includes discovery interview guidance for all questions preference modes", () => {
  const prompt = composeCoordinatorPrompt();
  expect(prompt).toContain("## Asking the person");
  expect(prompt).toContain("opening context");
  expect(prompt).toContain('"Every decision"');
  expect(prompt).toContain('"Only essentials"');
  expect(prompt).toContain('"Decide for me"');
});

test("coordinator prompt states that person-facing screen calls run alone in their turn", () => {
  const prompt = composeCoordinatorPrompt();
  expect(prompt).toContain("opens a screen for the person");
  expect(prompt).toContain("alone in its turn");
});
