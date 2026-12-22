import { expect, test } from "bun:test";
import { bareTitle, designTitle, formFactorLabel } from "./form-factor.ts";

test("a title gets its form factor and platform once, unless it says both already", () => {
  const ios = ["phone-app/ios"];
  expect(formFactorLabel("phone-app/ios")).toBe("Phone app (iOS)");
  expect(formFactorLabel("mac-menu-bar")).toBe("Mac menu bar");
  expect(designTitle("Pastel", ios)).toBe("Pastel — Phone app (iOS)");
  expect(designTitle("Pastel — Phone app (iOS)", ios)).toBe(
    "Pastel — Phone app (iOS)",
  );
  expect(designTitle("Pastel phone app, iOS", ios)).toBe(
    "Pastel phone app, iOS",
  );
  expect(designTitle("Pastel phone app", ios)).toBe(
    "Pastel phone app — Phone app (iOS)",
  );
  expect(bareTitle("Pastel — Phone app (iOS)", ios)).toBe("Pastel");
  expect(bareTitle("Pastel — Phone app (iOS)", ["watch-app"])).toBe(
    "Pastel — Phone app (iOS)",
  );
});
