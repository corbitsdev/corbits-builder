import { defineScreen } from "@corbits-builder/plugin";
import { type } from "arktype";

export default defineScreen({
  input: type({ "+": "reject" }),
  output: type({ "+": "reject", note: "string" }),
  describe: {
    summary: "Asks the person for a note for the panel.",
    when: "The panel needs a note.",
    unless: "The panel has a note.",
    fields: {},
  },
});
