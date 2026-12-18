import { describe, expect, test } from "bun:test";
import { isDockPendingApproval } from "./artifact-pane.tsx";

const dock = { artifactId: "a1", kind: "build_plan", version: 3 };

describe("isDockPendingApproval", () => {
  test.each<[string, string, number | null, boolean]>([
    ["the document and version the card approves", "build_plan", 3, true],
    ["a document filed under its artifact", "build_plan:a1", 3, true],
    ["another version of that document", "build_plan", 2, false],
    ["a document still loading", "build_plan", null, false],
    ["another document", "prd", 3, false],
  ])("%s", (_, id, version, handled) => {
    expect(isDockPendingApproval(id, version, dock)).toBe(handled);
  });

  test("no approval in the box leaves the reader's Approve", () => {
    expect(isDockPendingApproval("build_plan", 3, null)).toBe(false);
  });
});
