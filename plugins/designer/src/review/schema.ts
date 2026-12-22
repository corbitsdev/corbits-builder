import { type } from "arktype";
import { Comments } from "@corbits-builder/plugin-ui/comments";

export const Input = type({
  "+": "reject",
  "note?": "0 < string <= 280",
  "formFactor?": "string > 0",
});

// An approval names the design option it chooses, at the filed version the person was shown. What
// the person wants changed comes in their own words or pinned screenshots. Flat + narrow so host
// draftOf() reads drafts field by field.
export const Output = type({
  "+": "reject",
  decision: "'approved' | 'changes'",
  version: "number.integer > 0",
  "option?": "string > 0",
  "message?": "string > 0",
  "comments?": Comments,
}).narrow((output, ctx) => {
  if (output.decision === "approved") {
    return (
      output.option !== undefined ||
      ctx.reject({ path: ["option"], expected: "a chosen design option" })
    );
  }
  return (
    output.message !== undefined ||
    ctx.reject({ path: ["message"], expected: "what to change" })
  );
});
