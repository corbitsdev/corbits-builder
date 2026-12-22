import { defineSettings } from "@corbits-builder/plugin/settings";
import { type } from "arktype";

// It has no guidance, so no agent is told of it: turned off, nothing a model reads is different.
export default defineSettings({
  title: "Designer",
  enabled: true,
  fields: {
    selfReview: {
      label: "Review each design before you see it",
      description:
        "The designer looks at every picture of a finished design once more, against its form factor's rules and a list of common faults, and fixes what it finds. Each design takes a few minutes longer.",
      schema: type("boolean"),
      default: false,
      control: { kind: "toggle" },
    },
  },
});
