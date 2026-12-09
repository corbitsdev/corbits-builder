import { describe, expect, test } from "bun:test";
import { validateInput, validateOutput } from "@corbits-builder/plugin";
import screen from "./definition.ts";

const check = (output: unknown) =>
  validateOutput("designer review", screen, output);

const box: [number, number, number, number] = [12, 40, 120, 32];
// A comment as the frame reports a click on the search link of the home screen.
const comment = {
  text: "Make the search link bigger.",
  at: {
    page: "index.html",
    screen: "home",
    state: "populated",
    testid: "home-search-link",
    tag: "a",
    excerpt: "Search",
    box,
  },
};

describe("review output", () => {
  test("asking for changes with no comment and no message is refused", () => {
    const result = check({ decision: "changes", version: 2, comments: [] });
    if (result.ok) throw new Error("an empty request for changes was taken");
    expect(result.refusal.wrong[0]?.field).toBe("comments");
    expect(result.text).toContain("at least one comment, or a message");
  });

  test("an approval needs no comment", () => {
    const result = check({
      decision: "approved",
      version: 2,
      option: "design-option-1",
      comments: [],
    });
    if (!result.ok) throw new Error(result.text);
    expect(result.output.decision).toBe("approved");
  });

  test("only an approval settles the review step; comments leave it open", () => {
    const settles = (output: unknown) => {
      const result = check(output);
      if (!result.ok) throw new Error(result.text);
      return screen.settles?.(result.output);
    };
    expect(
      settles({ decision: "changes", version: 2, comments: [comment] }),
    ).toBe(false);
    expect(
      settles({
        decision: "approved",
        version: 2,
        option: "design-option-1",
        comments: [],
      }),
    ).toBe(true);
  });

  test("a reference without the page or the box it was drawn in is refused", () => {
    const result = check({
      decision: "changes",
      version: 2,
      comments: [{ text: comment.text, at: { tag: "a", testid: "x" } }],
    });
    expect(result.ok).toBe(false);
  });
});

test("the coordinator passes only a note; the design is the host's", () => {
  const take = (input: unknown) =>
    validateInput("designer review", screen, input, undefined, {}).ok;
  expect(take({})).toBe(true);
  expect(take({ note: "The search link is bigger now." })).toBe(true);
  expect(take({ design: "v2" })).toBe(false);
});
