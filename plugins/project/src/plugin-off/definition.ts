import { defineScreen, HeldBackInput } from "@corbits-builder/plugin";
import { Output } from "./schema.ts";

export const text = {
  title: (plugin: string) => `${plugin} is turned off`,
  gone: "This step is no longer on the plan.",
  next: "Next step:",
  skip: "Skip this step",
  skipped: "Skipped this step",
  skippedStep: (step: string) => `Skipped: ${step}`,
};

export default defineScreen({
  input: HeldBackInput,
  output: Output,
  // The step is named as the plan names it; a step not on the plan has no title.
  fromProject: ({ step }, project) => ({
    title: project.plan.find(({ id }) => id === step)?.title,
  }),
  describe: {
    says: {
      label: ({ title }) => text.title(title),
      chose: () => text.skipped,
    },
    summary:
      'Builder opens this itself when execute reaches a plan step whose plugin the person turned off in Settings. It names the plugin and the step, with one button to skip it. { chose: "skip" } means Builder cancelled that step: it never ran, made nothing true and approved nothing, so carry on with the rest of the plan without its work. If they write back instead, what they wrote is what they want in place of that step: do it without the plugin, which stays off, and leave the step open.',
    when: "Never open it yourself: execute opens it for a plan step whose plugin is turned off.",
    unless: "The step's plugin is on.",
    fields: {
      step: {
        about: "The id of the plan step whose plugin is off, from the plan.",
      },
      plugin: { about: "The handle of the turned-off plugin." },
      title: { about: "The turned-off plugin's title in Settings." },
    },
  },
  heldBack: true,
  // Skip cancels the step the question was shown for, never one an answer names.
  cancels: (_skipped, { step }) => [step],
});
