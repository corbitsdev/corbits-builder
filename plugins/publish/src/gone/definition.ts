import { defineIntent, parsed } from "@corbits-builder/plugin";
import {
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PublishHolding,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import { type } from "arktype";

/**
 * The person says something is gone that Builder cannot see, which clears its record:
 * - keep: they did not keep an app on a temporary account before its deadline, so its place removed
 *   it, and its release no longer says where the app is.
 * - holding: they removed what a target held for them themselves. An app published on that target
 *   went with it, so that target's release goes too.
 */
export default defineIntent({
  says: "The person said something Builder published or holds is gone.",
  input: type({ "+": "reject", what: "'keep' | 'holding'" }),
  describe: {
    fields: {
      what: { about: "What is gone: keep or holding." },
    },
  },
  writes: [PUBLISH_KEEP, PUBLISH_RELEASE, PUBLISH_HOLDING],
  run: (project, { what }) => {
    const cleared = (...names: string[]) => ({
      saves: names.map((name) => ({ name, value: null })),
    });
    if (what === "keep") return cleared(PUBLISH_KEEP, PUBLISH_RELEASE);
    const holding = parsed(PublishHolding(project.value(PUBLISH_HOLDING)));
    const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
    return holding !== undefined && holding.target === release?.target
      ? cleared(PUBLISH_HOLDING, PUBLISH_RELEASE)
      : cleared(PUBLISH_HOLDING);
  },
});
