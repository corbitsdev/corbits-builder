import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { quickDesigns } from "./quick-designs.ts";

const TOKENS_FOLDER = new URL("../../tokens/", import.meta.url);
const TOKEN_FILE = /\.tokens\.json$/;

test("every token file in the folder is a quick design, so a new file cannot be forgotten", () => {
  const files = readdirSync(TOKENS_FOLDER)
    .filter((name) => TOKEN_FILE.test(name))
    .map((name) => name.replace(TOKEN_FILE, ""));
  expect(quickDesigns.map(({ id }) => id).toSorted()).toEqual(files.toSorted());
});
