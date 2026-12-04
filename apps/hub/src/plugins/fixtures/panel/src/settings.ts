import { defineSettings } from "@corbits-builder/plugin/settings";
import { type } from "arktype";

const Reviewer = type({
  "+": "reject",
  id: "string > 0",
  name: "string > 0",
  persona: "string > 0",
  "email?": "string.email",
  "goal?": "string > 0",
});

export default defineSettings({
  title: "Review panel",
  enabled: true,
  guidance: "Read the reviewers below before planning a review.",
  fields: {
    strict: {
      label: "Strict reviews",
      description: "Reviewers hold the work to every point they raise.",
      schema: type("boolean"),
      default: false,
      control: { kind: "toggle" },
      guidance: "When on, every point a reviewer raises must be addressed.",
    },
    reviewers: {
      label: "Reviewers",
      description: "Who reads the work, and what each looks for.",
      schema: Reviewer.array(),
      default: [],
      control: {
        kind: "list",
        identity: "id",
        properties: {
          name: { label: "Name" },
          persona: { label: "Persona" },
          email: { label: "Email", optional: true },
          goal: { label: "Goal", optional: true },
        },
      },
      guidance: (reviewers) => {
        if (reviewers.length === 0) return undefined;
        const named = reviewers.map(
          ({ name, persona }) => `${name} (${persona})`,
        );
        return `Ask ${named.join(", ")}.`;
      },
    },
  },
});
