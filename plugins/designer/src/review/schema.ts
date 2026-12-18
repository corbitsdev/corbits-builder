import { type } from "arktype";

export const Input = type({
  "+": "reject",
  "note?": "0 < string <= 280",
});

// An approval names the design option it chooses, at the filed version the person was shown. What
// the person wants changed comes in their own words from the prompt box.
export const Output = type({
  "+": "reject",
  decision: "'approved'",
  version: "number.integer > 0",
  option: "string > 0",
});
