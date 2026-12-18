import { describe, expect, test } from "bun:test";
import { DEL, END, INS } from "@corbits-builder/plugin-ui/markdown";
import { markChanges } from "./revisions.ts";

describe("markChanges", () => {
  test("marks changed image lines whole so old and new filenames never concatenate", () => {
    const before = "![Home screen](manual/01-home-v1.png)";
    const after = "![Home screen](manual/01-home-v2.png)";
    const marked = markChanges(before, after);
    expect(marked).toBe(
      `${DEL}![Home screen](manual/01-home-v1.png)${END}\n${INS}![Home screen](manual/01-home-v2.png)${END}`,
    );
  });

  test("marks changed HTML img lines whole", () => {
    const before = '<img src="manual/01-home-v1.png" alt="Home" />';
    const after = '<img src="manual/01-home-v2.png" alt="Home" />';
    const marked = markChanges(before, after);
    expect(marked).toBe(`${DEL}${before}${END}\n${INS}${after}${END}`);
  });

  test("continues to word-diff regular prose edits", () => {
    const marked = markChanges(
      "Click the save button to keep changes.",
      "Click the publish button to keep changes.",
    );
    expect(marked).toContain(`${DEL}save${END}${INS}publish${END}`);
  });
});
