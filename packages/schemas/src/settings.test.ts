import { expect, test } from "bun:test";
import { readBuilderPreferences, type BuilderPreferences } from "./settings.ts";

test("a saved tone that Builder does not know leaves the other preferences as they are", () => {
  const others: BuilderPreferences = {
    verbosity: "terse",
    askBeforeBuild: false,
  };
  expect(readBuilderPreferences({ ...others, personality: "gruff" })).toEqual(
    others,
  );
});
