import { defineSurface } from "@corbits-builder/plugin";
import { PUBLISH_GROUP, PUBLISH_PLAN } from "../go-ahead.ts";
import { Input, Output } from "./schema.ts";

export const text = {
  title: "Where should your app be published?",
  plans: "Places to publish",
  choose: "Continue",
  none: "There's nowhere to publish to yet.",
  orWrite: "Or write below what you want instead.",
};

export default defineSurface({
  slot: "composer",
  persistence: "turn",
  input: Input,
  output: Output,
  // The installed publish plans, each in its own words.
  fromProject: (_input, project) =>
    project
      .plans(PUBLISH_GROUP)
      .map(({ handle, about }) => ({ id: handle, label: about })),
  writes: { [PUBLISH_PLAN]: (output) => output.plan },
  describe: {
    says: {
      label: () => text.title,
    },
    summary:
      "Asks the person where to publish the app, listing the installed publish plans itself; pass nothing. The answer { plan } is saved as publish.plan, the way the app is published from then on. If they write back instead, what they wrote is their answer.",
    when: "The app is to be published, several publish plans are installed, and the person has yet to choose or wants another place.",
    unless:
      "Only one publish plan is installed, or publish.plan already names the place they keep.",
    fields: {},
  },
});
