import { expect, test } from "bun:test";
import {
  IMPORTED_PROJECT_LEAD,
  attachedNote,
} from "@corbits-builder/schemas/conversation";
import { importedPrompt } from "./transcript-layout.tsx";

test("an import's opening message yields the person's own words", () => {
  const note = attachedNote([".inputs/attached/prices.csv"]);
  const opened = (rest: string) =>
    importedPrompt(`${IMPORTED_PROJECT_LEAD}${rest}`);
  expect(opened("\n\n\nAdd wholesale.\n\nThen ship.")).toBe(
    "Add wholesale.\n\nThen ship.",
  );
  expect(opened(`\n${note}\n\nAdd wholesale.`)).toBe("Add wholesale.");
  expect(opened(`\n${note}`)).toBe("");
  expect(opened("")).toBe("");
});
