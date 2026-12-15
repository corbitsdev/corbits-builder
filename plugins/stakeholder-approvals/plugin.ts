import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "stakeholder-approvals",
  label: "Stakeholder approvals",
  description:
    "Gets stakeholder approval on a filed approval package in a review round.",
  when: "The person wants someone else, such as a teammate, executive or client, to review the project, give feedback or sign off.",
  pluginSettings: "./src/settings.ts",
  values: {
    "stakeholder-approvals.rounds": {
      about:
        "The project's stakeholder approval rounds, each with its package version, reviewers, status (open, settled, or changes_requested) and recorded decisions.",
      type: "json",
    },
  },
  actions: {
    "sign-off": {
      reads: ["stakeholder-approvals.rounds"],
      host: ["documents"],
    },
    "start-round": {},
  },
});
