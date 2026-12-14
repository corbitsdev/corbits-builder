import { expect, test } from "bun:test";
import { COORDINATOR_PROMPT } from "./prompt.ts";

test("coordinator prompt includes discovery interview guidance for all questions preference modes", () => {
  expect(COORDINATOR_PROMPT).toContain("## Asking the person");
  expect(COORDINATOR_PROMPT).toContain("opening context");
  expect(COORDINATOR_PROMPT).toContain('"Every decision"');
  expect(COORDINATOR_PROMPT).toContain('"Only essentials"');
  expect(COORDINATOR_PROMPT).toContain('"Decide for me"');
});
