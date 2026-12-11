import { type } from "arktype";
import { COMMENT_MAX_LENGTH } from "@corbits-builder/plugin-ui/comments";

export const Input = type({
  "+": "reject",
  "note?": "0 < string <= 280",
});

// The place in the mockup a comment points at, as the mockup's frame reports a click on it: the
// element with the nearest data-testid, else one with an id, else the element clicked.
export const At = type({
  "+": "reject",
  page: "0 < string <= 512",
  "screen?": "0 < string <= 512",
  "state?": "0 < string <= 512",
  "testid?": "0 < string <= 512",
  "id?": "0 < string <= 512",
  // How an element with neither is found again: the child index at each level below its screen.
  "path?": type("number.integer >= 0").array().atMostLength(256),
  tag: "0 < string <= 512",
  "excerpt?": "0 < string <= 160",
  box: ["number", "number", "number", "number"],
  // Where in the box the click fell, as fractions, so a pin read back after a reload sits there.
  "spot?": ["0 <= number <= 1", "0 <= number <= 1"],
});

export const Comment = type({
  "+": "reject",
  text: type.string.atLeastLength(1).atMostLength(COMMENT_MAX_LENGTH),
  at: At,
});

// An approval names the design option it chooses, at the filed version the person was shown.
export const Output = type({
  "+": "reject",
  decision: "'approved' | 'changes'",
  version: "number.integer > 0 | 'draft'",
  "option?": "string > 0",
  comments: Comment.array(),
  "message?": "0 < string <= 4000",
}).narrow((output, ctx) => {
  if (output.decision === "changes")
    return (
      output.comments.length > 0 ||
      output.message !== undefined ||
      ctx.reject({
        path: ["comments"],
        expected: "at least one comment, or a message, to ask for changes",
      })
    );
  return (
    (output.option !== undefined && output.version !== "draft") ||
    ctx.reject({
      path: ["option"],
      expected: "the design option approved, at a filed version",
    })
  );
});
