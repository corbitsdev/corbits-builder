import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { overrideCss } from "@corbits-builder/schemas/theme-tokens";
import { quickDesignById, quickDesigns } from "./quick-designs.ts";

const TOKENS_FOLDER = new URL("../../tokens/", import.meta.url);
const TOKEN_FILE = /\.tokens\.json$/;

test("every token file in the folder is a quick design, so a new file cannot be forgotten", () => {
  const files = readdirSync(TOKENS_FOLDER)
    .filter((name) => TOKEN_FILE.test(name))
    .map((name) => name.replace(TOKEN_FILE, ""));
  expect(quickDesigns.map(({ id }) => id).toSorted()).toEqual(files.toSorted());
});

test("quick design ids are unique", () => {
  const ids = quickDesigns.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
});

test.each(quickDesigns)("the $id quick design reads as a look", (design) => {
  expect(Object.keys(design.look.light).length).toBeGreaterThan(0);
  expect(quickDesignById(design.id)).toBe(design);
});

test.each(quickDesigns)(
  "the $id quick design previews as a stylesheet that sets its nav tone",
  ({ look }) => {
    expect(overrideCss(look)).toContain(`--nav:${look.light.nav}!important`);
  },
);

test.each(quickDesigns)(
  "the $id quick design sets a dark value for each light token",
  ({ look }) => {
    expect(Object.keys(look.dark)).toEqual(Object.keys(look.light));
  },
);

test("an unknown id has no quick design", () => {
  expect(quickDesignById("no-such-design")).toBeUndefined();
});
