import { describe, expect, test } from "bun:test";
import { neighbourTab, parseProjectTabs, withTab } from "./project-tabs.ts";

describe("project tabs", () => {
  test("opening a project adds its tab at the end, once", () => {
    expect(withTab(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(withTab(["a", "b"], "a")).toEqual(["a", "b"]);
  });

  test("closing a tab hands over to the one after it, else the one before", () => {
    expect(neighbourTab(["a", "b", "c"], "b")).toBe("c");
    expect(neighbourTab(["a", "b", "c"], "c")).toBe("b");
    expect(neighbourTab(["a"], "a")).toBeNull();
  });

  test("a stored list that is not a list of ids opens no tabs", () => {
    expect(parseProjectTabs('["a","b"]')).toEqual(["a", "b"]);
    expect(parseProjectTabs("{}")).toEqual([]);
    expect(parseProjectTabs("not json")).toEqual([]);
  });
});
