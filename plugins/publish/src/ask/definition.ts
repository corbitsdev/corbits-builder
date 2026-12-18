import { defineIntent } from "@corbits-builder/plugin";
import { type } from "arktype";
import { PUBLISH_ASKED, type PublishAsked } from "../go-ahead.ts";

// What the coordinator is told at the press. It does the work as the publish plugin's guidance
// says, which asks the person for their go-ahead before anything goes out or comes down.
const NOTE: Record<PublishAsked["for"], string> = {
  publish: "From the Publish tab, the person asked to publish their app.",
  takeDown: "From the Publish tab, the person asked to take their app down.",
};

/**
 * The person pressed a button in the Publish tab to publish the app or take it down. The press is
 * recorded so the tab shows the work under way before anything else does, and the coordinator is
 * woken to do it.
 */
export default defineIntent({
  says: "The person asked to publish their app or take it down.",
  input: type({ "+": "reject", for: "'publish' | 'takeDown'" }),
  describe: {
    fields: {
      for: { about: "What they asked for: publish or takeDown." },
    },
  },
  writes: [PUBLISH_ASKED],
  run: (project, input) => {
    const asked: PublishAsked = {
      for: input.for,
      at: new Date(project.now).toISOString(),
    };
    return {
      saves: [{ name: PUBLISH_ASKED, value: asked }],
      note: NOTE[input.for],
    };
  },
});
