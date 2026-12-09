import { expect, test } from "bun:test";
import { pressedDesign } from "./quick-pick.tsx";

test("pressing the chosen design lets it go, and pressing another chooses that", () => {
  expect(pressedDesign("corner-bakery", "corner-bakery")).toBeNull();
  expect(pressedDesign("corner-bakery", "clean-counter")).toBe("clean-counter");
  expect(pressedDesign(null, "clean-counter")).toBe("clean-counter");
});
