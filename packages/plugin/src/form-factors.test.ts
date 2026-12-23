import { expect, test } from "bun:test";
import {
  FORM_FACTOR,
  formFactorsIn,
  heldAndLacking,
  projectFormFactors,
  WRITTEN_FORM_FACTORS,
} from "./form-factors.ts";

const BUILT_IN = formFactorsIn({
  "phone-app/FORM-FACTOR.md": "# Phone app",
  "phone-app/sizes.json": '[{"name":"phone","width":390,"height":844}]',
  "phone-app/platforms/ios.md": "# iOS",
});
const sizes = [{ name: "panel", width: 360, height: 480 }];
const whole = { label: "Panel", rules: "# Panel", sizes };

// Each form factor has a folder of the design named by its key, so no two may share one.
test.each([
  ["a built-in's name", { is: "phone-app" }, whole, "already names one"],
  ["its name on iOS", { is: "phone-app-ios" }, whole, "already names one"],
  ["an unknown base", { is: "panel" }, { basedOn: "tv" }, "based on tv, which"],
  ["no rules", { is: "panel" }, { label: "Panel", sizes }, "has no rules."],
  [
    "a platform it lacks",
    { is: "panel", platform: "macos" },
    whole,
    "panel has no platforms, so give it without a platform, or when",
  ],
])("a written form factor with %s is refused", (_, entry, own, why) => {
  const saved = {
    [FORM_FACTOR]: [entry],
    [WRITTEN_FORM_FACTORS]: { [entry.is]: own },
  };
  expect(projectFormFactors(saved, BUILT_IN)).toContain(why);
});

test("a project that saved no form factor holds and lacks none, whatever its design", () => {
  expect(heldAndLacking({}, BUILT_IN, {})).toBeUndefined();
});
