import { parsed, type ProjectRead } from "@corbits-builder/plugin";
import {
  GoAhead,
  PUBLISH_GO_AHEAD,
  PUBLISH_HOLDING,
  PUBLISH_RELEASE,
  PublishHolding,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import { type } from "arktype";

export const PUBLISH_GROUP = "publish";

// The project value holding the handle of the ready-made publish plan the person chose, when more
// than one is installed.
export const PUBLISH_PLAN = "publish.plan";

// The project value for the person's latest press in the Publish tab, to publish the app or take it
// down, as { for, at }. The server's clock dates it. The tab reads it to tell a publish ask origin
// from a take-down ask origin and to recognize a fresh publish press after a recorded release.
export const PUBLISH_ASKED = "publish.asked";

export const PublishAsked = type({
  "+": "reject",
  for: "'publish' | 'takeDown'",
  at: "string.date.iso",
});
export type PublishAsked = typeof PublishAsked.infer;

/** The target that the go-ahead to publish is for, while its plan is installed. */
export const goAheadTarget = (
  project: Pick<ProjectRead, "value" | "plans">,
): string | undefined => {
  const goAhead = parsed(GoAhead(project.value(PUBLISH_GO_AHEAD)));
  return project
    .plans(PUBLISH_GROUP)
    .find(({ handle }) => handle === goAhead?.plan)?.takeDown?.plugin;
};

/**
 * Whether the person agreed to a publish that recorded nothing at its target, so it can have made
 * something Builder cannot see.
 */
export function unfinishedPublish(
  project: Pick<ProjectRead, "value" | "plans">,
): boolean {
  if (parsed(GoAhead(project.value(PUBLISH_GO_AHEAD))) === undefined)
    return false;
  const target = goAheadTarget(project);
  return (
    target === undefined ||
    ![
      parsed(PublishRelease(project.value(PUBLISH_RELEASE))),
      parsed(PublishHolding(project.value(PUBLISH_HOLDING))),
    ].some((recorded) => recorded?.target === target)
  );
}
