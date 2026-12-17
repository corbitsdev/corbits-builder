import { expect, test } from "bun:test";
import {
  parsePointerCursors,
  writePointerCursors,
} from "./pointer-cursors-setting.ts";
import { readStoredPreference } from "./stored-preference.ts";

test("parses valid pointer cursor values and rejects malformed ones", () => {
  expect(parsePointerCursors("on")).toBe("on");
  expect(parsePointerCursors("off")).toBe("off");
  expect(parsePointerCursors("")).toBeNull();
  expect(parsePointerCursors("true")).toBeNull();
  expect(parsePointerCursors("unexpected")).toBeNull();
});

test("defaults to unset and persists on and off states", () => {
  expect(readStoredPreference("builder-pointer-cursors")).toBeNull();
  writePointerCursors(true);
  expect(readStoredPreference("builder-pointer-cursors")).toBe("on");
  writePointerCursors(false);
  expect(readStoredPreference("builder-pointer-cursors")).toBe("off");
});
