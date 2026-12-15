import { defineSurface, parsed } from "@corbits-builder/plugin";
import {
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishKeep,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import { PUBLISH_GO_AHEAD, PUBLISH_GROUP } from "../go-ahead.ts";
import { Input, Output } from "./schema.ts";

// A publish replaces what people open only when a plugin of the chosen plan recorded the release
// and can update it. Otherwise the app goes to a new address. A first publish says where it goes in
// the plan's words. A publish of changes says only that the current address will show the latest
// saved version, because the rest was said the first time.
export const text = {
  title: (changes: boolean) =>
    changes ? "Publish your changes?" : "Publish your app?",
  // The text before and after the address, which the view renders as a link.
  replaces: {
    before: "People who open ",
    after: " will see the version you saved last.",
  },
  elsewhere: {
    before: "This makes a new copy at a new address, so people who open ",
    after: " still see the earlier version.",
  },
  anyone: "Anyone with the address can open it.",
  go: (changes: boolean) => (changes ? "Publish changes" : "Publish"),
  orWrite: "Or write below what you want instead.",
};

export default defineSurface({
  slot: "modal",
  persistence: "turn",
  input: Input,
  output: Output,
  // Whether this publish replaces the address people open now or goes to a new one. A release that
  // cannot be updated was made in an account the person does not hold yet; once they kept it and
  // the way to keep it is cleared, the next publish there updates it.
  fromProject: ({ plan }, project) => {
    const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
    const keeping =
      parsed(PublishKeep(project.value(PUBLISH_KEEP))) !== undefined;
    const offered = project
      .plans(PUBLISH_GROUP)
      .find(({ handle }) => handle === plan);
    return {
      plan,
      url: release?.url,
      changes:
        release !== undefined &&
        (release.replaceable !== false || !keeping) &&
        offered?.plugins.includes(release.target) === true,
      firstRun: offered?.firstRun,
    };
  },
  // The go-ahead is for the plan the person agreed to, from the time they agreed. The server's clock
  // dates it, so it allows the next publish recorded after it. Publishing again ends any go-ahead
  // to take the app down, so a later take-down asks again.
  writes: {
    [PUBLISH_GO_AHEAD]: ({ plan }) => ({
      plan,
      at: new Date().toISOString(),
    }),
    [PUBLISH_TAKE_DOWN]: () => null,
  },
  describe: {
    says: {
      label: () => text.title(false),
      chose: () => text.go(false),
    },
    summary:
      "Asks the person for their go-ahead to publish: where the app goes and who can open it, or for changes, that the current address will show the latest saved version, and when it gets a new address. The answer { go: true, plan } is saved as publish.go-ahead and stands until a release is recorded after it. If they write back instead, what they wrote is their answer, and nothing is published on it.",
    when: "The person asked to publish the app or its changes, and publish.go-ahead is unset, names another plan, or is older than publish.release.",
    unless:
      "Their go-ahead for this publish stands. It covers every attempt and every step the publish needs, such as a new server or a fix to the app, until the person asks to publish anew or changes the app.",
    fields: {
      plan: {
        about:
          "The handle of the ready-made publish plan the app is published by: the one publish.plan names, or the only one installed.",
      },
    },
  },
});
