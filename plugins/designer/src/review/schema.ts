import { type } from "arktype";
import { Comments } from "@corbits-builder/plugin-ui/comments";
import { FormFactorChoice } from "@corbits-builder/schemas/form-factor";

// One design a review covers, as it stood when the review opened.
export const ReviewDesign = type({
  "+": "reject",
  option: "string > 0",
  version: "number.integer > 0",
  title: "string",
  formFactors: FormFactorChoice.array(),
});
export type ReviewDesign = typeof ReviewDesign.infer;

export const Input = type({
  "+": "reject",
  "note?": "0 < string <= 280",
  "formFactor?": "string > 0",
  "platform?": "string > 0",
  "designs?": ReviewDesign.array(),
});

// One design approved, at the filed version the person was shown.
const Approved = type({
  "+": "reject",
  option: "string > 0",
  version: "number.integer > 0",
});

// What to change in one design.
const Change = type({
  "+": "reject",
  option: "string > 0",
  version: "number.integer > 0",
  message: "string > 0",
});

// An approval names the design option it chooses, at the filed version the person was shown, or each
// of several in `options`. What the person wants changed comes in their own words or pinned
// screenshots, for one design in `message` or for each of several in `changes`. Asking for changes
// can approve other designs in the same answer. Flat + narrow so host draftOf() reads drafts field
// by field.
export const Output = type({
  "+": "reject",
  decision: "'approved' | 'changes'",
  "version?": "number.integer > 0",
  "option?": "string > 0",
  "options?": Approved.array().atLeastLength(1),
  "message?": "string > 0",
  "changes?": Change.array().atLeastLength(1),
  "comments?": Comments,
}).narrow((output, ctx) => {
  const { decision, version, option, options, message, changes } = output;
  if (version === undefined && (option !== undefined || message !== undefined))
    return ctx.reject({ path: ["version"], expected: "the version shown" });
  if (decision === "approved") {
    if (changes !== undefined)
      return ctx.reject({
        path: ["decision"],
        expected: '"changes" when a design is to be changed',
      });
    return (
      option !== undefined ||
      options !== undefined ||
      ctx.reject({ path: ["option"], expected: "a chosen design option" })
    );
  }
  return (
    message !== undefined ||
    changes !== undefined ||
    ctx.reject({ path: ["message"], expected: "what to change" })
  );
});
export type Output = typeof Output.infer;

/** The design options an answer approves, each at the version the person was shown. */
export function approvedIn({
  decision,
  option,
  version,
  options = [],
}: Output): (typeof Approved.infer)[] {
  return decision === "approved" &&
    option !== undefined &&
    version !== undefined
    ? [{ option, version }, ...options]
    : options;
}
