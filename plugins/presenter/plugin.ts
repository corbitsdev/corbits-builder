import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "presenter",
  label: "Presenter",
  description:
    "Makes a slide deck and approval package for one audience from the project's filed documents and chosen design.",
  when: "The person wants to present the project to an audience, such as their CEO, an investor or a client, to get a decision.",
  agents: {
    presenter: {
      prompt: "./prompt.md",
      skills: "./skills",
      inputs: "./src/inputs.ts",
      files: "approval_package",
    },
  },
  starters: {
    presenter: "./src/start.ts",
  },
  actions: {
    present: {
      requires: [["filed:{kinds}"]],
      returns: ["filed:approval_package"],
      start: { workflow: "presenter" },
    },
  },
});
